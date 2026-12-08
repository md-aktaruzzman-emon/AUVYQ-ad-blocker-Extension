/*
 * AUVYQ privacy, settings, site-pause, and cookie RPC handlers.
 */
import type { RpcHandler } from '../../types/messages.js';
import type { PresetName, Settings } from '../../types/schemas.js';
import { PRESETS } from '../../core/storage/schema.js';
import { applyPatch, applyPreset, setSitePaused, isSitePaused, type SettingsPatch } from '../../core/storage/settings.js';
import { validateHostnameInput, isRecord } from '../../core/validation/schemas.js';
import { normalizeHostname, matchSuffix } from '../../core/domain/normalize.js';
import type { createStatsService } from '../../core/stats/snapshot.js';
import { calculatePrivacyScore } from '../../core/privacy-score/calculator.js';
import { setSitePause } from '../dnr-adapter/adapter.js';
import { classifyWithModel, clearMlInferenceCache } from '../../core/ml/classify.js';
import { configureLogging } from '../../core/logging/logger.js';
import { isKnownTrackingCookie, sweepTrackerCookies } from '../cookie-guard/guard.js';
import { updateBadge } from '../badge/badge.js';
import { invalidateCosmeticCaches } from '../../core/cosmetic-engine/cache.js';
import {
  ensureInitialized,
  updateSettings,
  syncNetworkBlocking,
  settingsMutex
} from '../lifecycle/lifecycle.js';
import cookieClassification from '../../data/cookie-classification.json';

type StatsService = ReturnType<typeof createStatsService>;

const AD_DOMAIN_RE = /(googleadservices|googlesyndication|doubleclick|adnxs|criteo|rubiconproject|pubmatic|openx|casalemedia|taboola|outbrain|adroll|adsrvr|bluekai|demdex|krxd)\.(com|net|org)/i;
const SESSION_COOKIE_EXACT_RE = /^(ACCOUNT_CHOOSER|SID|HSID|SSID|__Secure-[13]PSID|__Secure-.*OSID|OSID|__Secure-DIVERSION.*|__Host-|auth|token|jwt|csrf|xsrf|session|PHPSESSID|JSESSIONID|ASPSESSIONID|connect\.sid)$/i;
const SESSION_COOKIE_PREFIX_RE = /^(sess|auth|token|jwt|csrf|xsrf|login|secure_session)/i;
const TRACKER_COOKIE_RE = /^(Conversion|APISID|SAPISID|__Secure-[13]PAPISID|1P_JAR|NID|ANID|IDE|DSID|OTZ|fr|_fbp|_fbc|track|_uetsid|_uetvid|_gcl_.*|_gac_.*|__cf_bm|uuid2|tuuid|anj|KRTBCOOKIE_.*)$/i;
const ANALYTICS_COOKIE_RE = /^(_ga(_.*)?|_gid|_gat|_clck|_clsk|_pk_.*|mp_.*|ajs_.*|__utma|__utmb|__utmc|__utmz)$/i;

/** Returns host extracted safely from sender tab or sender origin URL. */
export function senderTabHost(sender: chrome.runtime.MessageSender): string {
  const rawUrl = sender.tab?.url ?? sender.url;
  if (rawUrl === undefined) return '';
  try {
    return normalizeHostname(new URL(rawUrl).hostname);
  } catch {
    return '';
  }
}

/** Classifies a cookie by domain database and common cookie name heuristics. */
export function classifyCookieCategory(domain: string, name?: string): string {
  const normalized = normalizeHostname(domain.replace(/^\./, ''));
  const cookieName = name || '';

  if (SESSION_COOKIE_EXACT_RE.test(cookieName) || SESSION_COOKIE_PREFIX_RE.test(cookieName)) {
    if (!AD_DOMAIN_RE.test(normalized)) return 'session';
  }
  for (const rule of cookieClassification as { domain: string; category: string }[]) {
    if (matchSuffix(normalized, rule.domain)) return rule.category;
  }
  if (TRACKER_COOKIE_RE.test(cookieName)) return 'tracker';
  if (ANALYTICS_COOKIE_RE.test(cookieName)) return 'analytics';
  return 'unknown';
}

