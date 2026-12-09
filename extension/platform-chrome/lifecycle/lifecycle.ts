/*
 * AUVYQ service worker lifecycle manager.
 * Handles initialization, alarms, settings cache, ruleset synchronization,
 * and crash-resilient dynamic rule pack activation.
 */
import { createLogger, configureLogging } from '../../core/logging/logger.js';
import { loadSettings, saveSettings, isSitePaused } from '../../core/storage/settings.js';
import { STORAGE_KEYS, defaultSettings } from '../../core/storage/schema.js';
import { isRecord, isFiniteNumber } from '../../core/validation/schemas.js';
import { compileRulesDetailed } from '../../core/rule-compiler/compiler.js';
import {
  allocateDynamicBudget,
  getAvailableStaticRules
} from '../../core/quota-manager/quota.js';
import { applyPackDiff, setSitePause, dnrMutex, assignPackIds } from '../dnr-adapter/adapter.js';
import { getDnrCapabilities } from '../dnr-adapter/capabilities.js';
import { planStaticRulesetSwitch } from '../dnr-adapter/static-rulesets.js';
import { classifyDnrError, recordDnrFailure, recordDnrSuccess } from '../dnr-adapter/errors.js';
import { USER_RULE_ID_MIN, USER_RULE_ID_MAX } from '../../core/rule-manager/rule-manager.js';
import { COOKIE_SWEEP_ALARM, COOKIE_SWEEP_PERIOD_MINUTES } from '../cookie-guard/guard.js';
import { defaultUpdateState, validateListPayload } from '../../core/update-channel/channel.js';
import { DEFAULT_UPDATE_CONFIG, computeBackoffMinutes, type UpdateClientConfig } from '../../core/update-channel/config.js';
import {
  loadTransactionJournal,
  saveTransactionJournal,
  clearStagedFromIdb,
  type UpdateTransactionJournal
} from '../../core/update-channel/journal.js';
import { registerPackRuleCategories } from '../request-observer/observer.js';
import { updateBadge } from '../badge/badge.js';
import { invalidateCosmeticCaches } from '../../core/cosmetic-engine/cache.js';
import { hydrateThreatFeedFromStorage } from '../../core/threat-intelligence/intel.js';
import { validateCompiledPack } from '../../core/validation/schemas.js';
import type { CompiledPack, Settings, UpdateState } from '../../types/schemas.js';

const log = createLogger('lifecycle');

export const ALARMS = {
  statsFlush: 'auvyq-stats-flush',
  retention: 'auvyq-retention',
  offscreenIdle: 'auvyq-offscreen-idle',
  updateCheck: 'auvyq-update-check'
} as const;

export class AsyncMutex {
  private queue = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const res = this.queue.then(fn, fn);
    this.queue = res.then(() => {}, () => {});
    return res;
  }
}

export const settingsMutex = new AsyncMutex();

let cachedSettings: Settings | null = null;
let lifecyclePromise: Promise<void> | null = null;
let activating = false;
let defaultPackChecked = false;

export const DEFAULT_LIST_URL = 'data/default-filters.txt';
export const DEFAULT_LIST_ID = 'default';
export const STATIC_RULESET_IDS = [
  'main', 'ads', 'ads-2', 'trackers', 'trackers-2', 'trackers-3',
  'annoyances', 'ads-trackers', 'telemetry', 'telemetry-2'
];
export const MASTER_ALLOW_RULE_ID = 30000;

export function getCachedSettings(): Settings | null {
  return cachedSettings;
}

export function setCachedSettings(settings: Settings): void {
  cachedSettings = settings;
}

export function resetLifecycleForTesting(): void {
  lifecyclePromise = null;
  cachedSettings = null;
  activating = false;
  defaultPackChecked = false;
}

/**
 * Single-flight initialization promise: ensures multiple concurrent events
 * (e.g. 5 tabs opening simultaneously on browser startup) trigger initialization
 * exactly once without duplicate runs or race conditions.
 */
