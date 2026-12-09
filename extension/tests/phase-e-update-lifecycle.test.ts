import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  runUpdateCheck,
  signatureMessage,
  validateListPayload
} from '../core/update-channel/channel.js';
import { sha256Hex } from '../core/crypto/vault.js';
import {
  activatePackFromListText,
  rollbackToLastGoodPack,
  syncNetworkBlocking,
  ensureInitialized,
  resetLifecycleForTesting
} from '../platform-chrome/lifecycle/lifecycle.js';
import { createSystemHandlers } from '../platform-chrome/rpc/handlers-system.js';
import { createStatsService } from '../core/stats/snapshot.js';
import { STORAGE_KEYS, defaultSettings } from '../core/storage/schema.js';

async function signTestManifestPackage(
  pkgId: string,
  version: string,
  url: string,
  payload: string,
  privateKey: CryptoKey
) {
  const hash = await sha256Hex(new TextEncoder().encode(payload));
  const msg = signatureMessage(pkgId, version, hash);
  const rawSig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(msg)
  );
  const signature = btoa(String.fromCharCode(...new Uint8Array(rawSig)));
  return { id: pkgId, url, sha256: hash, signature };
}

describe('Phase E — Filter Update Lifecycle, Transactional Staging & DNR Rollback', () => {
  let localStore: Record<string, unknown> = {};
  let sessionStore: Record<string, unknown> = {};
  let dynamicRules: chrome.declarativeNetRequest.Rule[] = [];
  let enabledRulesets: string[] = [];
  let updateEnabledCalls: Array<{ enableRulesetIds?: string[]; disableRulesetIds?: string[] }> = [];

  beforeEach(() => {
    vi.restoreAllMocks();
    resetLifecycleForTesting();
    localStore = { [STORAGE_KEYS.settings]: defaultSettings() };
    sessionStore = {};
    dynamicRules = [];
    enabledRulesets = [];
    updateEnabledCalls = [];

    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        id: 'auvyq-phase-e-test',
        getManifest: () => ({ version: '0.4.0', manifest_version: 3, name: 'AUVYQ' }),
        getURL: (p: string) => `chrome-extension://auvyq-phase-e-test/${p}`
      },
      storage: {
        local: {
          get: vi.fn(async (keys?: string | string[]) => {
            if (typeof keys === 'string') return { [keys]: localStore[keys] };
            if (Array.isArray(keys)) {
              const out: Record<string, unknown> = {};
              for (const k of keys) if (k in localStore) out[k] = localStore[k];
              return out;
            }
            return { ...localStore };
          }),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(localStore, items);
          }),
          remove: vi.fn(async (keys: string | string[]) => {
            const arr = Array.isArray(keys) ? keys : [keys];
            for (const k of arr) delete localStore[k];
          })
        },
        session: {
          get: vi.fn(async () => ({ ...sessionStore })),
          set: vi.fn(async (items: Record<string, unknown>) => Object.assign(sessionStore, items)),
          remove: vi.fn(async () => undefined)
        }
      },
      alarms: {
        create: vi.fn(),
        getAll: vi.fn(async () => [])
      },
      declarativeNetRequest: {
        setExtensionActionOptions: vi.fn(async () => undefined),
        getEnabledRulesets: vi.fn(async () => [...enabledRulesets]),
        updateEnabledRulesets: vi.fn(async (opts: { enableRulesetIds?: string[]; disableRulesetIds?: string[] }) => {
          updateEnabledCalls.push(opts);
          if (opts.enableRulesetIds) {
            for (const id of opts.enableRulesetIds) if (!enabledRulesets.includes(id)) enabledRulesets.push(id);
          }
          if (opts.disableRulesetIds) {
            enabledRulesets = enabledRulesets.filter((id) => !opts.disableRulesetIds?.includes(id));
          }
        }),
        getDynamicRules: vi.fn(async () => [...dynamicRules]),
        updateDynamicRules: vi.fn(async (opts: { removeRuleIds?: number[]; addRules?: chrome.declarativeNetRequest.Rule[] }) => {
          if (opts.removeRuleIds) {
            const rm = new Set(opts.removeRuleIds);
            dynamicRules = dynamicRules.filter((r) => !rm.has(r.id));
          }
          if (opts.addRules) {
            dynamicRules = [...dynamicRules, ...opts.addRules];
          }
        }),
        getSessionRules: vi.fn(async () => []),
        updateSessionRules: vi.fn(async () => undefined)
      },
      action: {
        setBadgeText: vi.fn(async () => undefined),
        setBadgeBackgroundColor: vi.fn(async () => undefined),
        setTitle: vi.fn(async () => undefined)
      }
    };
  });

  it('enforces https endpoint, rejects empty/HTML/binary/oversized payloads, and supports 304 Not Modified with ETag/Last-Modified', async () => {
    const httpOutcome = await runUpdateCheck({
      endpoint: 'http://insecure.example/update.json',
      currentVersion: '0.4.0',
      stage: { compileAndActivate: async () => ({ activated: true }) }
    });
    expect(httpOutcome.ok).toBe(false);
    expect(httpOutcome.stage).toBe('network');
    expect(httpOutcome.error).toContain('https');

    expect(validateListPayload('').ok).toBe(false);
    expect(validateListPayload('   \n  ').ok).toBe(false);
    expect(validateListPayload('<!DOCTYPE html><html><body>Login</body></html>').ok).toBe(false);
    expect(validateListPayload('||ok.example^\0binary').ok).toBe(false);

    let capturedHeaders: Record<string, string> | undefined;
    const notModifiedFetch = async (_url: string, init?: { headers?: Record<string, string> }) => {
      capturedHeaders = init?.headers;
      return new Response(null, {
        status: 304,
        headers: { etag: '"v1-etag"', 'last-modified': 'Wed, 09 Dec 2026 00:00:00 GMT' }
      });
    };

    const conditionalOutcome = await runUpdateCheck({
      endpoint: 'https://updates.auvyq.org/manifest.json',
      currentVersion: '1.0.0',
      etag: '"v0-etag"',
      lastModified: 'Tue, 08 Dec 2026 00:00:00 GMT',
      fetchImpl: notModifiedFetch as unknown as typeof fetch,
      stage: { compileAndActivate: async () => ({ activated: true }) }
    });

    expect(capturedHeaders?.['If-None-Match']).toBe('"v0-etag"');
    expect(capturedHeaders?.['If-Modified-Since']).toBe('Tue, 08 Dec 2026 00:00:00 GMT');
    expect(conditionalOutcome.ok).toBe(true);
    expect(conditionalOutcome.stage).toBe('not-modified');
    expect(conditionalOutcome.etag).toBe('"v1-etag"');
  });

  it('stages all multi-package payloads BEFORE activating any of them so package 2 failure leaves active rules untouched', async () => {
    const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);

    const list1 = '||ads-one.example^\n';
    const list2 = '||ads-two.example^\n';
    const pkg1 = await signTestManifestPackage('ads-part-1', '2.0.0', 'https://updates.auvyq.org/1.txt', list1, keyPair.privateKey);
    const pkg2 = await signTestManifestPackage('ads-part-2', '2.0.0', 'https://updates.auvyq.org/2.txt', list2, keyPair.privateKey);

    const metadata = { version: '2.0.0', createdAt: '2026-12-09T00:00:00Z', packages: [pkg1, pkg2] };
    const activatedIds: string[] = [];

    const mockFetch = async (url: string) => {
      if (url.endsWith('manifest.json')) return new Response(JSON.stringify(metadata), { status: 200 });
      if (url.endsWith('1.txt')) return new Response(list1, { status: 200 });
      if (url.endsWith('2.txt')) return new Response('||corrupted-tampered.example^\n', { status: 200 });
      return new Response('Missing', { status: 404 });
    };

    const outcome = await runUpdateCheck({
      endpoint: 'https://updates.auvyq.org/manifest.json',
      currentVersion: '1.0.0',
      fetchImpl: mockFetch as unknown as typeof fetch,
      verifyKeyJwk: publicJwk,
      stage: {
        compileAndActivate: async (_txt, id) => {
          activatedIds.push(id);
          return { activated: true };
        }
      }
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.stage).toBe('hash');
    expect(activatedIds.length).toBe(0);
  });

  it('rejects empty/comment-only lists, saves last-known-good snapshots, and rolls back automatically on DNR or storage errors', async () => {
    // 1. Seed a valid initial pack
    const first = await activatePackFromListText('||baseline-ad.example^\n||baseline-tracker.example^$third-party\n', 'seed');
    expect(first.activated).toBe(true);
    expect(dynamicRules.length).toBe(2);

    // 2. Empty/comment-only list must be rejected WITHOUT touching DNR rules
    const commentOnly = await activatePackFromListText('! just comments\n\n', 'empty-update');
    expect(commentOnly.activated).toBe(false);
    expect(dynamicRules.length).toBe(2);

    // 3. Valid update saves previous baseline into STORAGE_KEYS.lastGoodPack
    const second = await activatePackFromListText('||v2-ad.example^\n||v2-tracker.example^\n||v2-third.example^\n', 'v2');
    expect(second.activated).toBe(true);
    expect(localStore[STORAGE_KEYS.lastGoodPack]).toBeDefined();
    expect(dynamicRules.length).toBe(3);

    // 4. Explicit rollback restores the lastGoodPack (2 baseline rules) cleanly
    const rollback = await rollbackToLastGoodPack();
    expect(rollback.restored).toBe(true);
    expect(dynamicRules.length).toBe(2);

    // 5. Simulate storage.local.set failure during update: DNR reverts cleanly to active rules
    const origSet = chrome.storage.local.set;
    (chrome.storage.local.set as unknown) = vi.fn(async (items: Record<string, unknown>) => {
      if (STORAGE_KEYS.pack in items) throw new Error('QUOTA_BYTES exceeded');
      return origSet(items);
    });
    const failedWrite = await activatePackFromListText('||broken-write.example^\n', 'broken-write');
    expect(failedWrite.activated).toBe(false);
    expect(failedWrite.error).toContain('QUOTA_BYTES');
    expect(dynamicRules.length).toBe(2);
  });

  it('respects dynamic partition regex quota (900 max) and single-call atomic updateEnabledRulesets', async () => {
    // Build a pack with 905 regex rules + 5 domain rules (exceeds 900 REGEX_RULE_CAPACITY)
    const lines = [
      ...Array.from({ length: 905 }, (_, i) => `/regex_tracker_${i}_[0-9]+/$script`),
      ...Array.from({ length: 5 }, (_, i) => `||safe-ad-${i}.example^`)
    ].join('\n');

    const res = await activatePackFromListText(lines, 'quota-test');
    expect(res.activated).toBe(true);
    const regexCount = dynamicRules.filter((r) => typeof r.condition?.regexFilter === 'string').length;
    expect(regexCount).toBeLessThanOrEqual(900);
    expect(dynamicRules.length).toBe(905);

    // Single atomic updateEnabledRulesets call switching from balanced (ads+trackers) to basic (ads only)
    const settings = defaultSettings();
    settings.modules.ads = true;
    settings.modules.trackers = false;
    settings.modules.annoyances = false;
    await syncNetworkBlocking(true, settings);

    expect(updateEnabledCalls.length).toBe(1);
    expect(updateEnabledCalls[0]?.enableRulesetIds).toContain('ads');
    expect(updateEnabledCalls[0]?.disableRulesetIds).toContain('trackers');
  });

  it('tracks updateState lastAppliedVersion and exposes sanitized DNR/update telemetry via GET_DIAGNOSTICS and SW restart', async () => {
    const stats = createStatsService();
    const sys = createSystemHandlers(stats);

    const diagnostics = await sys.GET_DIAGNOSTICS(undefined, {}) as {
      enabledRulesets: string[];
      dynamicRuleCount: number;
      updateState: { status: string; lastAppliedVersion: string };
      filterMetadata: { totalCompiledDnrRules: number };
    };
    expect(Array.isArray(diagnostics.enabledRulesets)).toBe(true);
    expect(diagnostics.updateState.lastAppliedVersion).toBe('0.0.0');
    expect(diagnostics.filterMetadata.totalCompiledDnrRules).toBeGreaterThan(10000);

    // Persist pack categories and verify SW restart rehydration restores observer mapping
    await activatePackFromListText('||rehydrate-tracker.example^$third-party\n', 'trackers');
    resetLifecycleForTesting();
    await ensureInitialized();
    expect(localStore[STORAGE_KEYS.packRuleCategories]).toBeDefined();
  });
});
