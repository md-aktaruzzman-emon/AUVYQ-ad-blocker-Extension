/*
 * Cookie Guard. Uses the unified core cookie classifier and performs strictly scoped,
 * pause-aware, re-entrancy-safe cleanup of tracking cookies. Never performs hidden
 * browser-wide sweeps on tab close or deletes authentication/security/shopping cookies.
 */
import type { Settings } from '../../types/schemas.js';
import { getDomainCandidates, normalizeHostname } from '../../core/domain/normalize.js';
import { createLogger } from '../../core/logging/logger.js';
import { isSitePaused } from '../../core/storage/settings.js';
import {
  classifyCookieDomain,
  classifyCookieCategory,
  classifyCookieDetailed,
  isTrackerDomain,
  isKnownTrackingCookie
} from '../../core/cookie-classifier/classifier.js';

export {
  classifyCookieDomain,
  classifyCookieCategory,
  classifyCookieDetailed,
  isTrackerDomain,
  isKnownTrackingCookie
};

const log = createLogger('cookie-guard');

export interface CookieCleanupResult {
  removed: number;
  skipped: string;
}

export const MAX_TRACKER_LIFETIME_SECONDS = 86400; // 24 hours maximum for persistent tracking cookies

const SELF_TRIGGER_TTL_MS = 2000;
const MAX_RECENT_COOKIE_OPS = 512;
const inFlightCookieOps = new Set<string>();
const recentCookieOps = new Map<string, number>();

function cookieOperationKey(cookie: { storeId?: string; domain: string; name: string; path?: string }): string {
  const store = cookie.storeId ?? '0';
  const domain = normalizeHostname(cookie.domain.replace(/^\./, ''));
  const hostScope = cookie.domain.startsWith('.') ? `.${domain}` : domain;
  const path = cookie.path && cookie.path.startsWith('/') ? cookie.path : '/';
  return `${store}|${hostScope}|${cookie.name}|${path}`;
}

function isSelfTriggeredCookieOp(key: string): boolean {
  if (inFlightCookieOps.has(key)) return true;
  const expiresAt = recentCookieOps.get(key);
  if (expiresAt === undefined) return false;
  if (Date.now() <= expiresAt) return true;
  recentCookieOps.delete(key);
  return false;
}

function recordSelfCookieOp(key: string): void {
  if (recentCookieOps.size >= MAX_RECENT_COOKIE_OPS && !recentCookieOps.has(key)) {
    const oldest = recentCookieOps.keys().next().value;
    if (oldest !== undefined) recentCookieOps.delete(oldest);
  }
  recentCookieOps.set(key, Date.now() + SELF_TRIGGER_TTL_MS);
}

export function resetCookieGuardStateForTesting(): void {
  inFlightCookieOps.clear();
  recentCookieOps.clear();
}

export function cookieUrl(cookie: { domain: string; path?: string; secure?: boolean }): string {
  const protocol = cookie.secure ? 'https:' : 'http:';
  const domain = cookie.domain.replace(/^\./, '');
  const path = cookie.path && cookie.path.startsWith('/') ? cookie.path : '/';
  return `${protocol}//${domain}${path}`;
}

/**
 * Evaluates pause state cleanly across leading-dot domains and parent domains,
 * while ignoring expired pauses via settings.isSitePaused().
 */
export function isSitePausedForCookie(settings: Settings, cookieDomain: string): boolean {
  const host = normalizeHostname(cookieDomain.replace(/^\./, ''));
  if (host.length === 0) return false;
  for (const candidate of getDomainCandidates(host)) {
    if (isSitePaused(settings, candidate)) return true;
  }
  return false;
}

/**
 * Anti-Persistent Profiling: Truncates long-lived tracking cookie lifespans (e.g. 2-year tracking cookies)
 * to a maximum of 24 hours to prevent cross-year device tracking without breaking active browsing sessions.
 */
export async function truncateTrackerCookieLifetime(cookie: chrome.cookies.Cookie): Promise<boolean> {
  if (!cookie.expirationDate) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  const remainingLifetime = cookie.expirationDate - nowSec;
  if (remainingLifetime > MAX_TRACKER_LIFETIME_SECONDS) {
    const key = cookieOperationKey(cookie);
    inFlightCookieOps.add(key);
    try {
      const url = cookieUrl(cookie);
      await chrome.cookies.set({
        url,
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain,
        path: cookie.path,
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
        storeId: cookie.storeId,
        expirationDate: nowSec + MAX_TRACKER_LIFETIME_SECONDS
      });
      recordSelfCookieOp(key);
      return true;
    } catch {
      return false;
    } finally {
      inFlightCookieOps.delete(key);
    }
  }
  return false;
}

