/*
 * AUVYQ backup, update-channel, onboarding, reset, and diagnostics RPC handlers.
 */
import type { RpcHandler } from '../../types/messages.js';
import type { UpdateState } from '../../types/schemas.js';
import { STORAGE_KEYS, defaultSettings } from '../../core/storage/schema.js';
import { isRecord, LIMITS } from '../../core/validation/schemas.js';
import type { createStatsService } from '../../core/stats/snapshot.js';
import { applyPackDiff } from '../dnr-adapter/adapter.js';
import { configureLogging } from '../../core/logging/logger.js';
import { runUpdateCheck } from '../../core/update-channel/channel.js';
import { buildBackupPayload, restoreBackupPayload } from '../../core/backup/backup.js';
import { callOffscreen } from '../offscreen-client/client.js';
import { updateBadge } from '../badge/badge.js';
import { invalidateCosmeticCaches } from '../../core/cosmetic-engine/cache.js';
import { loadStoredCustomRules, syncCustomNetworkRules } from '../../core/rule-manager/custom-rules.js';
import filterMetadata from '../../data/filter-metadata.json';
import {
  ensureInitialized,
  updateSettings,
  syncNetworkBlocking,
  activatePackFromListText,
  activateDefaultPackIfNeeded,
  resetDefaultPackChecked,
  getUpdateState,
  ensureAlarms,
  settingsMutex
} from '../lifecycle/lifecycle.js';

type StatsService = ReturnType<typeof createStatsService>;

/** Creates backup, update, onboarding, data-clear, and diagnostics RPC handlers. */
export function createSystemHandlers(stats: StatsService): Record<string, RpcHandler> {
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

    CHECK_UPDATES: async () => {
      const settings = await ensureInitialized();
      const state = await getUpdateState();
      const outcome = await runUpdateCheck({
        currentVersion: chrome.runtime.getManifest().version,
        endpoint: state.endpoint,
        stage: {
          compileAndActivate: async (packText, listId) => {
            const activation = await activatePackFromListText(packText, listId);
            return { activated: activation.activated, error: activation.error };
          }
        }
      });
      const next: UpdateState = {
        ...state,
        lastCheck: Date.now(),
        status: outcome.ok ? 'up-to-date' : 'failed',
        lastError: outcome.ok ? undefined : `${outcome.stage}: ${outcome.error ?? 'unknown'}`
      };
      await chrome.storage.local.set({ [STORAGE_KEYS.updateState]: next });
      void updateBadge(settings);
      return { ok: outcome.ok, stage: outcome.stage, error: outcome.error };
    },

    GET_UPDATE_STATE: async () => getUpdateState(),

    SET_ONBOARDING_DONE: async (payload) => {
      const done = isRecord(payload) && typeof payload['done'] === 'boolean' ? payload['done'] : true;
      await chrome.storage.local.set({ [STORAGE_KEYS.onboardingDone]: done });
      return { ok: true, done };
    },

    CLEAR_AUVYQ_DATA: async () => settingsMutex.run(async () => {
      await chrome.storage.local.remove([
        STORAGE_KEYS.settings, STORAGE_KEYS.snapshots, STORAGE_KEYS.siteStats, STORAGE_KEYS.threatLog,
        STORAGE_KEYS.pack, STORAGE_KEYS.packRuleIds, STORAGE_KEYS.packRuleCategories, STORAGE_KEYS.telemetryQueue,
        STORAGE_KEYS.onboardingDone, STORAGE_KEYS.updateState, STORAGE_KEYS.tabThreats
      ]);
      await chrome.storage.session?.clear?.().catch?.(() => undefined);
      try {
        const sessionRules = await chrome.declarativeNetRequest?.getSessionRules?.() ?? [];
        if (sessionRules.length > 0 && chrome.declarativeNetRequest?.updateSessionRules) {
          await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: sessionRules.map((r) => r.id) });
        }
      } catch {
        // non-fatal
      }
      const settings = defaultSettings();
      await updateSettings(settings);
      await applyPackDiff([]);
      invalidateCosmeticCaches();
      resetDefaultPackChecked();
      await activateDefaultPackIfNeeded();
      await ensureAlarms();
      void updateBadge(settings);
      return { cleared: true };
    }),

    GET_DIAGNOSTICS: async () => {
      const settings = await ensureInitialized();
      const packResult = await chrome.storage.local.get(STORAGE_KEYS.pack);
      const pack = packResult[STORAGE_KEYS.pack];
      const alarms = await chrome.alarms?.getAll?.() ?? [];
      return {
        version: chrome.runtime.getManifest().version,
        masterEnabled: settings.masterEnabled,
        preset: settings.preset,
        developerMode: settings.developerMode,
        packStats: isRecord(pack) ? pack['stats'] : null,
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
