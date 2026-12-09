/*
 * AUVYQ backup, update-channel, onboarding, reset, and diagnostics RPC handlers.
 */
import type { RpcHandler } from '../../types/messages.js';
import type { UpdateState } from '../../types/schemas.js';
import { STORAGE_KEYS, defaultSettings } from '../../core/storage/schema.js';
import { isRecord, LIMITS } from '../../core/validation/schemas.js';
import type { createStatsService } from '../../core/stats/snapshot.js';
import { applyPackDiff, isAuvyqSessionRuleId } from '../dnr-adapter/adapter.js';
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
  rollbackToLastGoodPack,
  activateDefaultPackIfNeeded,
  resetDefaultPackChecked,
  getUpdateState,
  ensureAlarms,
  settingsMutex,
  AsyncMutex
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
      void updateBadge(settings);
      return { ok: outcome.ok, stage: outcome.stage, error: outcome.error, appliedVersion: next.lastAppliedVersion };
    }),

    GET_UPDATE_STATE: async () => getUpdateState(),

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
      const enabledRulesets = await chrome.declarativeNetRequest?.getEnabledRulesets?.().catch(() => []) ?? [];
      const dynamicRules = await chrome.declarativeNetRequest?.getDynamicRules?.().catch(() => []) ?? [];
      return {
        version: chrome.runtime.getManifest().version,
        masterEnabled: settings.masterEnabled,
        preset: settings.preset,
        developerMode: settings.developerMode,
        packStats: isRecord(pack) ? pack['stats'] : null,
        hasLastGoodPack,
        enabledRulesets,
        dynamicRuleCount: Array.isArray(dynamicRules) ? dynamicRules.length : 0,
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