export async function handleCookieChanged(
  changeInfo: chrome.cookies.CookieChangeInfo,
  settings: Settings
): Promise<{ removed: boolean; truncated: boolean }> {
  if (!settings.masterEnabled || !settings.modules.cookies) {
    return { removed: false, truncated: false };
  }
  if (changeInfo.removed) {
    return { removed: false, truncated: false };
  }
  const cookie = changeInfo.cookie;
  const key = cookieOperationKey(cookie);
  if (isSelfTriggeredCookieOp(key)) {
    return { removed: false, truncated: false };
  }
  if (isSitePausedForCookie(settings, cookie.domain)) {
    return { removed: false, truncated: false };
  }
  if (!isKnownTrackingCookie(cookie)) {
    return { removed: false, truncated: false };
  }

  // Strong & Maximum presets remove tracking cookies immediately.
  // Balanced preset truncates long-lived tracker lifetimes to 24h to prevent cross-year tracking without site breakage.
  if (settings.preset === 'strong' || settings.preset === 'maximum') {
    inFlightCookieOps.add(key);
    try {
      const url = cookieUrl(cookie);
      await chrome.cookies.remove({ url, name: cookie.name, storeId: cookie.storeId });
      recordSelfCookieOp(key);
      return { removed: true, truncated: false };
    } catch {
      return { removed: false, truncated: false };
    } finally {
      inFlightCookieOps.delete(key);
    }
  } else {
    const truncated = await truncateTrackerCookieLifetime(cookie);
    return { removed: false, truncated };
  }
}

export async function sweepTrackerCookies(settings: Settings): Promise<CookieCleanupResult> {
  if (!settings.masterEnabled || !settings.modules.cookies) {
    return { removed: 0, skipped: 'module disabled' };
  }
  let removed = 0;
  try {
    const all = await chrome.cookies.getAll({});
    for (const cookie of all) {
      if (!isKnownTrackingCookie(cookie)) continue;
      if (classifyCookieDomain(cookie.domain) !== 'tracker') continue;
      if (isSitePausedForCookie(settings, cookie.domain)) continue;
      const key = cookieOperationKey(cookie);
      if (isSelfTriggeredCookieOp(key)) continue;
      inFlightCookieOps.add(key);
      try {
        const url = cookieUrl(cookie);
        await chrome.cookies.remove({ url, name: cookie.name, storeId: cookie.storeId });
        recordSelfCookieOp(key);
        removed += 1;
      } catch {
        // individual removal failures are non-fatal
      } finally {
        inFlightCookieOps.delete(key);
      }
    }
  } catch (error) {
    log.warn('sweep failed', error instanceof Error ? error.message : String(error));
  }
  return { removed, skipped: '' };
}

/**
 * Tab-removal cleanup: removes ONLY tracker cookies belonging to verified tracker hosts
 * observed in that tab's context. Never triggers an unrestricted browser-wide sweep.
 */
export async function cleanupForTab(
  settings: Settings,
  _tabId: number,
  observedTrackerHosts: ReadonlySet<string>,
  tabHost?: string
): Promise<CookieCleanupResult> {
  if (!settings.masterEnabled || !settings.modules.cookies) {
    return { removed: 0, skipped: 'module disabled' };
  }
  if (tabHost && isSitePausedForCookie(settings, tabHost)) {
    return { removed: 0, skipped: 'site paused' };
  }
  if (!observedTrackerHosts || observedTrackerHosts.size === 0) {
    return { removed: 0, skipped: 'no tracker hosts observed' };
  }
  let removed = 0;
  for (const host of observedTrackerHosts) {
    const normalized = normalizeHostname(host);
    if (normalized.length === 0 || !isTrackerDomain(normalized)) continue;
    if (isSitePausedForCookie(settings, normalized)) continue;
    try {
      const cookies = await chrome.cookies.getAll({ domain: normalized });
      for (const cookie of cookies) {
        if (!isKnownTrackingCookie(cookie)) continue;
        if (classifyCookieDomain(cookie.domain) !== 'tracker') continue;
        if (isSitePausedForCookie(settings, cookie.domain)) continue;
        const key = cookieOperationKey(cookie);
        if (isSelfTriggeredCookieOp(key)) continue;
        inFlightCookieOps.add(key);
        try {
          const url = cookieUrl(cookie);
          await chrome.cookies.remove({ url, name: cookie.name, storeId: cookie.storeId });
          recordSelfCookieOp(key);
          removed += 1;
        } catch {
          // non-fatal
        } finally {
          inFlightCookieOps.delete(key);
        }
      }
    } catch {
      // non-fatal
    }
  }
  return { removed, skipped: '' };
}

export const COOKIE_SWEEP_ALARM = 'auvyq-cookie-sweep';
export const COOKIE_SWEEP_PERIOD_MINUTES = 15; // 15-minute periodic sweep alongside event-driven removal