function formatHttpsUrl(host: string): string {
  const safeHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `https://${safeHost}/`;
}

function shouldResyncNetwork(current: Settings, next: Settings): boolean {
  return (
    next.masterEnabled !== current.masterEnabled ||
    next.modules.ads !== current.modules.ads ||
    next.modules.trackers !== current.modules.trackers ||
    next.modules.annoyances !== current.modules.annoyances
  );
}

async function removeSingleTrackingCookie(entry: Record<string, unknown>): Promise<boolean> {
  if (typeof entry['name'] !== 'string' || typeof entry['domain'] !== 'string') return false;
  if (!isKnownTrackingCookie({ name: entry['name'], domain: entry['domain'] })) return false;
  const category = classifyCookieCategory(entry['domain'], entry['name']);
  if (category !== 'tracker' && category !== 'analytics') return false;

  const domain = entry['domain'].replace(/^\./, '');
  const path = typeof entry['path'] === 'string' && entry['path'].startsWith('/') ? entry['path'] : '/';
  const storeId = typeof entry['storeId'] === 'string' ? entry['storeId'] : undefined;
  let removed = await chrome.cookies.remove({ url: `https://${domain}${path}`, name: entry['name'], storeId }).catch(() => null);
  if (!removed) {
    removed = await chrome.cookies.remove({ url: `http://${domain}${path}`, name: entry['name'], storeId }).catch(() => null);
  }
  return Boolean(removed);
}

