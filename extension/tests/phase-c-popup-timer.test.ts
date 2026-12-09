import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPrivacyHandlers } from '../platform-chrome/rpc/handlers-privacy.js';
import { createStatsService } from '../core/stats/snapshot.js';
import { defaultSettings, STORAGE_KEYS } from '../core/storage/schema.js';
import { setCachedSettings } from '../platform-chrome/lifecycle/lifecycle.js';

describe('Phase C (Task C4) — Popup Website-Pause Timer Contract & Countdown UX', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('C4.1: exposes authoritative pausedUntil and remainingSeconds directly on GET_SNAPSHOT when site pause has an expiration', async () => {
    const pausedUntil = Date.now() + 25 * 60 * 1000;
    const settings = {
      ...defaultSettings(),
      perSite: {
        'news.example.com': { paused: true, allowlist: [], pausedUntil }
      }
    };
    setCachedSettings(settings);

    const localData: Record<string, unknown> = {
      [STORAGE_KEYS.settings]: settings
    };
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: vi.fn(async (keys: string | string[]) => {
            const arr = Array.isArray(keys) ? keys : [keys];
            const out: Record<string, unknown> = {};
            for (const k of arr) if (k in localData) out[k] = localData[k];
            return out;
          }),
          set: vi.fn(async (patch: Record<string, unknown>) => {
            Object.assign(localData, patch);
          })
        },
        session: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => undefined)
        }
      },
      tabs: {
        query: vi.fn(async () => [{ id: 10, url: 'https://news.example.com/article' }])
      },
      runtime: {
        getManifest: () => ({ version: '0.4.0' }),
        getURL: (p: string) => p
      },
      declarativeNetRequest: {
        updateEnabledRulesets: vi.fn(async () => undefined),
        updateSessionRules: vi.fn(async () => undefined),
        getDynamicRules: vi.fn(async () => []),
        getSessionRules: vi.fn(async () => [])
      },
      alarms: {
        create: vi.fn(async () => undefined)
      },
      action: {
        setBadgeText: vi.fn(async () => undefined),
        setBadgeBackgroundColor: vi.fn(async () => undefined)
      }
    };

    const stats = createStatsService();
    const handlers = createPrivacyHandlers(stats);
    const snapshot = (await handlers.GET_SNAPSHOT(undefined, {})) as {
      sitePaused: boolean;
      pausedUntil: number | null;
      remainingSeconds: number | null;
      host: string;
    };

    expect(snapshot.host).toBe('news.example.com');
    expect(snapshot.sitePaused).toBe(true);
    expect(snapshot.pausedUntil).toBe(pausedUntil);
    expect(typeof snapshot.remainingSeconds).toBe('number');
    expect(snapshot.remainingSeconds!).toBeGreaterThan(1400);
    expect(snapshot.remainingSeconds!).toBeLessThanOrEqual(1500);
  });

  it('C4.2: popup.js reads pausedUntil directly from GET_SNAPSHOT and cleans up countdown interval on pagehide without leaving orphaned polling', () => {
    const popupJs = readFileSync(resolve(__dirname, '../ui/popup/popup.js'), 'utf8');
    expect(popupJs).toContain('pausedUntil');
    expect(popupJs).toContain('clearInterval');
    expect(popupJs).toContain('pagehide');
    expect(popupJs).not.toMatch(/data\.siteReport\?\.remainingSeconds(?!\s)/);
  });

  it('C4.3: returns null pausedUntil/remainingSeconds on expired, indefinite, or unpaused sites without fabricating countdowns', async () => {
    const expiredSettings = {
      ...defaultSettings(),
      perSite: {
        'expired.example': { paused: true, allowlist: [], pausedUntil: Date.now() - 5000 },
        'indefinite.example': { paused: true, allowlist: [], pausedUntil: null }
      }
    };

    const runWithHost = async (activeHost: string) => {
      setCachedSettings(expiredSettings);
      (globalThis as unknown as { chrome: unknown }).chrome = {
        storage: {
          local: {
            get: vi.fn(async () => ({ [STORAGE_KEYS.settings]: expiredSettings })),
            set: vi.fn(async () => undefined)
          },
          session: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) }
        },
        tabs: { query: vi.fn(async () => [{ id: 1, url: `https://${activeHost}/` }]) },
        runtime: { getManifest: () => ({ version: '0.4.0' }), getURL: (p: string) => p },
        declarativeNetRequest: {
          updateEnabledRulesets: vi.fn(async () => undefined),
          updateSessionRules: vi.fn(async () => undefined),
          getDynamicRules: vi.fn(async () => []),
          getSessionRules: vi.fn(async () => [])
        },
        alarms: { create: vi.fn(async () => undefined) },
        action: { setBadgeText: vi.fn(async () => undefined), setBadgeBackgroundColor: vi.fn(async () => undefined) }
      };
      const handlers = createPrivacyHandlers(createStatsService());
      return (await handlers.GET_SNAPSHOT(undefined, {})) as {
        sitePaused: boolean;
        pausedUntil: number | null;
        remainingSeconds: number | null;
      };
    };

    const expiredSnap = await runWithHost('expired.example');
    expect(expiredSnap.sitePaused).toBe(false);
    expect(expiredSnap.pausedUntil).toBeNull();
    expect(expiredSnap.remainingSeconds).toBeNull();

    const indefiniteSnap = await runWithHost('indefinite.example');
    expect(indefiniteSnap.sitePaused).toBe(true);
    expect(indefiniteSnap.pausedUntil).toBeNull();
    expect(indefiniteSnap.remainingSeconds).toBeNull();
  });
});
