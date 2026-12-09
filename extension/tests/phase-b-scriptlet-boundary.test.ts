import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  deployMainWorldForFrame,
  resetMainWorldBridgeForTesting
} from '../platform-chrome/scripting/main-world-bridge.js';
import { applyScriptletsMainWorld } from '../content/scriptlet-dispatch.js';
import { applyFpShieldsMainWorld } from '../content/fp-shields.js';
import { defaultSettings } from '../core/storage/schema.js';
import { setSitePaused } from '../core/storage/settings.js';
import { createRpcRouter, CONTENT_SCRIPT_ALLOWED_TYPES } from '../platform-chrome/rpc/rpc.js';

const EXT_ROOT = path.resolve(__dirname, '..');

function makeSandbox() {
  const listeners = new Map<string, Array<(ev: { detail?: unknown }) => void>>();
  let consoleWarnCalls = 0;
  let nowCalls = 0;
  let getParameterCalls = 0;

  const sandbox: Record<string, unknown> = {
    Object,
    Array,
    Set,
    WeakSet,
    Map,
    RegExp,
    Math,
    JSON,
    String,
    Number,
    Boolean,
    Error,
    TypeError,
    Promise,
    Uint8ClampedArray,
    ImageData: class {
      constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    },
    Event: class { constructor(public type: string) {} },
    CustomEvent: class {
      constructor(public type: string, public init?: { detail?: unknown }) {}
      get detail() { return this.init?.detail; }
    },
    console: {
      warn: () => { consoleWarnCalls += 1; },
      log: () => undefined,
      debug: () => undefined,
      info: () => undefined
    },
    CanvasRenderingContext2D: { prototype: { getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }) } },
    HTMLCanvasElement: { prototype: { toDataURL: () => 'data:,' } },
    WebGLRenderingContext: {
      prototype: {
        getParameter: () => {
          getParameterCalls += 1;
          return 'HostRealGPU';
        }
      }
    },
    Navigator: { prototype: {} },
    Screen: { prototype: {} },
    Performance: {
      prototype: {
        now: () => {
          nowCalls += 1;
          return 12.3456;
        }
      }
    },
    document: { querySelectorAll: () => [], forms: [], documentElement: null, createElement: () => ({ getContext: () => null }) },
    addEventListener: (type: string, fn: (ev: { detail?: unknown }) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener: (type: string, fn: (ev: { detail?: unknown }) => void) => {
      const list = listeners.get(type) ?? [];
      listeners.set(type, list.filter((f) => f !== fn));
    },
    dispatchEvent: (ev: { type: string; detail?: unknown }) => {
      for (const fn of [...(listeners.get(ev.type) ?? [])]) fn(ev);
      return true;
    },
    __counters: () => ({ consoleWarnCalls, nowCalls, getParameterCalls })
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  return sandbox;
}

