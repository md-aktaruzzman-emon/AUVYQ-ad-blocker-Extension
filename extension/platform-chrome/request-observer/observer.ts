/*
 * Request observer. Registers at module top level. OBSERVATION ONLY.
 *
 * Blocked-request counting uses declarativeNetRequest.onRuleMatchedDebug when
 * declarativeNetRequestFeedback is enabled (e.g. `--dev` local unpacked builds).
 * In production Web Store builds without that permission, native Chrome DNR still
 * enforces all blocking rules with zero host inspection overhead.
 */
import mainRulesJson from '../../rules/main.json';
import easylistJson from '../../rules/easylist.json';
import easyprivacyJson from '../../rules/easyprivacy.json';
import annoyancesJson from '../../rules/annoyances.json';
import adsTrackersJson from '../../rules/ads-trackers.json';
import type { StatEvent, StatsService } from '../../core/stats/snapshot.js';
import { normalizeHostname } from '../../core/domain/normalize.js';
import { isTrackerDomain } from '../cookie-guard/guard.js';
import { classifyTrackerRequest } from '../../core/tracker-registry/classifier.js';
import { createLogger } from '../../core/logging/logger.js';
import { getTabThreat } from '../threat-manager/manager.js';

const log = createLogger('observer');

type DnrRule = chrome.declarativeNetRequest.Rule;
const STATIC_RULESETS: ReadonlyArray<{ rulesetId: string; defaultCategory?: StatEvent['category']; rules: readonly DnrRule[] }> = [
  { rulesetId: 'main', rules: mainRulesJson as DnrRule[] },
  { rulesetId: 'ads', defaultCategory: 'ads', rules: easylistJson as DnrRule[] },
  { rulesetId: 'trackers', defaultCategory: 'trackers', rules: easyprivacyJson as DnrRule[] },
  { rulesetId: 'annoyances', defaultCategory: 'ads', rules: annoyancesJson as DnrRule[] },
  { rulesetId: 'ads-trackers', rules: adsTrackersJson as DnrRule[] }
];

/** `${rulesetId}:${ruleId}` -> stats category for bundled static rules. */
const bundledCategoryByRuleKey = new Map<string, StatEvent['category']>();

for (const { rulesetId, defaultCategory, rules } of STATIC_RULESETS) {
  for (const rule of rules) {
    const key = `${rulesetId}:${rule.id}`;
    const domains = rule.condition.requestDomains ?? [];
    const isTransform = rule.action.redirect?.transform?.queryTransform !== undefined;
    if (isTransform) {
      bundledCategoryByRuleKey.set(key, 'params');
      continue;
    }
    const category: StatEvent['category'] = defaultCategory
      ?? (domains.some((d) => isTrackerDomain(d)) ? 'trackers' : 'ads');
    bundledCategoryByRuleKey.set(key, category);
  }
}

/** Dynamic pack rule categories, registered by the service worker at activation time. */
const packCategoryById = new Map<number, StatEvent['category']>();

export function registerPackRuleCategories(categories: Map<number, StatEvent['category']>): void {
  packCategoryById.clear();
  for (const [id, category] of categories) packCategoryById.set(id, category);
}

