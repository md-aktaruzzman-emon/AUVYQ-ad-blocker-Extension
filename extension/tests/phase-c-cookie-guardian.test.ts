import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  classifyCookieCategory
} from '../platform-chrome/rpc/handlers-privacy.js';
import {
  isKnownTrackingCookie,
  cleanupForTab,
  handleCookieChanged,
  sweepTrackerCookies,
  resetCookieGuardStateForTesting
} from '../platform-chrome/cookie-guard/guard.js';
import { defaultSettings } from '../core/storage/schema.js';
import type { Settings } from '../types/schemas.js';

describe('Phase C (Task C1) — Smart Cookie Guardian & Unified Classification', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetCookieGuardStateForTesting();
  });

  afterEach(() => {
    resetCookieGuardStateForTesting();
  });

  it('C1.1: agrees strictly between UI classifier (classifyCookieCategory) and Cookie Guard (isKnownTrackingCookie) across conflicting security/auth/shopping cookies', () => {
    const protectedSamples = [
      { domain: '.example.com', name: '__cf_bm' },
      { domain: '.example.com', name: 'cf_clearance' },
      { domain: 'blog.example.org', name: 'wordpress_logged_in_a1b2c3' },
      { domain: 'store.myshopify.com', name: 'cart' },
      { domain: 'checkout.example.com', name: 'checkout_token' },
      { domain: '.google.com', name: 'APISID' },
      { domain: '.google.com', name: 'SAPISID' },
      { domain: '.google.com', name: '__Secure-3PAPISID' },
      { domain: 'portal.example.com', name: 'JSESSIONID' }
    ];

    for (const sample of protectedSamples) {
      expect(isKnownTrackingCookie(sample), `Guard must protect ${sample.name}`).toBe(false);
      const category = classifyCookieCategory(sample.domain, sample.name);
      expect(
        ['authentication', 'essential', 'security', 'shopping', 'session'].includes(category),
        `UI category for ${sample.name} on ${sample.domain} must be protected, got "${category}"`
      ).toBe(true);
    }

    const trackerSamples = [
      { domain: '.doubleclick.net', name: 'IDE' },
      { domain: 'google-analytics.com', name: '_ga' },
      { domain: 'shop.example.com', name: '_fbp' }
    ];

    for (const sample of trackerSamples) {
      expect(isKnownTrackingCookie(sample)).toBe(true);
      const category = classifyCookieCategory(sample.domain, sample.name);
      expect(['tracker', 'analytics', 'advertising'].includes(category)).toBe(true);
    }
  });

  it('C1.2: NEVER calls chrome.cookies.getAll({}) or deletes unrelated domains inside cleanupForTab when observed hosts are empty (even under Strong/Maximum presets)', async () => {
    const getAllSpy = vi.fn(async () => [
      { name: 'IDE', domain: '.doubleclick.net', path: '/', secure: true, storeId: '0' },
      { name: '_ga', domain: 'unrelated-bank.example', path: '/', secure: true, storeId: '0' }
    ]);
    const removeSpy = vi.fn(async () => ({}));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      cookies: { getAll: getAllSpy, remove: removeSpy }
    };

    for (const preset of ['balanced', 'strong', 'maximum'] as const) {
      getAllSpy.mockClear();
      removeSpy.mockClear();
      const settings: Settings = { ...defaultSettings(), preset };
      const res = await cleanupForTab(settings, 42, new Set());
      expect(res.removed).toBe(0);
      expect(getAllSpy).not.toHaveBeenCalled();
      expect(removeSpy).not.toHaveBeenCalled();
    }
  });

  it('C1.2b: restricts cleanupForTab lookup strictly to observed tracker domains and ignores unrelated/auth/cart cookies', async () => {
    const getAllSpy = vi.fn(async (query: { domain?: string }) => {
      if (query.domain === 'doubleclick.net') {
        return [
          { name: 'IDE', domain: '.doubleclick.net', path: '/', secure: true, storeId: '0' },
          { name: 'cart', domain: '.doubleclick.net', path: '/', secure: true, storeId: '0' }
        ];
      }
      return [];
    });
    const removeSpy = vi.fn(async () => ({}));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      cookies: { getAll: getAllSpy, remove: removeSpy }
    };

    const settings: Settings = { ...defaultSettings(), preset: 'balanced' };
    const res = await cleanupForTab(settings, 7, new Set(['doubleclick.net', 'mynews.example.org']));

    expect(getAllSpy).toHaveBeenCalledTimes(1);
    expect(getAllSpy).toHaveBeenCalledWith({ domain: 'doubleclick.net' });
    expect(res.removed).toBe(1);
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledWith(expect.objectContaining({ name: 'IDE', storeId: '0' }));
  });

  it('C1.3: enforces pause protection in cleanupForTab (including parent-domain matches) while allowing expired pauses to resume protection', async () => {
    const getAllSpy = vi.fn(async () => [
      { name: 'IDE', domain: 'ads.doubleclick.net', path: '/', secure: true, storeId: '0' }
    ]);
    const removeSpy = vi.fn(async () => ({}));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      cookies: { getAll: getAllSpy, remove: removeSpy }
    };

    const activePauseSettings: Settings = {
      ...defaultSettings(),
      perSite: {
        'doubleclick.net': { paused: true, allowlist: [], pausedUntil: Date.now() + 600_000 }
      }
    };
    const pausedRes = await cleanupForTab(activePauseSettings, 9, new Set(['ads.doubleclick.net']));
    expect(pausedRes.removed).toBe(0);
    expect(removeSpy).not.toHaveBeenCalled();

    const expiredPauseSettings: Settings = {
      ...defaultSettings(),
      perSite: {
        'doubleclick.net': { paused: true, allowlist: [], pausedUntil: Date.now() - 10_000 }
      }
    };
    const expiredRes = await cleanupForTab(expiredPauseSettings, 9, new Set(['ads.doubleclick.net']));
    expect(expiredRes.removed).toBe(1);
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it('C1.4: prevents chrome.cookies.onChanged re-entrancy loops while allowing distinct storeId/cookie names and cleaning up errors', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const setSpy = vi.fn(async () => ({} as chrome.cookies.Cookie));
    const removeSpy = vi.fn(async () => ({}));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      cookies: { set: setSpy, remove: removeSpy }
    };

    const settings: Settings = { ...defaultSettings(), preset: 'balanced' };
    const eventA = {
      removed: false,
      cause: 'explicit' as const,
      cookie: {
        name: '_ga',
        value: 'GA1.2.1',
        domain: 'example.com',
        path: '/',
        secure: true,
        httpOnly: false,
        sameSite: 'lax' as const,
        hostOnly: false,
        session: false,
        storeId: '0',
        expirationDate: nowSec + 10_000_000
      }
    };

    const first = await handleCookieChanged(eventA, settings);
    expect(first.truncated).toBe(true);
    expect(setSpy).toHaveBeenCalledTimes(1);

    // Self-triggered immediate re-entrant event for exact same store/cookie should be suppressed
    const replay = await handleCookieChanged(eventA, settings);
    expect(replay.truncated).toBe(false);
    expect(setSpy).toHaveBeenCalledTimes(1);

    // Different storeId ('1') must NOT be ignored
    const otherStore = {
      ...eventA,
      cookie: { ...eventA.cookie, storeId: '1' }
    };
    const store1Res = await handleCookieChanged(otherStore, settings);
    expect(store1Res.truncated).toBe(true);
    expect(setSpy).toHaveBeenCalledTimes(2);
  });

  it('C1.5: sweepTrackerCookies still guards essential/shopping/paused cookies even on explicit sweep', async () => {
    const getAllSpy = vi.fn(async () => [
      { name: 'cf_clearance', domain: '.doubleclick.net', path: '/', secure: true, storeId: '0' },
      { name: 'cart', domain: 'shop.doubleclick.net', path: '/', secure: true, storeId: '0' },
      { name: 'IDE', domain: 'sub.paused.example', path: '/', secure: true, storeId: '0' }
    ]);
    const removeSpy = vi.fn(async () => ({}));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      cookies: { getAll: getAllSpy, remove: removeSpy }
    };
    const settings: Settings = {
      ...defaultSettings(),
      perSite: { 'paused.example': { paused: true, allowlist: [] } }
    };
    const res = await sweepTrackerCookies(settings);
    expect(res.removed).toBe(0);
    expect(removeSpy).not.toHaveBeenCalled();
  });

  it('C1.6: respects paused tabHost and isolates partial deletion failures without wedging future cookie operations', async () => {
    const getAllSpy = vi.fn(async () => [
      { name: 'IDE', domain: '.doubleclick.net', path: '/', secure: true, storeId: '0' },
      { name: 'DSID', domain: '.doubleclick.net', path: '/', secure: true, storeId: '0' }
    ]);
    const removeSpy = vi.fn()
      .mockRejectedValueOnce(new Error('chrome.cookies.remove transient failure'))
      .mockResolvedValue({});
    (globalThis as unknown as { chrome: unknown }).chrome = {
      cookies: { getAll: getAllSpy, remove: removeSpy }
    };

    const pausedTabSettings: Settings = {
      ...defaultSettings(),
      perSite: { 'news.example.com': { paused: true, allowlist: [] } }
    };
    const skippedRes = await cleanupForTab(pausedTabSettings, 11, new Set(['doubleclick.net']), 'news.example.com');
    expect(skippedRes.removed).toBe(0);
    expect(skippedRes.skipped).toBe('site paused');
    expect(removeSpy).not.toHaveBeenCalled();

    // Active tab with partial removal error should still finish remaining cookie removals cleanly
    const partialRes = await cleanupForTab(defaultSettings(), 12, new Set(['doubleclick.net']), 'unpaused.example');
    expect(removeSpy).toHaveBeenCalledTimes(2);
    expect(partialRes.removed).toBe(1);
  });
});