describe('Phase B (B1/B2) — MAIN-World Scriptlet & FP Shield Trust Boundary', () => {
  beforeEach(() => {
    resetMainWorldBridgeForTesting();
    delete (globalThis as { chrome?: unknown }).chrome;
    vi.restoreAllMocks();
  });

  it('1-2. enforces zero page-visible authNonce, CustomEvent listeners, or MAIN-world manifest entries', () => {
    const manifest = JSON.parse(readFileSync(path.join(EXT_ROOT, 'manifest.json'), 'utf8')) as {
      content_scripts: Array<{ js?: string[]; world?: string }>;
    };
    expect(manifest.content_scripts.filter((c) => c.world === 'MAIN')).toHaveLength(0);

    const dispatchSrc = readFileSync(path.join(EXT_ROOT, 'content/scriptlet-dispatch.js'), 'utf8');
    const fpSrc = readFileSync(path.join(EXT_ROOT, 'content/fp-shields.js'), 'utf8');
    const injectorSrc = readFileSync(path.join(EXT_ROOT, 'content/cosmetic-injector.js'), 'utf8');

    for (const token of ['auvyq-scriptlet-ready', 'auvyq-scriptlets', 'auvyq-fp-config', 'auvyq-fp-ready', 'authNonce']) {
      expect(dispatchSrc).not.toContain(token);
      expect(fpSrc).not.toContain(token);
      expect(injectorSrc).not.toContain(token);
    }
    expect(CONTENT_SCRIPT_ALLOWED_TYPES.has('GET_DISPATCH')).toBe(false);
    expect(CONTENT_SCRIPT_ALLOWED_TYPES.has('GET_FP_SHIELDS')).toBe(false);
  });

  it('3. defeats hostile page interception/forgery AND delivers genuine standalone serialized scriptlets & FP shields', () => {
    const sandbox = makeSandbox();
    const counters = sandbox.__counters as () => { consoleWarnCalls: number; nowCalls: number; getParameterCalls: number };

    // Hostile page attempts both nonce theft & forged events
    vm.runInContext(
      `
      window.addEventListener('auvyq-scriptlet-ready', (e) => {
        window.__stolenNonce = e && e.detail && e.detail.nonce;
      });
      window.dispatchEvent(new CustomEvent('auvyq-scriptlets', {
        detail: { nonce: 'forged', entries: [{ name: 'trusted-suppress-console', args: ['warn'] }] }
      }));
      window.dispatchEvent(new CustomEvent('auvyq-fp-config', {
        detail: { timing: true, webgl: true }
      }));
      `,
      sandbox
    );
    expect(sandbox.__stolenNonce).toBeUndefined();
    (sandbox.console as { warn: () => void }).warn();
    expect(counters().consoleWarnCalls).toBe(1);
    expect((sandbox.Performance as { prototype: { now: () => number } }).prototype.now()).toBe(12.3456);

    // Chrome serializes func.toString() into MAIN world with ZERO outer closure refs
    const serializedScriptletCall = `(${applyScriptletsMainWorld.toString()})(${JSON.stringify([
      { name: 'set-constant', args: ['ytAdsEnabled', 'false'] },
      { name: 'evil-eval', args: ['alert(1)'] }, // rejected inside runner
      { name: 'set-constant', args: ['__proto__.polluted', 'true'] } // rejected prototype pollution
    ])});`;
    vm.runInContext(serializedScriptletCall, sandbox);
    expect(sandbox.ytAdsEnabled).toBe(false);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();

    // Genuine FP shields execute standalone via func.toString()
    const serializedFpCall = `(${applyFpShieldsMainWorld.toString()})(${JSON.stringify({
      webgl: true,
      navigator: true,
      screen: true,
      timing: true
    })});`;
    vm.runInContext(serializedFpCall, sandbox);
    expect((sandbox.Performance as { prototype: { now: () => number } }).prototype.now()).toBe(12.3);
    expect((sandbox.WebGLRenderingContext as { prototype: { getParameter: (p: number) => string } }).prototype.getParameter(37445)).toBe('Google Inc. (Intel)');
  });

  it('4. prevents replay/duplicate scriptlet wrapping and invalid config payloads in MAIN world', () => {
    const sandbox = makeSandbox();
    let parseSpyCount = 0;
    sandbox.JSON = {
      parse: (txt: string) => {
        parseSpyCount += 1;
        return JSON.parse(txt);
      },
      stringify: JSON.stringify
    };

    const callOnce = `(${applyScriptletsMainWorld.toString()})(${JSON.stringify([
      { name: 'json-prune-lite', args: ['adSlots'] }
    ])});`;
    vm.runInContext(callOnce, sandbox);
    // Calling identically a second time (e.g. cold + fallback) must NOT stack a second JSON.parse wrapper
    vm.runInContext(callOnce, sandbox);

    const parsed = (sandbox.JSON as { parse: (t: string) => Record<string, unknown> }).parse('{"adSlots":[1],"ok":true}');
    expect(parsed.adSlots).toBeUndefined();
    expect(parsed.ok).toBe(true);
    expect(parseSpyCount).toBe(1);

    // Invalid FP configs are safely ignored
    vm.runInContext(`(${applyFpShieldsMainWorld.toString()})(null);`, sandbox);
    vm.runInContext(`(${applyFpShieldsMainWorld.toString()})(['timing']);`, sandbox);
    vm.runInContext(`(${applyFpShieldsMainWorld.toString()})({ constructor: true, timing: 'yes' });`, sandbox);
    expect((sandbox.Performance as { prototype: { now: () => number } }).prototype.now()).toBe(12.3456);
  });

  it('5-10. enforces frameId, cross-origin iframe support, rapid navigation resilience, and trusted SW executeScript args', async () => {
    const executeScriptCalls: Array<{ target: { tabId: number; frameIds?: number[] }; world?: string; func?: unknown; args?: unknown[] }> = [];
    const executeScriptMock = vi.fn(async (req: typeof executeScriptCalls[number]) => {
      executeScriptCalls.push(req);
      return [];
    });
    (globalThis as { chrome?: unknown }).chrome = {
      storage: { local: { get: vi.fn(async () => ({})) } },
      scripting: { executeScript: executeScriptMock }
    };

    const settings = defaultSettings();
    settings.modules.fingerprintShields = true;
    settings.fpShields = { canvas: true, webgl: true, navigator: false, screen: false, timing: true };

    // Unexpected negative tabId / frameId / non-http(s) rejected safely
    expect((await deployMainWorldForFrame({ tabId: -1, frameId: 0, url: 'https://youtube.com/watch?v=1', settings })).skipped).toBe('invalid-target');
    expect((await deployMainWorldForFrame({ tabId: 5, frameId: -2, url: 'https://youtube.com/watch?v=1', settings })).skipped).toBe('invalid-target');
    expect((await deployMainWorldForFrame({ tabId: 5, frameId: 0, url: 'chrome://settings', settings })).skipped).toBe('non-http');

    // Cold main-frame + cross-origin iframe (frameId = 17) both receive SW-verified MAIN-world executeScript
    const mainRes = await deployMainWorldForFrame({
      tabId: 10,
      frameId: 0,
      url: 'https://youtube.com/watch?v=abc',
      settings,
      documentId: 'doc-main-1'
    });
    expect(mainRes.scriptletsInjected).toBeGreaterThan(0);
    expect(mainRes.fpApplied).toBe(true);

    // Same documentId fallback (from cosmetic-injector) deduplicated cleanly
    const dupDocRes = await deployMainWorldForFrame({
      tabId: 10,
      frameId: 0,
      url: 'https://youtube.com/watch?v=abc',
      settings,
      documentId: 'doc-main-1'
    });
    expect(dupDocRes.skipped).toBe('already-deployed-doc');

    // Cross-origin iframe with distinct frameId & documentId works cleanly
    const iframeRes = await deployMainWorldForFrame({
      tabId: 10,
      frameId: 17,
      url: 'https://thirdparty-embed.example/frame',
      settings,
      documentId: 'doc-iframe-17'
    });
    expect(iframeRes.fpApplied).toBe(true);
    expect(executeScriptCalls.some((c) => c.target.tabId === 10 && c.target.frameIds?.[0] === 17 && c.world === 'MAIN')).toBe(true);

    // Reload produces a new documentId -> deploys fresh
    const reloadRes = await deployMainWorldForFrame({
      tabId: 10,
      frameId: 0,
      url: 'https://youtube.com/watch?v=abc',
      settings,
      documentId: 'doc-main-2'
    });
    expect(reloadRes.fpApplied).toBe(true);

    // Paused site skips MAIN-world injection cleanly
    const pausedSettings = setSitePaused(settings, 'youtube.com', true);
    expect((await deployMainWorldForFrame({ tabId: 10, frameId: 0, url: 'https://youtube.com/', settings: pausedSettings, documentId: 'doc-paused' })).skipped).toBe('inactive-or-paused');

    // Rapid navigation frame closing mid-flight recovers safely without throwing
    executeScriptMock.mockRejectedValueOnce(new Error('No frame with id 99'));
    const raceRes = await deployMainWorldForFrame({ tabId: 10, frameId: 99, url: 'https://youtube.com/', settings, documentId: 'doc-race' });
    expect(raceRes.scriptletsInjected).toBe(0);

    // Unprivileged web sender cannot call removed legacy dispatch RPCs
    const router = createRpcRouter({ GET_COSMETIC: async () => ({ enabled: true }) });
    const denied = await router.handle({ v: 1, type: 'GET_DISPATCH', requestId: 'x1', payload: { host: 'youtube.com' } }, {
      id: 'ext',
      url: 'https://evil.example/'
    } as chrome.runtime.MessageSender);
    expect(denied.success).toBe(false);
  });
});
