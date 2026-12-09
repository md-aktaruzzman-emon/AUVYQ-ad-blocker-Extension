/*
 * AUVYQ backup, update-channel, onboarding, reset, and diagnostics RPC handlers.
 */
import type { RpcHandler } from '../../types/messages.js';
import type { UpdateState } from '../../types/schemas.js';
import { STORAGE_KEYS, defaultSettings } from '../../core/storage/schema.js';
import { isRecord, LIMITS } from '../../core/validation/schemas.js';
import type { createStatsService } from '../../core/stats/snapshot.js';
import { applyPackDiff, isAuvyqSessionRuleId } from '../dnr-adapter/adapter.js';
import { getDnrCapabilities } from '../dnr-adapter/capabilities.js';
import { getDnrOperationState } from '../dnr-adapter/errors.js';
import { countStaticRulesForRulesets } from '../dnr-adapter/static-rulesets.js';
import { classifyRuleSafety, isRegexRule, computeQuotaPressure } from '../../core/quota-manager/quota.js';
import { configureLogging } from '../../core/logging/logger.js';
import { runUpdateCheck } from '../../core/update-channel/channel.js';
import { buildBackupPayload, restoreBackupPayload } from '../../core/backup/backup.js';
import { callOffscreen } from '../offscreen-client/client.js';
import { updateBadge } from '../badge/badge.js';
import { invalidateCosmeticCaches } from '../../core/cosmetic-engine/cache.js';
import { clearMlInferenceCache } from '../../core/ml/classify.js';
import { resetThreatFeedForTesting } from '../../core/threat-intelligence/intel.js';
import { clearDatabaseStores } from '../../core/storage/idb.js';
import { registerPackRuleCategories } from '../request-observer/observer.js';
import { loadStoredCustomRules, syncCustomNetworkRules, clearAllCustomNetworkRulesStrict } from '../../core/rule-manager/custom-rules.js';
import filterMetadata from '../../data/filter-metadata.json';
import {
  ensureInitialized,
  updateSettings,
  syncNetworkBlocking,
  activatePackFromListText,
  activateCosmeticUpdatePack,
  rollbackToLastGoodPack,
  activateDefaultPackIfNeeded,
  resetDefaultPackChecked,
  getUpdateState,
  getUpdateConfig,
  getUpdateJournal,
  scheduleNextUpdateCheck,
  ensureAlarms,
  settingsMutex,
  AsyncMutex,
  ALARMS
} from '../lifecycle/lifecycle.js';

const updateMutex = new AsyncMutex();

type StatsService = ReturnType<typeof createStatsService>;

export interface SystemHandlerOptions {
  onReset?: () => void;
}

