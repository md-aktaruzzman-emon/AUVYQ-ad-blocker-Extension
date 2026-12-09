import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createSystemHandlers } from '../platform-chrome/rpc/handlers-system.js';
import { createStatsService } from '../core/stats/snapshot.js';
import { resetLifecycleForTesting } from '../platform-chrome/lifecycle/lifecycle.js';
import { STORAGE_KEYS } from '../core/storage/schema.js';
import { LocalUrlRiskClassifier } from '../core/ml/url-classifier.js';
import { setActiveRiskModel, clearMlInferenceCache } from '../core/ml/classify.js';

describe('Phase B (B3/B4) — Complete AUVYQ Factory Reset', () => {
  beforeEach(() => {
    resetLifecycleForTesting();
    vi.restoreAllMocks();
  });

  function setupChromeResetHarness(opts?: { failUserDnr?: boolean }) {
    const localStore: Record<string, unknown> = {
      [STORAGE_KEYS.settings]: { preset: 'maximum', masterEnabled: false, theme: 'light' },
      [STORAGE_KEYS.customRules]: [{ id: 'cr-1', type: 'network', rawText: '||ads.example^', enabled: true, createdAt: 1 }],
      [STORAGE_KEYS.cosmeticBypass]: { masterEnabled: false, cosmeticEnabled: false, pausedHosts: ['paused.example'] },
      [STORAGE_KEYS.snapshots]: { '2026-12-09': { day: '2026-12-09', adsBlocked: 99, trackersBlocked: 10, paramsStripped: 2, cosmeticHidden: 5, threats: 1, cookiesCleaned: 3, updatedAt: 1 } },
      [STORAGE_KEYS.siteStats]: { '2026-12-09': { 'example.com': { ads: 5, trackers: 1, params: 0, cosmetic: 2, threats: 0 } } },
      [STORAGE_KEYS.threatLog]: [{ time: 1, severity: 'high', host: 'bad.example', reason: 'test', action: 'warned' }],
      [STORAGE_KEYS.onboardingDone]: true,
      [STORAGE_KEYS.updateState]: { endpoint: 'https://updates.example/feed.json', lastCheck: 123, status: 'up-to-date' },
      [STORAGE_KEYS.pack]: { version: 999, dnrRules: { hotfix: [], trackers: [], ads: [] }, cosmetic: { genericCss: '', perDomain: {} }, scriptletDispatch: {}, stats: { rulesCompiled: 0, dropped: 0, downgradedToCosmetic: 0 } }
    };
    const sessionStore: Record<string, unknown> = { 'tabThreats:7': '{"host":"bad.example"}' };

    let dynamicRules = [
      { id: 10001, priority: 9000, action: { type: 'block' }, condition: { urlFilter: '||ads.example^' } },
      { id: 20050, priority: 1000, action: { type: 'block' }, condition: { urlFilter: '||pack.example^' } },
      { id: 55001, priority: 100, action: { type: 'allow' }, condition: { urlFilter: '||external-unrelated.example^' } }
    ];
    let sessionRules = [
      { id: 10012, priority: 10050, action: { type: 'allow' }, condition: { initiatorDomains: ['paused.example'] } },
      { id: 30000, priority: 30000, action: { type: 'allow' }, condition: { regexFilter: '^https?:' } },
      { id: 49999, priority: 1, action: { type: 'allow' }, condition: { urlFilter: '||foreign-session.example^' } }
    ];

    const cookiesRemove = vi.fn();
    const cookiesGetAll = vi.fn(async () => [{ name: 'SID', domain: 'example.com' }]);
    const updateEnabledRulesets = vi.fn(async () => undefined);

    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        id: 'auvyq-reset-test',
        getManifest: () => ({ version: '0.4.0' }),
        getURL: (p: string) => `chrome-extension://auvyq-reset-test/${p}`
      },
      storage: {
        local: {
          get: vi.fn(async (keys?: string | string[]) => {
            if (typeof keys === 'string') return { [keys]: localStore[keys] };
            if (Array.isArray(keys)) {
              const out: Record<string, unknown> = {};
              for (const k of keys) out[k] = localStore[k];
              return out;
            }
            return { ...localStore };
          }),
          set: vi.fn(async (patch: Record<string, unknown>) => {
            Object.assign(localStore, patch);
          }),
          remove: vi.fn(async (keys: string | string[]) => {
            for (const k of Array.isArray(keys) ? keys : [keys]) delete localStore[k];
          })
        },
        session: {
          get: vi.fn(async () => ({ ...sessionStore })),
          set: vi.fn(async (patch: Record<string, unknown>) => Object.assign(sessionStore, patch)),
          remove: vi.fn(async () => undefined),
          clear: vi.fn(async () => {
            for (const k of Object.keys(sessionStore)) delete sessionStore[k];
          })
        }
      },
      declarativeNetRequest: {
        getDynamicRules: vi.fn(async () => [...dynamicRules]),
        updateDynamicRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }: { removeRuleIds?: number[]; addRules?: typeof dynamicRules }) => {
          if (opts?.failUserDnr && removeRuleIds.some((id) => id >= 10000 && id <= 19999)) {
            throw new Error('simulated DNR write failure');
          }
          const rm = new Set(removeRuleIds);
          dynamicRules = [...dynamicRules.filter((r) => !rm.has(r.id)), ...addRules];
        }),
        getSessionRules: vi.fn(async () => [...sessionRules]),
        updateSessionRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }: { removeRuleIds?: number[]; addRules?: typeof sessionRules }) => {
          const rm = new Set(removeRuleIds);
          sessionRules = [...sessionRules.filter((r) => !rm.has(r.id)), ...addRules];
        }),
        updateEnabledRulesets,
        setExtensionActionOptions: vi.fn(async () => undefined)
      },
      alarms: { create: vi.fn(), getAll: vi.fn(async () => []) },
      action: { setBadgeText: vi.fn(async () => undefined), setBadgeBackgroundColor: vi.fn(async () => undefined), setTitle: vi.fn(async () => undefined) },
      cookies: { getAll: cookiesGetAll, remove: cookiesRemove }
    };

    return {
      localStore,
      sessionStore,
      getDynamicRules: () => dynamicRules,
      getSessionRules: () => sessionRules,
      cookiesRemove,
      updateEnabledRulesets
    };
  }

  it('clears customRules, cosmeticBypass, user/pack DNR rules, AUVYQ session rules, pending stats, and ML cache while preserving non-AUVYQ DNR & browser cookies', async () => {
    const harness = setupChromeResetHarness();
    const stats = createStatsService();
    // Queue buffered events that would otherwise flush later!
    await stats.recordEvents([{ category: 'ads', count: 5 }]);

    const mlModel = new LocalUrlRiskClassifier();
    setActiveRiskModel(mlModel);
    await mlModel.classify('https://example.org/login', { hostname: 'example.org', url: 'https://example.org/login' });
    expect(mlModel.getModelMetadata().cacheEntries).toBeGreaterThan(0);

    const handlers = createSystemHandlers(stats, { onReset: () => clearMlInferenceCache() });
    const res = await handlers.CLEAR_AUVYQ_DATA(undefined, {});
    expect(res).toMatchObject({ cleared: true });

    // Custom rules & cosmetic bypass cleared/reset
    expect(harness.localStore[STORAGE_KEYS.customRules]).toBeUndefined();
    expect(harness.localStore[STORAGE_KEYS.snapshots]).toBeUndefined();
    expect(harness.localStore[STORAGE_KEYS.siteStats]).toBeUndefined();
    expect(harness.localStore[STORAGE_KEYS.threatLog]).toBeUndefined();

    // Pending in-memory stats must NOT survive reset and pollute today's snapshot
    await stats.flush();
    expect((await stats.getToday()).adsBlocked).toBe(0);

    // User DNR (10001) & pack DNR (20050) removed; non-AUVYQ DNR (55001) preserved
    const remainingIds = harness.getDynamicRules().map((r) => r.id);
    expect(remainingIds).not.toContain(10001);
    expect(remainingIds).not.toContain(20050);
    expect(remainingIds).toContain(55001);

    // AUVYQ session rules (10012, 30000) removed; unrelated session rule preserved
    const remainingSessionIds = harness.getSessionRules().map((r) => r.id);
    expect(remainingSessionIds).not.toContain(10012);
    expect(remainingSessionIds).not.toContain(30000);
    expect(remainingSessionIds).toContain(49999);

    // Default static rulesets resynced for default balanced preset & ML cache cleared
    expect(harness.updateEnabledRulesets).toHaveBeenCalled();
    expect(mlModel.getModelMetadata().cacheEntries).toBe(0);

    // Browser cookies strictly untouched
    expect(harness.cookiesRemove).not.toHaveBeenCalled();
  });

  it('invokes onReset callback, supports consecutive idempotent resets, and surfaces session storage errors', async () => {
    const harness = setupChromeResetHarness();
    const stats = createStatsService();
    const onReset = vi.fn();
    const handlers = createSystemHandlers(stats, { onReset });

    const first = await handlers.CLEAR_AUVYQ_DATA(undefined, {});
    expect(first).toEqual({ cleared: true });
    expect(onReset).toHaveBeenCalledTimes(1);

    // Modify settings after first reset, then run second reset to confirm idempotency
    harness.localStore[STORAGE_KEYS.settings] = { preset: 'strict', aiEnabled: true };
    const second = await handlers.CLEAR_AUVYQ_DATA(undefined, {});
    expect(second).toEqual({ cleared: true });
    expect(onReset).toHaveBeenCalledTimes(2);
    expect((harness.localStore[STORAGE_KEYS.settings] as Record<string, unknown>)['preset']).toBe('balanced');

    // Surface chrome.storage.session.clear failures instead of silently resolving
    const chromeObj = (globalThis as unknown as {
      chrome: { storage: { session: { clear: () => Promise<void> } } };
    }).chrome;
    chromeObj.storage.session.clear = vi.fn(async () => {
      throw new Error('session clear failure');
    });
    await expect(handlers.CLEAR_AUVYQ_DATA(undefined, {})).rejects.toThrow(/session clear failure/i);
  });

  it('throws honestly instead of reporting complete success when DNR cleanup fails midway', async () => {
    setupChromeResetHarness({ failUserDnr: true });
    const stats = createStatsService();
    const handlers = createSystemHandlers(stats);
    await expect(handlers.CLEAR_AUVYQ_DATA(undefined, {})).rejects.toThrow();
  });

  it('blocks unprivileged web/content-script senders from calling CLEAR_AUVYQ_DATA via RPC router', async () => {
    setupChromeResetHarness();
    const stats = createStatsService();
    const handlers = createSystemHandlers(stats);
    const { createRpcRouter } = await import('../platform-chrome/rpc/rpc.js');
    const chromeObj = (globalThis as unknown as {
      chrome: { runtime: { id: string; getURL: (p: string) => string } };
    }).chrome;
    chromeObj.runtime = {
      id: 'ext-phase-b-test',
      getURL: (p: string) => `chrome-extension://ext-phase-b-test/${p}`
    };

    const router = createRpcRouter(handlers);
    const res = await router.handle(
      { v: 1, requestId: 'req-reset-denied', type: 'CLEAR_AUVYQ_DATA' },
      { id: 'ext-phase-b-test', tab: { id: 1, url: 'https://untrusted.example/page' } as chrome.tabs.Tab, url: 'https://untrusted.example/page' }
    );
    expect(res.success).toBe(false);
    expect(String(res.error || '')).toMatch(/unauthorized|denied|privileged/i);
  });
});