async function syncFastBypassCache(settings: Settings): Promise<void> {
  try {
    const now = Date.now();
    const pausedHosts = Object.entries(settings.perSite || {})
      .filter(([, entry]) => entry?.paused === true && (typeof entry.pausedUntil !== 'number' || now < entry.pausedUntil))
      .map(([site]) => site.toLowerCase());
    await chrome.storage?.local?.set?.({
      [STORAGE_KEYS.cosmeticBypass]: {
        masterEnabled: settings.masterEnabled,
        cosmeticEnabled: settings.modules.ads || settings.modules.annoyances === true,
        pausedHosts
      }
    });
  } catch {
    // non-fatal in test mocks
  }
}

async function rehydratePackRuleCategories(): Promise<void> {
  try {
    const res = await chrome.storage.local.get(STORAGE_KEYS.packRuleCategories);
    const entries = res[STORAGE_KEYS.packRuleCategories];
    if (!Array.isArray(entries)) return;
    const map = new Map<number, 'ads' | 'trackers' | 'params'>();
    for (const pair of entries) {
      if (Array.isArray(pair) && typeof pair[0] === 'number' &&
          (pair[1] === 'ads' || pair[1] === 'trackers' || pair[1] === 'params')) {
        map.set(pair[0], pair[1]);
      }
    }
    registerPackRuleCategories(map);
  } catch {
    // non-fatal
  }
}

export async function ensureInitialized(): Promise<Settings> {
  if (lifecyclePromise === null) {
    lifecyclePromise = (async () => {
      cachedSettings = await loadSettings();
      await hydrateThreatFeedFromStorage().catch(() => false);
      configureLogging(cachedSettings.developerMode ? 'debug' : 'warn', cachedSettings.developerMode);
      await ensureAlarms();
      await chrome.declarativeNetRequest?.setExtensionActionOptions?.({ displayActionCountAsBadgeText: true }).catch?.(() => undefined);
      await syncNetworkBlocking(cachedSettings.masterEnabled, cachedSettings);

      // Re-populate session DNR rules for active paused sites (session rules are cleared on browser restart)
      if (cachedSettings.perSite) {
        const pausePromises: Promise<boolean>[] = [];
        for (const site of Object.keys(cachedSettings.perSite)) {
          if (isSitePaused(cachedSettings, site)) {
            pausePromises.push(setSitePause(site, true).catch(() => false));
          }
        }
        if (pausePromises.length > 0) {
          await Promise.all(pausePromises);
        }
      }
      await rehydratePackRuleCategories();
      await reconcileUpdateJournalOnStartup();
      void activateDefaultPackIfNeeded();
      await syncFastBypassCache(cachedSettings);
      void updateBadge(cachedSettings);
    })().catch(async (error) => {
      lifecyclePromise = null;
      log.error('initialization failed', error instanceof Error ? error.message : String(error));
    });
  }
  await lifecyclePromise;
  if (cachedSettings === null) {
    cachedSettings = await loadSettings();
  }
  return cachedSettings;
}

export async function updateSettings(next: Settings): Promise<void> {
  await saveSettings(next);
  cachedSettings = next;
  invalidateCosmeticCaches();
  await syncFastBypassCache(next);
}

/** Idempotently registers all MV3 alarms. */
export async function ensureAlarms(): Promise<void> {
  try {
    chrome.alarms.create(ALARMS.statsFlush, { periodInMinutes: 1 });
    chrome.alarms.create(ALARMS.retention, { periodInMinutes: 360 });
    chrome.alarms.create(ALARMS.offscreenIdle, { periodInMinutes: 2 });
    chrome.alarms.create(ALARMS.updateCheck, { periodInMinutes: 720 });
    chrome.alarms.create(COOKIE_SWEEP_ALARM, { periodInMinutes: COOKIE_SWEEP_PERIOD_MINUTES });
  } catch {
    // non-fatal in test contexts
  }
}