/** Creates privacy, settings, site-pause, and cookie RPC handlers. */
export function createPrivacyHandlers(stats: StatsService): Record<string, RpcHandler> {
  return {
    GET_SNAPSHOT: async () => {
      const settings = await ensureInitialized();
      const snapshot = await stats.getToday();
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
      const host = senderTabHost({ tab: tabs[0] } as chrome.runtime.MessageSender);
      const sitePaused = host.length > 0 ? isSitePaused(settings, host) : false;
      const privacyReport = calculatePrivacyScore({ settings, siteContext: { host, paused: sitePaused }, snapshot });
      return {
        snapshot,
        privacyScore: privacyReport.score,
        privacyReport,
        masterEnabled: settings.masterEnabled,
        sitePaused,
        theme: settings.theme,
        host
      };
    },

    GET_PRIVACY_REPORT: async (payload, sender) => {
      const settings = await ensureInitialized();
      const requested = isRecord(payload) && typeof payload['host'] === 'string' ? payload['host'] : '';
      const host = normalizeHostname(requested.length > 0 ? requested : senderTabHost(sender));
      const siteCounters = host.length > 0 ? await stats.getSiteCounters(host, settings.logRetentionDays) : undefined;
      const snapshot = await stats.getToday();
      const sitePaused = host.length > 0 ? isSitePaused(settings, host) : false;
      return calculatePrivacyScore({
        settings,
        siteContext: { host, paused: sitePaused, trackersBlocked: siteCounters?.trackers, paramsStripped: siteCounters?.params },
        snapshot
      });
    },

    SWEEP_COOKIES: async () => sweepTrackerCookies(await ensureInitialized()),
    GET_STATS_HISTORY: async () => stats.getHistory((await ensureInitialized()).logRetentionDays),
    GET_SETTINGS: async () => ensureInitialized(),

    SET_SETTINGS: async (payload) => {
      if (!isRecord(payload)) throw new Error('bad payload');
      return settingsMutex.run(async () => {
        const current = await ensureInitialized();
        let next = current;
        if (payload['preset'] !== undefined) {
          const preset = payload['preset'];
          if (typeof preset !== 'string' || PRESETS[preset as PresetName] === undefined) throw new Error('unknown preset');
          next = applyPreset(next, preset as PresetName);
        }
        const patchKeys = Object.keys(payload).filter((k) => k !== 'preset');
        if (patchKeys.length > 0) next = applyPatch(next, payload as SettingsPatch);
        await updateSettings(next);
        invalidateCosmeticCaches();
        clearMlInferenceCache();
        configureLogging(next.developerMode ? 'debug' : 'warn', next.developerMode);
        if (shouldResyncNetwork(current, next)) await syncNetworkBlocking(next.masterEnabled, next);
        void updateBadge(next);
        return next;
      });
    },

    GET_SITE_REPORT: async (payload, sender) => {
      const settings = await ensureInitialized();
      const requested = isRecord(payload) && typeof payload['host'] === 'string' ? payload['host'] : '';
      const host = normalizeHostname(requested.length > 0 ? requested : senderTabHost(sender));
      if (host.length === 0) throw new Error('no host available');
      const counters = await stats.getSiteCounters(host, settings.logRetentionDays);
      const risk = await classifyWithModel(
        formatHttpsUrl(host),
        { hostname: host, url: formatHttpsUrl(host) },
        { aiEnabled: settings.ai?.enabled !== false }
      );
      const paused = isSitePaused(settings, host);
      const pausedUntil = settings.perSite[host]?.pausedUntil ?? null;
      const remainingSeconds = (paused && typeof pausedUntil === 'number' && pausedUntil > Date.now())
        ? Math.max(0, Math.round((pausedUntil - Date.now()) / 1000))
        : null;
      const privacy = calculatePrivacyScore({
        settings,
        siteContext: { host, paused, trackersBlocked: counters.trackers, paramsStripped: counters.params }
      });
      return {
        host, paused, pausedUntil, remainingSeconds,
        adsBlocked: counters.ads, trackersBlocked: counters.trackers,
        paramsStripped: counters.params, cosmeticHidden: counters.cosmetic, threats: counters.threats,
        risk, privacy
      };
    },

    SET_SITE_PAUSED: async (payload) => {
      if (!isRecord(payload) || typeof payload['host'] !== 'string' || typeof payload['paused'] !== 'boolean') {
        throw new Error('bad payload');
      }
      const paused = payload['paused'];
      const allow = payload['allow'] === true;
      const durationMinutes = typeof payload['durationMinutes'] === 'number' ? payload['durationMinutes'] : undefined;
      const host = validateHostnameInput(payload['host']);
      if (!host.ok) throw new Error(host.error);
      return settingsMutex.run(async () => {
        const current = await ensureInitialized();
        let next = setSitePaused(current, host.value, paused, durationMinutes);
        if (allow && paused) {
          const existing = next.perSite[host.value] ?? { paused: true, allowlist: [] };
          if (!existing.allowlist.includes(host.value)) {
            next = {
              ...next,
              perSite: { ...next.perSite, [host.value]: { ...existing, allowlist: [...existing.allowlist, host.value].slice(0, 32) } }
            };
          }
        }
        if (!(await setSitePause(host.value, paused))) throw new Error('DNR session rule failed');
        await updateSettings(next);
        invalidateCosmeticCaches();
        void updateBadge(next);
        return { host: host.value, paused, pausedUntil: next.perSite[host.value]?.pausedUntil ?? null };
      });
    },

    GET_FP_SHIELDS: async (payload) => {
      const settings = await ensureInitialized();
      const host = isRecord(payload) && typeof payload['host'] === 'string' ? normalizeHostname(payload['host']) : '';
      if (!settings.modules.fingerprintShields || !settings.masterEnabled || (host.length > 0 && isSitePaused(settings, host))) {
        return { shields: {} };
      }
      return { shields: settings.fpShields };
    },

    GET_COOKIE_REPORT: async () => {
      const all = await chrome.cookies?.getAll?.({}) ?? [];
      return {
        total: all.length,
        entries: all.slice(0, 300).map((cookie) => ({
          name: cookie.name.slice(0, 64),
          domain: cookie.domain.slice(0, 253),
          category: classifyCookieCategory(cookie.domain, cookie.name)
        }))
      };
    },

    REMOVE_COOKIES: async (payload) => {
      if (!isRecord(payload) || !Array.isArray(payload['entries'])) throw new Error('bad payload');
      let removed = 0;
      for (const entry of (payload['entries'] as unknown[]).slice(0, 300)) {
        if (isRecord(entry) && await removeSingleTrackingCookie(entry)) removed += 1;
      }
      await stats.recordEvents([{ category: 'cookies', count: removed }]).catch(() => undefined);
      return { removed };
    }
  };
}
