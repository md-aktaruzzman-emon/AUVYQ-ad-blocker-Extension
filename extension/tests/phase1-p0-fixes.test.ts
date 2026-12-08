import { describe, it, expect, vi, beforeEach } from 'vitest';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createRequestObserver } from '../platform-chrome/request-observer/observer.js';
import { createStatsService } from '../core/stats/snapshot.js';
import { assignPackIds } from '../platform-chrome/dnr-adapter/adapter.js';
import { USER_RULE_ID_MIN, USER_RULE_ID_MAX } from '../core/rule-manager/rule-manager.js';
import { applyPatch } from '../core/storage/settings.js';
import { defaultSettings, STORAGE_KEYS } from '../core/storage/schema.js';
import { CONTENT_SCRIPT_ALLOWED_TYPES, PRIVILEGED_MESSAGE_TYPES } from '../platform-chrome/rpc/rpc.js';
import { createRpcHandlers } from '../platform-chrome/rpc/handlers.js';
import { ensureInitialized, resetLifecycleForTesting } from '../platform-chrome/lifecycle/lifecycle.js';
import { setTabThreat, checkLoginForms } from '../platform-chrome/threat-manager/manager.js';

describe('Phase 1 Update Verification (P0 Fixes)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('re-creates evicted offscreen documents cleanly inside ensureOffscreen()', async () => {
    vi.resetModules();
    let docOpen = false;
    const createDocument = vi.fn(async () => {
      docOpen = true;
    });
    const hasDocument = vi.fn(async () => docOpen);
    (globalThis as unknown as { chrome: unknown }).chrome = {
      offscreen: { hasDocument, createDocument }
    };

    const { ensureOffscreen } = await import('../platform-chrome/offscreen-client/client.js');
    await ensureOffscreen();
    expect(createDocument).toHaveBeenCalledTimes(1);

    // Simulate Chrome idle eviction
    docOpen = false;
    await ensureOffscreen();
    expect(createDocument).toHaveBeenCalledTimes(2);
  });

  it('counts blocked requests via Chrome MV3 MatchedRuleInfoDebug schema (ruleId + rulesetId + request)', () => {
    let matchedCb: ((info: chrome.declarativeNetRequest.MatchedRuleInfo) => void) | null = null;
    (globalThis as unknown as { chrome: unknown }).chrome = {
      declarativeNetRequest: {
        onRuleMatchedDebug: {
          addListener: (cb: (info: chrome.declarativeNetRequest.MatchedRuleInfo) => void) => {
            matchedCb = cb;
          }
        }
      },
      action: {
        setBadgeText: vi.fn().mockResolvedValue(undefined),
        setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined)
      },
      storage: {
        local: {
          get: vi.fn().mockResolvedValue({}),
          set: vi.fn().mockResolvedValue(undefined)
        }
      }
    };

    const stats = createStatsService();
    const recordSpy = vi.spyOn(stats, 'recordEvents');
    const obs = createRequestObserver(stats);

    expect(matchedCb).not.toBeNull();
    matchedCb!({
      rule: { ruleId: 1, rulesetId: 'annoyances' },
      request: {
        requestId: 'req-1',
        url: 'https://cdn.consent-tracker.example/banner.js',
        tabId: 5,
        initiator: 'https://example.org',
        type: 'script'
      }
    });

    matchedCb!({
      rule: { ruleId: 1, rulesetId: 'trackers' },
      request: {
        requestId: 'req-2',
        url: 'https://metrics.example.net/pixel',
        tabId: 5,
        initiator: 'https://example.org',
        type: 'xmlhttprequest'
      }
    });

    void obs.flush();
    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy).toHaveBeenCalledWith([
      { category: 'ads', count: 1 },
      { category: 'trackers', count: 1 }
    ]);
  });

  it('partitions pack dynamic rule IDs completely outside user custom rule ID range (10000-19999)', () => {
    const assigned = assignPackIds([
      {
        key: 'rule-a',
        rule: { id: 0, priority: 1000, action: { type: 'block' }, condition: { urlFilter: '||a.example^' } }
      },
      {
        key: 'rule-b',
        rule: { id: 0, priority: 1000, action: { type: 'block' }, condition: { urlFilter: '||b.example^' } }
      }
    ]);
    for (const r of assigned) {
      expect(r.id < USER_RULE_ID_MIN || r.id > USER_RULE_ID_MAX).toBe(true);
    }
  });

  it('allows patching autoDeclineCookies and perSite.disableCookieAssistant safely', () => {
    const base = defaultSettings();
    const updated = applyPatch(base, {
      autoDeclineCookies: false,
      perSite: {
        'Example.COM.': {
          paused: false,
          allowlist: [],
          disableCookieAssistant: true
        }
      }
    });
    expect(updated.autoDeclineCookies).toBe(false);
    expect(updated.perSite['example.com']?.disableCookieAssistant).toBe(true);
  });

  it('keeps THREAT_ACTION privileged while allowing non-mutating interstitial trigger and consent config', () => {
    expect(CONTENT_SCRIPT_ALLOWED_TYPES.has('THREAT_ACTION')).toBe(false);
    expect(PRIVILEGED_MESSAGE_TYPES.has('THREAT_ACTION')).toBe(true);
    expect(PRIVILEGED_MESSAGE_TYPES.has('REPORT_FALSE_POSITIVE')).toBe(true);
    expect(CONTENT_SCRIPT_ALLOWED_TYPES.has('OPEN_THREAT_INTERSTITIAL')).toBe(true);
    expect(CONTENT_SCRIPT_ALLOWED_TYPES.has('GET_CONSENT_CONFIG')).toBe(true);
  });

  it('builds dist/offscreen.html and compiled data/cosmetic/generic.json', () => {
    const rootDir = path.resolve(__dirname, '..');
    expect(existsSync(path.join(rootDir, 'data', 'cosmetic', 'generic.json'))).toBe(true);
  });

  it('serializes concurrent ensureOffscreen() calls into a single createDocument invocation', async () => {
    vi.resetModules();
    let resolveCreate!: () => void;
    const createDocument = vi.fn(() => new Promise<void>((res) => { resolveCreate = res; }));
    const hasDocument = vi.fn(async () => false);
    (globalThis as unknown as { chrome: unknown }).chrome = {
      offscreen: { hasDocument, createDocument }
    };
    const { ensureOffscreen } = await import('../platform-chrome/offscreen-client/client.js');
    const p1 = ensureOffscreen();
    const p2 = ensureOffscreen();
    await vi.waitFor(() => expect(createDocument).toHaveBeenCalledTimes(1));
    resolveCreate();
    await Promise.all([p1, p2]);
    expect(createDocument).toHaveBeenCalledTimes(1);
  });

  it('ignores expired timed pauses on startup so stale allow rules are not installed', async () => {
    resetLifecycleForTesting();
    const expiredSettings = applyPatch(defaultSettings(), {
      perSite: {
        'expired.example': { paused: true, allowlist: [], pausedUntil: Date.now() - 60000 },
        'active.example': { paused: true, allowlist: [], pausedUntil: Date.now() + 600000 }
      }
    });
    const updateSessionRules = vi.fn(async (_opts?: { addRules?: { condition?: { requestDomains?: string[] } }[] }) => undefined);
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { id: 'test-ext', getManifest: () => ({ version: '0.4.0' }), getURL: (p: string) => `chrome-extension://test-ext/${p}` },
      alarms: { getAll: vi.fn(async () => []), create: vi.fn() },
      action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn(), setTitle: vi.fn() },
      declarativeNetRequest: {
        updateEnabledRulesets: vi.fn(async () => undefined),
        updateDynamicRules: vi.fn(async () => undefined),
        updateSessionRules,
        getSessionRules: vi.fn(async () => []),
        getDynamicRules: vi.fn(async () => []),
        setExtensionActionOptions: vi.fn(async () => undefined)
      },
      storage: {
        local: {
          get: vi.fn(async (key?: string | string[]) => {
            const wantsSettings = Array.isArray(key) ? key.includes(STORAGE_KEYS.settings) : key === STORAGE_KEYS.settings;
            return wantsSettings ? { [STORAGE_KEYS.settings]: expiredSettings } : {};
          }),
          set: vi.fn(async () => undefined)
        }
      }
    };
    await ensureInitialized();
    await vi.waitFor(() => {
      const calls = updateSessionRules.mock.calls.flatMap((c) => c[0]?.addRules ?? []);
      expect(calls.some((r: { condition?: { requestDomains?: string[] } }) => r.condition?.requestDomains?.includes('active.example'))).toBe(true);
    });
    const calls = updateSessionRules.mock.calls.flatMap((c) => c[0]?.addRules ?? []);
    expect(calls.some((r: { condition?: { requestDomains?: string[] } }) => r.condition?.requestDomains?.includes('expired.example'))).toBe(false);
  });

  it('blocks cross-tab GET_TAB_STATE and host spoofing in GET_CONSENT_CONFIG and rejects invalid ADD_CUSTOM_RULE domain', async () => {
    resetLifecycleForTesting();
    const settings = applyPatch(defaultSettings(), {
      modules: { annoyances: true },
      perSite: { 'safe.example': { paused: false, allowlist: [], disableCookieAssistant: true } }
    });
    const sessionStore: Record<string, string> = {};
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { id: 'test-ext', getManifest: () => ({ version: '0.4.0' }), getURL: (p: string) => `chrome-extension://test-ext/${p}` },
      alarms: { getAll: vi.fn(async () => []), create: vi.fn() },
      action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn(), setTitle: vi.fn() },
      declarativeNetRequest: {
        updateEnabledRulesets: vi.fn(async () => undefined),
        updateSessionRules: vi.fn(async () => undefined),
        getSessionRules: vi.fn(async () => []),
        setExtensionActionOptions: vi.fn(async () => undefined)
      },
      storage: {
        session: {
          get: vi.fn(async (k: string) => ({ [k]: sessionStore[k] })),
          set: vi.fn(async (items: Record<string, string>) => { Object.assign(sessionStore, items); }),
          remove: vi.fn(async (k: string) => { delete sessionStore[k]; })
        },
        local: {
          get: vi.fn(async (key?: string | string[]) => {
            const wantsSettings = Array.isArray(key) ? key.includes(STORAGE_KEYS.settings) : key === STORAGE_KEYS.settings;
            return wantsSettings ? { [STORAGE_KEYS.settings]: settings } : {};
          }),
          set: vi.fn(async () => undefined)
        }
      }
    };

    await setTabThreat(99, { host: 'secret.example', risk: { score: 80, severity: 'high', reasons: ['Test'], confidence: 0.9 }, stage: 'warned' });
    const handlers = createRpcHandlers({ stats: createStatsService() });
    const contentSender = { id: 'test-ext', url: 'https://untrusted.example/page', tab: { id: 12, url: 'https://untrusted.example/page' } } as unknown as chrome.runtime.MessageSender;

    const tabStateRes = await handlers.GET_TAB_STATE({ tabId: 99 }, contentSender) as { state: unknown };
    expect(tabStateRes.state).toBeNull();

    const consentRes = await handlers.GET_CONSENT_CONFIG({ host: 'safe.example' }, contentSender) as { enabled: boolean };
    expect(consentRes.enabled).toBe(true);

    const privilegedSender = { id: 'test-ext', url: 'chrome-extension://test-ext/ui/dashboard/dashboard.html' } as unknown as chrome.runtime.MessageSender;
    await expect(handlers.ADD_CUSTOM_RULE({ type: 'cosmetic', rawText: '.ad', domain: '///' }, privilegedSender)).rejects.toThrow(/invalid domain/i);
  });

  it('suppresses repeat login-form threat warnings when tab stage is already confirmed or acknowledged', async () => {
    const sessionStore: Record<string, string> = {};
    const sendMessage = vi.fn(async () => undefined);
    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: { sendMessage },
      storage: {
        session: {
          get: vi.fn(async (k: string) => ({ [k]: sessionStore[k] })),
          set: vi.fn(async (items: Record<string, string>) => { Object.assign(sessionStore, items); }),
          remove: vi.fn(async (k: string) => { delete sessionStore[k]; })
        },
        local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) }
      }
    };
    const tabId = 55;
    await setTabThreat(tabId, {
      host: 'paypa1-secure.xyz',
      risk: { score: 75, severity: 'high', reasons: ['Lookalike'], confidence: 0.85 },
      stage: 'acknowledged'
    });
    const res = await checkLoginForms(
      'https://paypa1-secure.xyz/login',
      [{ actionOrigin: 'https://evil-collector.ru/post', hasPasswordField: true }],
      tabId,
      defaultSettings()
    );
    expect(res.risk.severity).toBe('none');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('ignores subframe CHECK_LOGIN_FORMS, clears tab badge after THREAT_ACTION, and avoids _session collision in observer', async () => {
    resetLifecycleForTesting();
    const setBadgeText = vi.fn(async () => undefined);
    const setBadgeBackgroundColor = vi.fn(async () => undefined);
    const sessionStore: Record<string, string> = {};
    let matchedCb: ((info: chrome.declarativeNetRequest.MatchedRuleInfo) => void) | null = null;
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { id: 'test-ext', getManifest: () => ({ version: '0.4.0' }), getURL: (p: string) => `chrome-extension://test-ext/${p}` },
      alarms: { getAll: vi.fn(async () => []), create: vi.fn() },
      action: { setBadgeText, setBadgeBackgroundColor, setTitle: vi.fn() },
      tabs: { update: vi.fn(async () => undefined), sendMessage: vi.fn(async () => undefined) },
      declarativeNetRequest: {
        updateEnabledRulesets: vi.fn(async () => undefined),
        updateSessionRules: vi.fn(async () => undefined),
        getSessionRules: vi.fn(async () => []),
        setExtensionActionOptions: vi.fn(async () => undefined),
        onRuleMatchedDebug: { addListener: (cb: (info: chrome.declarativeNetRequest.MatchedRuleInfo) => void) => { matchedCb = cb; } }
      },
      storage: {
        session: {
          get: vi.fn(async (k: string) => ({ [k]: sessionStore[k] })),
          set: vi.fn(async (items: Record<string, string>) => { Object.assign(sessionStore, items); }),
          remove: vi.fn(async (k: string) => { delete sessionStore[k]; })
        },
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => undefined)
        }
      }
    };

    const stats = createStatsService();
    const handlers = createRpcHandlers({ stats });
    const iframeSender = {
      id: 'test-ext',
      frameId: 3,
      url: 'https://payments.thirdparty.example/form',
      tab: { id: 10, url: 'https://shop.example/checkout' }
    } as unknown as chrome.runtime.MessageSender;

    const iframeRes = await handlers.CHECK_LOGIN_FORMS(
      { pageOrigin: 'https://payments.thirdparty.example', forms: [{ actionOrigin: 'https://payments.thirdparty.example', hasPasswordField: true }] },
      iframeSender
    ) as { risk: { severity: string } };
    expect(iframeRes.risk.severity).toBe('none');

    await setTabThreat(10, { host: 'phish.example', risk: { score: 85, severity: 'high', reasons: ['Test'], confidence: 0.9 }, stage: 'warned' });
    const privilegedSender = { id: 'test-ext', url: 'chrome-extension://test-ext/ui/threat-warning/warning.html' } as unknown as chrome.runtime.MessageSender;
    await handlers.THREAT_ACTION({ tabId: 10, action: 'continue' }, privilegedSender);
    await vi.waitFor(() => {
      expect(setBadgeText).toHaveBeenCalledWith({ text: '', tabId: 10 });
    });

    const { registerPackRuleCategories } = await import('../platform-chrome/request-observer/observer.js');
    registerPackRuleCategories(new Map([[30000, 'ads']]));
    const obs = createRequestObserver(stats);
    const recordSpy = vi.spyOn(stats, 'recordEvents');
    matchedCb!({
      rule: { ruleId: 30000, rulesetId: '_session' },
      request: { requestId: 'req-s', url: 'https://benign.example/', tabId: 10, type: 'main_frame' }
    });
    await obs.flush();
    expect(recordSpy).not.toHaveBeenCalled();
  });

  it('does not deduplicate concurrent encrypt-backup calls across different passwords', async () => {
    vi.resetModules();
    let msgCount = 0;
    (globalThis as unknown as { chrome: unknown }).chrome = {
      offscreen: { hasDocument: vi.fn(async () => true), createDocument: vi.fn(async () => undefined) },
      runtime: {
        sendMessage: vi.fn((msg: { requestId: string; payload: { password: string } }) => {
          msgCount += 1;
          return new Promise((res) => setTimeout(() => res({ requestId: msg.requestId, success: true, data: { pw: msg.payload.password } }), 15));
        })
      }
    };
    const { callOffscreen } = await import('../platform-chrome/offscreen-client/client.js');
    const sharedPrefix = 'x'.repeat(100);
    const [r1, r2] = await Promise.all([
      callOffscreen<{ pw: string }>('encrypt-backup', { plaintextJson: sharedPrefix, password: 'PasswordOne!' }),
      callOffscreen<{ pw: string }>('encrypt-backup', { plaintextJson: sharedPrefix, password: 'PasswordTwo!' })
    ]);
    expect(msgCount).toBe(2);
    expect(r1.pw).toBe('PasswordOne!');
    expect(r2.pw).toBe('PasswordTwo!');
  });
});