export async function handleInstalled(details: { reason: string }): Promise<void> {
  if (details.reason === 'install') {
    const raw = await chrome.storage.local.get(STORAGE_KEYS.settings);
    if (raw[STORAGE_KEYS.settings] === undefined) {
      await chrome.storage.local.set({ [STORAGE_KEYS.settings]: defaultSettings() });
    }
    const done = (await chrome.storage.local.get(STORAGE_KEYS.onboardingDone))[STORAGE_KEYS.onboardingDone];
    if (done !== true) {
      await chrome.tabs.create({ url: chrome.runtime.getURL('ui/onboarding/onboarding.html') }).catch(() => undefined);
    }
  }
  const settings = await ensureInitialized();
  void updateBadge(settings);
}

export async function handleStartup(): Promise<void> {
  const settings = await ensureInitialized();
  void updateBadge(settings);
}

/**
 * Synchronizes declarativeNetRequest static rulesets with current settings.
 * Plans atomic single-call ruleset switches within available static capacity.
 * Installs master session allow rule when protection is turned off.
 */
export async function syncNetworkBlocking(enabled: boolean, settings?: Settings): Promise<void> {
  return dnrMutex.run(async () => {
    const caps = getDnrCapabilities();
    try {
      if (enabled && chrome.declarativeNetRequest?.updateEnabledRulesets) {
        const desiredIds: string[] = ['main'];
        const adsOn = settings ? settings.modules.ads : true;
        const trackersOn = settings ? settings.modules.trackers : true;
        const annoyancesOn = settings ? (settings.modules.annoyances === true) : false;

        if (adsOn) desiredIds.push('ads', 'ads-2');
        if (trackersOn) desiredIds.push('trackers', 'trackers-2', 'trackers-3');
        if (annoyancesOn) desiredIds.push('annoyances');
        if (adsOn || trackersOn) desiredIds.push('ads-trackers', 'telemetry', 'telemetry-2');

        const currentlyEnabledIds = chrome.declarativeNetRequest.getEnabledRulesets
          ? await chrome.declarativeNetRequest.getEnabledRulesets().catch(() => [])
          : [];
        const availableStaticRules = caps.supportsStaticRuleCountQuery
          ? await getAvailableStaticRules()
          : null;

        const plan = planStaticRulesetSwitch({
          desiredEnabledIds: desiredIds,
          currentlyEnabledIds,
          availableStaticRules,
          maxEnabledRulesets: caps.maxEnabledStaticRulesets
        });

        if (plan.enableRulesetIds.length > 0 || plan.disableRulesetIds.length > 0) {
          await chrome.declarativeNetRequest.updateEnabledRulesets({
            ...(plan.enableRulesetIds.length > 0 ? { enableRulesetIds: plan.enableRulesetIds } : {}),
            ...(plan.disableRulesetIds.length > 0 ? { disableRulesetIds: plan.disableRulesetIds } : {})
          });
        }

        if (plan.degraded) {
          recordDnrSuccess({
            degraded: true,
            droppedOptionalRulesets: plan.omittedRulesets,
            reason: 'static_ruleset_capacity_constrained'
          });
          log.warn('static rulesets degraded due to capacity', plan.omittedRulesets.join(','));
        }
      } else if (!enabled && chrome.declarativeNetRequest?.updateEnabledRulesets) {
        const currentlyEnabledIds = chrome.declarativeNetRequest.getEnabledRulesets
          ? await chrome.declarativeNetRequest.getEnabledRulesets().catch(() => [...STATIC_RULESET_IDS])
          : [...STATIC_RULESET_IDS];
        const disableIds = currentlyEnabledIds.length > 0 ? currentlyEnabledIds : [...STATIC_RULESET_IDS];
        await chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds: disableIds });
      }
    } catch (error) {
      const classified = classifyDnrError(error);
      recordDnrFailure(classified.category, classified.redactedMessage, 'idle');
      log.warn('ruleset switch failed', classified.redactedMessage);
    }

    try {
      if (!chrome.declarativeNetRequest?.updateSessionRules) return;
      if (enabled) {
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [MASTER_ALLOW_RULE_ID] });
      } else {
        await chrome.declarativeNetRequest.updateSessionRules({
          removeRuleIds: [MASTER_ALLOW_RULE_ID],
          addRules: [{
            id: MASTER_ALLOW_RULE_ID,
            priority: 30000,
            action: { type: 'allow' },
            condition: { urlFilter: '|http' }
          }]
        });
      }
    } catch (error) {
      const classified = classifyDnrError(error);
      recordDnrFailure(classified.category, classified.redactedMessage, 'idle');
      log.warn('master allow rule failed', classified.redactedMessage);
    }
  });
}