/** Creates backup, update, onboarding, data-clear, and diagnostics RPC handlers. */
export function createSystemHandlers(
  stats: StatsService,
  options?: SystemHandlerOptions
): Record<string, RpcHandler> {
  return {
    EXPORT_BACKUP: async (payload) => {
      if (!isRecord(payload) || typeof payload['password'] !== 'string') throw new Error('bad payload');
      const plaintextJson = await buildBackupPayload();
      return callOffscreen<{ bytes: number[] }>('encrypt-backup', { plaintextJson, password: payload['password'] });
    },

    IMPORT_BACKUP: async (payload) => {
      if (!isRecord(payload) || !Array.isArray(payload['data']) || typeof payload['password'] !== 'string') {
        throw new Error('bad payload');
      }
      if (payload['data'].length > LIMITS.backupBytes) throw new Error('backup too large');
      const result = await callOffscreen<{ value: unknown }>('decrypt-backup', {
        bytes: payload['data'],
        password: payload['password']
      });
      return restoreBackupPayload(result.value, async (restoredSettings) => {
        configureLogging(restoredSettings.developerMode ? 'debug' : 'warn', restoredSettings.developerMode);
        await syncNetworkBlocking(restoredSettings.masterEnabled, restoredSettings);
        void updateBadge(restoredSettings);
        invalidateCosmeticCaches();
        await syncCustomNetworkRules(await loadStoredCustomRules());
      });
    },

    CHECK_UPDATES: async () => updateMutex.run(async () => {
      const settings = await ensureInitialized();
      const state = await getUpdateState();
      if (!state.endpoint || state.endpoint.length === 0) {
        const now = Date.now();
        const next: UpdateState = { ...state, lastCheck: now, status: 'up-to-date', lastError: undefined };
        await chrome.storage.local.set({ [STORAGE_KEYS.updateState]: next });
        return {
          ok: false,
          stage: 'network',
          failureCategory: 'NOT_CONFIGURED',
          error: 'no update endpoint configured; bundled baseline active',
          appliedVersion: next.lastAppliedVersion
        };
      }
      const currentVer = state.lastAppliedVersion && state.lastAppliedVersion !== '0.0.0'
        ? state.lastAppliedVersion
        : '0.0.0';
      const outcome = await runUpdateCheck({
        currentVersion: currentVer,
        endpoint: state.endpoint,
        etag: state.etag,
        lastModified: state.lastModified,
        stage: {
          compileAndActivate: async (packText, listId) => {
            const activation = await activatePackFromListText(packText, listId);
            return { activated: activation.activated, error: activation.error };
          },
          activateCosmeticPack: activateCosmeticUpdatePack,
          rollback: rollbackToLastGoodPack
        }
      });
      const now = Date.now();
      const next: UpdateState = {
        ...state,
        lastCheck: now,
        lastAppliedVersion: outcome.ok && outcome.appliedVersion ? outcome.appliedVersion : state.lastAppliedVersion,
        status: outcome.ok ? 'up-to-date' : 'failed',
        lastError: outcome.ok ? undefined : `${outcome.stage}: ${outcome.error ?? 'unknown'}`,
        etag: outcome.etag ?? state.etag,
        lastModified: outcome.lastModified ?? state.lastModified,
        lastSuccessAt: outcome.ok ? now : state.lastSuccessAt,
        lastRollbackAt: !outcome.ok && outcome.stage === 'activate' ? now : state.lastRollbackAt,
        packagesUpdated: outcome.ok ? (outcome.packagesUpdated ?? state.packagesUpdated) : state.packagesUpdated
      };
      await chrome.storage.local.set({ [STORAGE_KEYS.updateState]: next });
      if (!outcome.ok && outcome.stage === 'network') {
        await scheduleNextUpdateCheck(1);
      } else if (outcome.ok) {
        await scheduleNextUpdateCheck(0);
      }
      void updateBadge(settings);
      return { ok: outcome.ok, stage: outcome.stage, error: outcome.error, appliedVersion: next.lastAppliedVersion };
    }),

    ROLLBACK_UPDATES: async () => updateMutex.run(async () => {
      const outcome = await rollbackToLastGoodPack();
      if (outcome.restored) {
        const state = await getUpdateState();
        await chrome.storage.local.set({
          [STORAGE_KEYS.updateState]: { ...state, lastRollbackAt: Date.now(), status: 'up-to-date', lastError: undefined }
        });
      }
      return outcome;
    }),

    GET_UPDATE_STATE: async () => {
      const [state, config, journal, packRes, alarms] = await Promise.all([
        getUpdateState(),
        getUpdateConfig(),
        getUpdateJournal(),
        chrome.storage.local.get([STORAGE_KEYS.lastGoodPack]).catch(() => ({} as Record<string, unknown>)),
        chrome.alarms?.getAll?.().catch(() => []) ?? Promise.resolve([])
      ]);
      const updateAlarm = alarms.find((a) => a.name === ALARMS.updateCheck);
      const endpointConfigured = Boolean(state.endpoint && state.endpoint.length > 0);
      const staleThresholdMs = 7 * 24 * 60 * 60 * 1000;
      const isStale = endpointConfigured && typeof state.lastSuccessAt === 'number'
        ? (Date.now() - state.lastSuccessAt) > staleThresholdMs
        : false;
      return {
        ...state,
        configState: endpointConfigured ? config.configState : 'NOT_CONFIGURED',
        autoUpdateEnabled: config.autoUpdateEnabled,
        endpointConfigured,
        activeGenerationId: journal.activeGenerationId,
        lastGoodGenerationId: journal.lastGoodGenerationId,
        journalState: journal.state,
        failureCategory: journal.failureCategory,
        nextScheduledCheckAt: updateAlarm?.scheduledTime ?? null,
        isStale,
        hasLastGoodPack: isRecord(packRes[STORAGE_KEYS.lastGoodPack]),
        dnrRuleCount: filterMetadata.statistics?.totalCompiledDnrRules ?? 0,
        cosmeticSelectorCount: filterMetadata.statistics?.cosmeticSelectors?.total ?? 0
      };
    },

    SET_ONBOARDING_DONE: async (payload) => {
      const done = isRecord(payload) && typeof payload['done'] === 'boolean' ? payload['done'] : true;
      await chrome.storage.local.set({ [STORAGE_KEYS.onboardingDone]: done });
      return { ok: true, done };
    },

    CLEAR_AUVYQ_DATA: async () => settingsMutex.run(async () => {
      if (typeof chrome !== 'undefined' && chrome.storage?.local?.remove) {
        await chrome.storage.local.remove(Object.values(STORAGE_KEYS));
      }
      if (typeof chrome !== 'undefined' && chrome.storage?.session?.clear) {
        await chrome.storage.session.clear();
      }
      await clearDatabaseStores();

      stats.reset();
      options?.onReset?.();
      registerPackRuleCategories(new Map());
      clearMlInferenceCache();
      resetThreatFeedForTesting();
      invalidateCosmeticCaches();
      resetDefaultPackChecked();

      await clearAllCustomNetworkRulesStrict();
      const packResetReport = await applyPackDiff([]);
      if (packResetReport.rolledBack || packResetReport.error) {
        throw new Error(`pack reset incomplete: ${packResetReport.error ?? 'rolled back'}`);
      }

      if (typeof chrome !== 'undefined' && chrome.declarativeNetRequest?.getSessionRules && chrome.declarativeNetRequest?.updateSessionRules) {
        const sessionRules = await chrome.declarativeNetRequest.getSessionRules();
        const auvyqSessionIds = sessionRules.map((r) => r.id).filter(isAuvyqSessionRuleId);
        if (auvyqSessionIds.length > 0) {
          await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: auvyqSessionIds });
        }
      }

      const settings = defaultSettings();
      await updateSettings(settings);
      configureLogging('warn', false);
      await syncNetworkBlocking(true, settings);
      await activateDefaultPackIfNeeded();
      await ensureAlarms();
      void updateBadge(settings);
      return { cleared: true };
    }),

    GET_DIAGNOSTICS: async () => {
      const settings = await ensureInitialized();
      const packResult = await chrome.storage.local.get([STORAGE_KEYS.pack, STORAGE_KEYS.lastGoodPack]);
      const pack = packResult[STORAGE_KEYS.pack];
      const hasLastGoodPack = isRecord(packResult[STORAGE_KEYS.lastGoodPack]);
      const updateState = await getUpdateState();
      const alarms = await chrome.alarms?.getAll?.() ?? [];
      const caps = getDnrCapabilities();
      const opState = getDnrOperationState();
      const enabledRulesets = await chrome.declarativeNetRequest?.getEnabledRulesets?.().catch(() => []) ?? [];
      const dynamicRules = await chrome.declarativeNetRequest?.getDynamicRules?.().catch(() => []) ?? [];
      const sessionRules = await chrome.declarativeNetRequest?.getSessionRules?.().catch(() => []) ?? [];
      const staticRulesAvailable = caps.supportsStaticRuleCountQuery
        ? await chrome.declarativeNetRequest?.getAvailableStaticRuleCount?.().catch(() => null) ?? null
        : null;

      let unsafeDynamicRulesInstalled = 0;
      let regexRulesInstalled = 0;
      for (const r of dynamicRules) {
        if (classifyRuleSafety(r) === 'unsafe') unsafeDynamicRulesInstalled += 1;
        if (isRegexRule(r)) regexRulesInstalled += 1;
      }

      let unsafeSessionRulesInstalled = 0;
      for (const r of sessionRules) {
        if (classifyRuleSafety(r) === 'unsafe') unsafeSessionRulesInstalled += 1;
        if (isRegexRule(r)) regexRulesInstalled += 1;
      }

      const staticRulesEnabled = countStaticRulesForRulesets(enabledRulesets);
      const quotaPressure = computeQuotaPressure({
        dynamicCount: dynamicRules.length,
        dynamicMax: caps.maxDynamicRules,
        unsafeCount: unsafeDynamicRulesInstalled,
        unsafeMax: caps.maxUnsafeDynamicRules,
        sessionCount: sessionRules.length,
        sessionMax: caps.maxSessionRules,
        regexCount: regexRulesInstalled,
        regexMax: caps.maxRegexRules,
        degraded: opState.lastInstallationStatus === 'degraded'
      });

      return {
        version: chrome.runtime.getManifest().version,
        masterEnabled: settings.masterEnabled,
        preset: settings.preset,
        developerMode: settings.developerMode,
        packStats: isRecord(pack) ? pack['stats'] : null,
        hasLastGoodPack,
        enabledRulesets,
        dynamicRuleCount: Array.isArray(dynamicRules) ? dynamicRules.length : 0,
        dnr: {
          browserMajorVersion: caps.browserMajorVersion,
          capabilityMode: caps.capabilityMode,
          capabilitySource: caps.source,
          uncertaintyReasons: caps.uncertaintyReasons,
          dynamicRulesInstalled: dynamicRules.length,
          dynamicRulesMax: caps.maxDynamicRules,
          dynamicRulesBudget: caps.effectiveBudgets.totalDynamicBudget,
          unsafeDynamicRulesInstalled,
          unsafeDynamicRulesMax: caps.maxUnsafeDynamicRules,
          sessionRulesInstalled: sessionRules.length,
          sessionRulesMax: caps.maxSessionRules,
          unsafeSessionRulesInstalled,
          unsafeSessionRulesMax: caps.maxUnsafeSessionRules,
          staticRulesEnabled,
          staticRulesAvailable,
          enabledRulesetsCount: enabledRulesets.length,
          maxEnabledStaticRulesets: caps.maxEnabledStaticRulesets,
          regexRulesInstalled,
          regexRulesMax: caps.maxRegexRules,
          quotaPressure,
          lastInstallationStatus: opState.lastInstallationStatus,
          lastFailureCategory: opState.lastFailureCategory,
          recoveryState: opState.recoveryState,
          degradedDetails: opState.degradedDetails
        },
        updateState: {
          status: updateState.status,
          lastCheck: updateState.lastCheck,
          lastAppliedVersion: updateState.lastAppliedVersion,
          lastSuccessAt: updateState.lastSuccessAt,
          lastError: updateState.lastError
        },
        filterMetadata: {
          version: filterMetadata.version,
          totalCompiledDnrRules: filterMetadata.statistics?.totalCompiledDnrRules ?? 0,
          genericUnique: filterMetadata.statistics?.cosmeticSelectors?.genericUnique ?? 0,
          cosmeticTotal: filterMetadata.statistics?.cosmeticSelectors?.total ?? 0
        },
        alarms: alarms.map((a) => ({ name: a.name, periodInMinutes: a.periodInMinutes ?? 0 })),
        snapshot: await stats.getToday()
      };
    }
  };
}