export function createRequestObserver(stats: StatsService) {
  const pending: StatEvent[] = [];
  const pendingSite: { host: string; category: StatEvent['category']; count: number }[] = [];
  let pendingCount = 0;
  const tabTrackerHosts = new Map<number, Set<string>>();
  const tabPageHosts = new Map<number, string>();
  const recentTrackerCounts = new Map<string, number>();
  let lastBadgeFlash = 0;
  let badgeFlashTimer: ReturnType<typeof setTimeout> | null = null;

  function buffer(category: StatEvent['category'], count = 1, host = ''): void {
    if (pendingCount > 5000) return; // bounded buffer under load
    pending.push({ category, count });
    pendingCount += count;
    if (host.length > 0 && pendingSite.length < 1000) {
      pendingSite.push({ host, category, count });
    }
  }

  async function flush(): Promise<void> {
    if (pending.length === 0 && pendingSite.length === 0) return;
    const events = pending.splice(0, pending.length);
    const siteEvents = pendingSite.splice(0, pendingSite.length);
    pendingCount = 0;
    await stats.recordEvents(events);
    if (siteEvents.length > 0) {
      await stats.recordSiteEvents(siteEvents).catch(() => undefined);
    }
  }

  function trackTabHost(tabId: number, host: string): void {
    if (tabId < 0) return;
    let set = tabTrackerHosts.get(tabId);
    if (set === undefined) {
      set = new Set<string>();
      if (tabTrackerHosts.size > 512) {
        const firstKey = tabTrackerHosts.keys().next().value;
        if (firstKey !== undefined) tabTrackerHosts.delete(firstKey);
      }
      tabTrackerHosts.set(tabId, set);
    }
    if (set.size < 64) set.add(host);
  }

  // Precise blocked-rule counting when declarativeNetRequestFeedback permission is available.
  if (chrome.declarativeNetRequest?.onRuleMatchedDebug !== undefined) {
    chrome.declarativeNetRequest.onRuleMatchedDebug.addListener((info) => {
      const ruleId = info.rule?.ruleId;
      const rulesetId = info.rule?.rulesetId;
      const requestUrl = info.request?.url ?? '';
      const tabId = info.request?.tabId;
      const initiator = info.request?.initiator;
      if (typeof ruleId !== 'number') return;

      const category = rulesetId === '_dynamic'
        ? packCategoryById.get(ruleId)
        : (typeof rulesetId === 'string'
            ? bundledCategoryByRuleKey.get(`${rulesetId}:${ruleId}`)
            : undefined);
      if (category === undefined) return;

      const host = safeHost(requestUrl);
      if (category === 'params') {
        buffer('params', 1, host);
        return;
      }
      buffer(category, 1, host);
      if (typeof tabId === 'number' && tabId >= 0) {
        maybeFlashBadge(tabId);
      }

      if (host.length > 0 && typeof tabId === 'number' && tabId >= 0) {
        const classification = classifyTrackerRequest(requestUrl, initiator);
        if (classification.isTracker) {
          trackTabHost(tabId, host);
          if (recentTrackerCounts.size >= 100 && !recentTrackerCounts.has(host)) {
            const first = recentTrackerCounts.keys().next().value;
            if (first !== undefined) recentTrackerCounts.delete(first);
          }
          recentTrackerCounts.set(host, (recentTrackerCounts.get(host) ?? 0) + 1);
        }
      }
    });
  }

  function maybeFlashBadge(tabId: number): void {
    // Short tab-scoped color flash only: <=400ms, throttled to once per 30s, never overwrites active threat badges.
    const now = Date.now();
    if (now - lastBadgeFlash < 30000 || badgeFlashTimer !== null) return;
    lastBadgeFlash = now;
    void getTabThreat(tabId).catch(() => null).then((threat) => {
      if (threat && (threat.risk.severity === 'high' || threat.risk.severity === 'malicious')) return;
      void chrome.action.setBadgeText({ text: '+1', tabId }).catch(() => undefined);
      void chrome.action.setBadgeBackgroundColor({ color: '#6366F1', tabId }).catch(() => undefined);
      badgeFlashTimer = setTimeout(() => {
        badgeFlashTimer = null;
        void getTabThreat(tabId).catch(() => null).then((latest) => {
          if (latest && (latest.risk.severity === 'high' || latest.risk.severity === 'malicious')) {
            void chrome.action.setBadgeText({ text: '!', tabId }).catch(() => undefined);
            void chrome.action.setBadgeBackgroundColor({ color: '#EF4444', tabId }).catch(() => undefined);
            return;
          }
          void chrome.action.setBadgeText({ text: '', tabId }).catch(() => undefined);
        });
      }, 400);
    });
  }

  function getTabTrackerHosts(tabId: number): Set<string> {
    return tabTrackerHosts.get(tabId) ?? new Set<string>();
  }

  function setTabPageHost(tabId: number, rawUrl: string): void {
    if (tabId < 0) return;
    const host = safeHost(rawUrl);
    if (host.length === 0) return;
    if (tabPageHosts.size >= 512 && !tabPageHosts.has(tabId)) {
      const oldest = tabPageHosts.keys().next().value;
      if (oldest !== undefined) tabPageHosts.delete(oldest);
    }
    tabPageHosts.set(tabId, normalizeHostname(host));
  }

  function getTabPageHost(tabId: number): string {
    return tabPageHosts.get(tabId) ?? '';
  }

  function getRecentTrackerHosts(): string[] {
    return Array.from(recentTrackerCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 25)
      .map(([host]) => host);
  }

  function noteTabRemoved(tabId: number): void {
    tabTrackerHosts.delete(tabId);
    tabPageHosts.delete(tabId);
  }

  function reset(): void {
    pending.length = 0;
    pendingSite.length = 0;
    pendingCount = 0;
    tabTrackerHosts.clear();
    tabPageHosts.clear();
    recentTrackerCounts.clear();
    if (badgeFlashTimer !== null) {
      clearTimeout(badgeFlashTimer);
      badgeFlashTimer = null;
    }
    lastBadgeFlash = 0;
  }

  log.info('observer initialized');
  return { buffer, flush, reset, getTabTrackerHosts, setTabPageHost, getTabPageHost, getRecentTrackerHosts, noteTabRemoved };
}

export type RequestObserver = ReturnType<typeof createRequestObserver>;

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

export { normalizeHostname };