function extractPackDnrEntries(pack: CompiledPack): { key: string; rule: chrome.declarativeNetRequest.Rule }[] {
  const entries: { key: string; rule: chrome.declarativeNetRequest.Rule }[] = [];
  for (const [cat, arr] of Object.entries(pack.dnrRules)) {
    if (!Array.isArray(arr)) continue;
    for (let i = 0; i < arr.length; i++) {
      const rule = arr[i] as chrome.declarativeNetRequest.Rule | undefined;
      if (!rule || typeof rule !== 'object') continue;
      entries.push({ key: `lkg:${cat}:${i}:${JSON.stringify(rule.condition)}`, rule });
    }
  }
  return entries;
}

/**
 * Restores the last-known-good compiled pack from chrome.storage.local when an update or write fails.
 */
export async function rollbackToLastGoodPack(): Promise<{ restored: boolean; error?: string }> {
  try {
    const stored = await chrome.storage.local.get([STORAGE_KEYS.lastGoodPack, STORAGE_KEYS.pack]);
    const candidate = stored[STORAGE_KEYS.lastGoodPack] ?? stored[STORAGE_KEYS.pack];
    const valid = validateCompiledPack(candidate);
    if (!valid.ok) {
      return { restored: false, error: 'no valid last-known-good pack available' };
    }
    const entries = extractPackDnrEntries(valid.value);
    const report = await applyPackDiff(entries);
    if (report.rolledBack && report.error) {
      return { restored: false, error: report.error };
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.pack]: valid.value });
    invalidateCosmeticCaches();
    return { restored: true };
  } catch (error) {
    return { restored: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Compiles a raw filter list text and applies it to DNR with quota checks,
 * last-known-good snapshot preservation, and automatic rollback on error.
 */
export async function activatePackFromListText(
  listText: string,
  listId: string
): Promise<{ activated: boolean; error?: string; stats?: unknown }> {
  if (activating) return { activated: false, error: 'activation already in progress' };
  const payloadCheck = validateListPayload(listText);
  if (!payloadCheck.ok) {
    return { activated: false, error: payloadCheck.error };
  }
  activating = true;
  try {
    const parsed = await import('../../core/rule-parser/parser.js').then((m) => m.parseFilterListWithStats(listText, listId));
    const compiled = compileRulesDetailed(parsed.rules);
    const caps = getDnrCapabilities();
    const existingDynamic = typeof chrome !== 'undefined' && chrome.declarativeNetRequest?.getDynamicRules
      ? await chrome.declarativeNetRequest.getDynamicRules().catch(() => [])
      : [];
    const userRules = existingDynamic.filter((r) => r.id >= USER_RULE_ID_MIN && r.id <= USER_RULE_ID_MAX);

    const allocation = allocateDynamicBudget({
      userRules,
      packCandidates: compiled.rules.map((rule) => ({
        key: rule.key,
        score: rule.frequency * rule.confidence,
        category: rule.category,
        rule: rule.rule,
        cosmeticFallback: rule.cosmeticFallback
      })),
      capabilities: caps
    });

    const keptEntries = allocation.keptPackCandidates;
    const partitionDropped = Math.max(0, allocation.rejectedCount - allocation.demotedCss.length);

    const perDomainCss = compiled.pack.cosmetic.perDomain;
    const demoted = allocation.demotedCss;
    const additionalGeneric = demoted.join('\n');
    const mergedGenericCss = compiled.pack.cosmetic.genericCss.length > 0
      ? (additionalGeneric.length > 0 ? `${compiled.pack.cosmetic.genericCss}\n${additionalGeneric}` : compiled.pack.cosmetic.genericCss)
      : additionalGeneric;

    const pack: CompiledPack = {
      ...compiled.pack,
      cosmetic: {
        genericCss: mergedGenericCss,
        perDomain: perDomainCss
      },
      stats: {
        rulesCompiled: compiled.pack.stats.rulesCompiled + demoted.length - partitionDropped,
        dropped: compiled.pack.stats.dropped + allocation.rejectedCount,
        downgradedToCosmetic: compiled.pack.stats.downgradedToCosmetic + demoted.length
      }
    };

    if (pack.stats.rulesCompiled <= 0) {
      return { activated: false, error: 'compiled pack produced 0 active rules' };
    }

    // Preserve previous valid pack as last-known-good snapshot prior to mutating live rules.
    const existingRaw = await chrome.storage.local.get(STORAGE_KEYS.pack).catch(() => ({} as Record<string, unknown>));
    const prevPackCheck = validateCompiledPack(existingRaw[STORAGE_KEYS.pack]);
    const previousValidPack = prevPackCheck.ok ? prevPackCheck.value : null;

    const report = await applyPackDiff(keptEntries.map((kept) => ({ key: kept.key, rule: kept.rule })));
    if (report.rolledBack) {
      return { activated: false, error: report.error ?? 'DNR update failed; previous rules remain active' };
    }

    const categories = new Map<number, 'ads' | 'trackers' | 'params'>();
    const withIds = assignPackIds(keptEntries.map((k) => ({ key: k.key, rule: k.rule })));
    for (let i = 0; i < keptEntries.length; i++) {
      const kept = keptEntries[i];
      const assigned = withIds[i];
      if (!kept || !assigned) continue;
      if (assigned.action.redirect?.transform !== undefined) categories.set(assigned.id, 'params');
      else if (kept.category === 'trackers') categories.set(assigned.id, 'trackers');
      else categories.set(assigned.id, 'ads');
    }

    try {
      await chrome.storage.local.set({
        ...(previousValidPack ? { [STORAGE_KEYS.lastGoodPack]: previousValidPack } : {}),
        [STORAGE_KEYS.pack]: pack,
        [STORAGE_KEYS.packRuleCategories]: Array.from(categories.entries())
      });
    } catch (storageErr) {
      // Storage persistence failed after DNR mutation: revert DNR back to previous valid snapshot.
      if (previousValidPack) {
        await applyPackDiff(extractPackDnrEntries(previousValidPack)).catch(() => undefined);
      }
      return { activated: false, error: `pack storage failed: ${storageErr instanceof Error ? storageErr.message : String(storageErr)}` };
    }

    if (allocation.rejectedCount > 0) {
      recordDnrSuccess({
        degraded: true,
        droppedPackRules: allocation.rejectedCount,
        reason: Object.keys(allocation.rejectedReasons).join(',') || 'dynamic_quota_constrained'
      });
    }
    registerPackRuleCategories(categories);
    invalidateCosmeticCaches();
    log.info(`pack applied: +${report.added} -${report.removed}, demoted ${demoted.length}, dropped ${allocation.rejectedCount}`);
    return { activated: true, stats: pack.stats };
  } catch (error) {
    return { activated: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    activating = false;
  }
}

/**
 * Activates default filter list on fresh install or data clear.
 */
export async function activateDefaultPackIfNeeded(): Promise<void> {
  if (defaultPackChecked) return;
  defaultPackChecked = true;
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.pack);
    const pack = result[STORAGE_KEYS.pack];
    if (isRecord(pack) && isFiniteNumber(pack['version'])) {
      await rehydratePackRuleCategories();
      return;
    }
    const response = await fetch(chrome.runtime.getURL(DEFAULT_LIST_URL));
    if (!response.ok) throw new Error(`fetch failed: ${response.status}`);
    const text = await response.text();
    const outcome = await activatePackFromListText(text, DEFAULT_LIST_ID);
    if (!outcome.activated) {
      log.warn('default pack activation failed', outcome.error ?? 'unknown');
    }
  } catch (error) {
    log.warn('default pack load failed', error instanceof Error ? error.message : String(error));
  }
}

export function resetDefaultPackChecked(): void {
  defaultPackChecked = false;
}

export async function getUpdateState(): Promise<UpdateState> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.updateState);
  const raw = result[STORAGE_KEYS.updateState];
  if (isRecord(raw) && typeof raw['endpoint'] === 'string') return raw as unknown as UpdateState;
  return defaultUpdateState('');
}

export async function getUpdateConfig(): Promise<UpdateClientConfig> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.updateConfig);
    const raw = result[STORAGE_KEYS.updateConfig];
    if (isRecord(raw) && typeof raw['configState'] === 'string') {
      return { ...DEFAULT_UPDATE_CONFIG, ...(raw as Partial<UpdateClientConfig>) };
    }
  } catch {
    // non-fatal
  }
  return { ...DEFAULT_UPDATE_CONFIG };
}

export async function getUpdateJournal(): Promise<UpdateTransactionJournal> {
  return loadTransactionJournal();
}

/**
 * Safely activates a validated remote cosmetic-generic update into chrome.storage.local
 * without touching DNR rules or user custom rules, preserving existing pack DNR rules.
 */
export async function activateCosmeticUpdatePack(cosmetic: {
  version: string;
  ads: string[];
  annoyances: string[];
}): Promise<{ activated: boolean; error?: string }> {
  try {
    const raw = await chrome.storage.local.get(STORAGE_KEYS.pack).catch(() => ({} as Record<string, unknown>));
    const prevCheck = validateCompiledPack(raw[STORAGE_KEYS.pack]);
    const basePack: CompiledPack = prevCheck.ok
      ? prevCheck.value
      : {
          version: Date.now(),
          dnrRules: { hotfix: [], trackers: [], ads: [] },
          cosmetic: { genericCss: '', perDomain: {} },
          scriptletDispatch: {},
          stats: { rulesCompiled: 0, dropped: 0, downgradedToCosmetic: 0 }
        };

    const mergedLines = [...cosmetic.ads, ...cosmetic.annoyances].filter((s) => typeof s === 'string' && s.length > 0);
    const nextPack: CompiledPack = {
      ...basePack,
      version: Date.now(),
      cosmetic: {
        ...basePack.cosmetic,
        genericCss: mergedLines.join('\n')
      }
    };

    const validated = validateCompiledPack(nextPack);
    if (!validated.ok) {
      return { activated: false, error: `cosmetic pack schema invalid: ${validated.error}` };
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.pack]: validated.value });
    invalidateCosmeticCaches();
    return { activated: true };
  } catch (error) {
    return { activated: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Reconciles any interrupted update transaction after service-worker restart. */
export async function reconcileUpdateJournalOnStartup(): Promise<void> {
  try {
    const journal = await loadTransactionJournal();
    if (journal.state === 'ACTIVATING' || journal.state === 'STAGING') {
      if (journal.state === 'ACTIVATING') {
        await rollbackToLastGoodPack().catch(() => undefined);
      }
      if (journal.stagingGenerationId) {
        await clearStagedFromIdb(journal.stagingGenerationId);
      }
      await saveTransactionJournal({
        ...journal,
        state: 'IDLE',
        stagingGenerationId: null,
        failureCategory: 'RECOVERY_PENDING',
        lastError: 'Interrupted update reconciled on startup'
      });
    }
  } catch {
    // non-fatal
  }
}

/** Schedules the next update check alarm with bounded exponential backoff on failures. */
export async function scheduleNextUpdateCheck(consecutiveFailures = 0): Promise<void> {
  try {
    if (!chrome.alarms?.create) return;
    if (consecutiveFailures > 0) {
      const backoff = computeBackoffMinutes(consecutiveFailures, 720);
      const jitter = Math.floor(Math.random() * 6);
      chrome.alarms.create(ALARMS.updateCheck, { delayInMinutes: backoff + jitter, periodInMinutes: 720 });
    } else {
      chrome.alarms.create(ALARMS.updateCheck, { periodInMinutes: 720 });
    }
  } catch {
    // non-fatal
  }
}
