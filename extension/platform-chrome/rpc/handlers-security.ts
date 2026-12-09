/*
 * AUVYQ threat detection, login-form inspection, consent-gating, and local AI RPC handlers.
 */
import type { RpcHandler } from '../../types/messages.js';
import type { ThreatLogEntry } from '../../types/schemas.js';
import { STORAGE_KEYS, DEFAULT_AI_SETTINGS } from '../../core/storage/schema.js';
import { isSitePaused, setSiteAllowlisted } from '../../core/storage/settings.js';
import { validateHostnameInput, validateRiskResult, isRecord } from '../../core/validation/schemas.js';
import { normalizeHostname } from '../../core/domain/normalize.js';
import type { createStatsService } from '../../core/stats/snapshot.js';
import { calculatePrivacyScore } from '../../core/privacy-score/calculator.js';
import { classifyWithModel, getActiveRiskModel, getModelHealthStatus, classify } from '../../core/ml/classify.js';
import { LocalUrlRiskClassifier, resolveWebsiteRiskTier } from '../../core/ml/url-classifier.js';
import { sanitizeUrlForInference } from '../../core/ml/privacy-minimizer.js';
import { classifyTrackerDomain, type TrackerCategory } from '../../core/ml/tracker-analyzer.js';
import { generateSmartRecommendations } from '../../core/ml/privacy-advisor.js';
import { analyzePotentialFalsePositives } from '../../core/ml/false-positive-advisor.js';
import { loadStoredCustomRules } from '../../core/rule-manager/custom-rules.js';
import { checkBuiltInAiAvailability, generateThreatExplanation, generatePrivacyAdvice } from '../../core/ml/builtin-ai.js';
import { updateBadge } from '../badge/badge.js';
import { ensureInitialized, updateSettings, getUpdateState, settingsMutex } from '../lifecycle/lifecycle.js';
import { getTabThreat, handleThreatAction, checkLoginForms } from '../threat-manager/manager.js';
import { isPrivilegedSender } from './rpc.js';
import { senderTabHost } from './handlers-privacy.js';

type StatsService = ReturnType<typeof createStatsService>;

function formatHttpsUrl(host: string): string {
  const safeHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `https://${safeHost}/`;
}

function resolveVerifiedFrameOrigin(sender: chrome.runtime.MessageSender): string | null {
  const raw = sender.url ?? sender.tab?.url;
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') ? parsed.origin : null;
  } catch {
    return null;
  }
}

async function resolvePrivilegedTabId(payload: unknown, sender: chrome.runtime.MessageSender): Promise<number | undefined> {
  if (!isPrivilegedSender(sender)) return sender.tab?.id;
  const requested = isRecord(payload) && typeof payload['tabId'] === 'number' ? payload['tabId'] : sender.tab?.id;
  if (requested !== undefined) return requested;
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  return tabs[0]?.id;
}

/** Creates security, threat-interstitial, consent-config, and AI RPC handlers. */
export function createSecurityHandlers(
  stats: StatsService,
  getObservedTrackers?: () => string[]
): Record<string, RpcHandler> {
  return {
    GET_THREAT_LOG: async (payload) => {
      const page = isRecord(payload) && typeof payload['page'] === 'number' ? Math.max(0, Math.floor(payload['page'])) : 0;
      const result = await chrome.storage.local.get(STORAGE_KEYS.threatLog);
      const all = Array.isArray(result[STORAGE_KEYS.threatLog]) ? result[STORAGE_KEYS.threatLog] as ThreatLogEntry[] : [];
      const pageSize = 20;
      return { total: all.length, page, entries: all.slice(page * pageSize, (page + 1) * pageSize) };
    },

    CHECK_LOGIN_FORMS: async (payload, sender) => {
      if (!isRecord(payload) || typeof payload['pageOrigin'] !== 'string' || !Array.isArray(payload['forms'])) {
        throw new Error('bad payload');
      }
      if (sender?.frameId !== undefined && sender.frameId !== 0) {
        return { risk: { score: 0, severity: 'none', reasons: [], confidence: 0.5 } };
      }
      const verifiedOrigin = resolveVerifiedFrameOrigin(sender);
      if (verifiedOrigin === null) {
        throw new Error('unverified sender origin');
      }
      const settings = await ensureInitialized();
      return checkLoginForms(verifiedOrigin, payload['forms'] as unknown[], sender?.tab?.id, settings, (events) => stats.recordEvents(events), updateBadge);
    },

    THREAT_ACTION: async (payload, sender) => {
      if (!isRecord(payload)) throw new Error('bad payload');
      const tabId = await resolvePrivilegedTabId(payload, sender);
      if (tabId === undefined) throw new Error('no tab available');
      const action = payload['action'];
      if (typeof action !== 'string' || !['leave', 'block', 'continue', 'allowlist', 'report_false_positive'].includes(action)) {
        throw new Error('bad action');
      }
      const outcome = await handleThreatAction(
        tabId,
        action,
        (events) => stats.recordEvents(events),
        async (hostToAllow) => {
          await settingsMutex.run(async () => {
            const next = setSiteAllowlisted(await ensureInitialized(), hostToAllow, true);
            await updateSettings(next);
          });
        }
      );
      void updateBadge(await ensureInitialized(), undefined, tabId);
      return outcome;
    },

    REPORT_FALSE_POSITIVE: async (payload, sender) => {
      if (!isRecord(payload)) throw new Error('bad payload');
      const tabId = await resolvePrivilegedTabId(payload, sender);
      if (tabId === undefined) throw new Error('no tab available');
      const outcome = await handleThreatAction(tabId, 'report_false_positive', (events) => stats.recordEvents(events));
      void updateBadge(await ensureInitialized(), undefined, tabId);
      return outcome;
    },

    GET_CONSENT_CONFIG: async (payload, sender) => {
      const requestedHost = isPrivilegedSender(sender) && isRecord(payload) && typeof payload['host'] === 'string'
        ? payload['host']
        : '';
      const hostCheck = validateHostnameInput(requestedHost.length > 0 ? requestedHost : senderTabHost(sender));
      const resolvedHost = hostCheck.ok ? normalizeHostname(hostCheck.value) : senderTabHost(sender);
      const settings = await ensureInitialized();
      if (!settings.masterEnabled || !settings.modules.annoyances || settings.autoDeclineCookies === false) {
        return { enabled: false };
      }
      if (resolvedHost && (isSitePaused(settings, resolvedHost) || settings.perSite[resolvedHost]?.disableCookieAssistant === true)) {
        return { enabled: false };
      }
      return { enabled: true };
    },

    OPEN_THREAT_INTERSTITIAL: async (payload, sender) => {
      const tabId = sender.tab?.id;
      if (typeof tabId !== 'number' || (sender.frameId !== undefined && sender.frameId !== 0)) {
        throw new Error('unauthorized: top-frame tab context required');
      }
      if (await getTabThreat(tabId) === null) return { opened: false };
      const intent = isRecord(payload) && typeof payload['intent'] === 'string'
        ? encodeURIComponent(payload['intent'].slice(0, 32))
        : '';
      const url = chrome.runtime.getURL(`ui/threat-warning/warning.html?tabId=${tabId}${intent ? `&intent=${intent}` : ''}`);
      await chrome.tabs.update(tabId, { url });
      return { opened: true };
    },

    GET_TAB_STATE: async (payload, sender) => {
      const privileged = isPrivilegedSender(sender);
      if (!privileged && sender.frameId !== undefined && sender.frameId !== 0) {
        return { state: null };
      }
      const tabId = await resolvePrivilegedTabId(payload, sender);
      if (tabId === undefined) return { state: null };
      const state = await getTabThreat(tabId);
      if (!state || privileged) return { state };
      return { state: { host: state.host, risk: state.risk, stage: state.stage } };
    },

    GET_AI_STATUS: async () => {
      const settings = await ensureInitialized();
      const builtIn = await checkBuiltInAiAvailability();
      const model = getActiveRiskModel();
      if (model instanceof LocalUrlRiskClassifier) {
        await model.verifyModelIntegrity().catch(() => undefined);
      }
      const health = getModelHealthStatus();
      const perfMem = (globalThis.performance as (Performance & { memory?: { usedJSHeapSize?: number } }) | undefined)?.memory;
      const jsHeapUsedBytes = typeof perfMem?.usedJSHeapSize === 'number' && Number.isFinite(perfMem.usedJSHeapSize)
        ? perfMem.usedJSHeapSize
        : null;
      return {
        localMlActive: model !== null && settings.ai?.enabled !== false && health.integrityStatus !== 'corrupted',
        localMlVersion: health.version,
        modelHealth: health,
        aiSettings: settings.ai ?? DEFAULT_AI_SETTINGS,
        builtInAiStatus: builtIn,
        memoryTelemetry: {
          artifactBytes: health.artifactBytes,
          jsHeapUsedBytes,
          available: jsHeapUsedBytes !== null,
          method: jsHeapUsedBytes !== null ? 'performance.memory.usedJSHeapSize' : 'unavailable-in-runtime'
        }
      };
    },

    ANALYZE_URL_INTELLIGENCE: async (payload) => {
      if (!isRecord(payload) || typeof payload['url'] !== 'string') throw new Error('invalid url payload');
      const rawUrl = payload['url'].trim();
      if (!rawUrl) throw new Error('empty url');
      const settings = await ensureInitialized();
      const aiEnabled = settings.ai?.enabled !== false;
      const strictPrivacy = settings.ai?.privacyStrictMode !== false;
      const minimized = sanitizeUrlForInference(rawUrl, strictPrivacy);
      if (!minimized.safeUrl || !minimized.host) throw new Error('invalid url format');

      const hostname = normalizeHostname(minimized.host);
      const classifier = getActiveRiskModel() instanceof LocalUrlRiskClassifier
        ? (getActiveRiskModel() as LocalUrlRiskClassifier)
        : new LocalUrlRiskClassifier();
      await classifier.verifyModelIntegrity();
      const features = classifier.extractFeatures(rawUrl, { hostname, url: rawUrl }, strictPrivacy);
      const mlScore = classifier.scoreFeatures(features);
      const risk = aiEnabled
        ? await classifier.classify(rawUrl, { hostname, url: rawUrl })
        : classify(rawUrl, { hostname, url: rawUrl });
      const riskTier = resolveWebsiteRiskTier(risk.score, hostname.length > 0, risk.threatType === 'confirmed', classifier.getIntegrityStatus());
      const explanation = await generateThreatExplanation(hostname, risk, {
        localLlmEnabled: settings.ai?.localLlmEnabled !== false
      });
      return {
        url: minimized.safeUrl,
        redactedParamCount: minimized.redactedParamCount + minimized.redactedPathSegments,
        redactedPathSegments: minimized.redactedPathSegments,
        riskTier,
        aiEnabled,
        mlScore,
        risk,
        explanation
      };
    },

    GET_AI_EXPLANATION: async (payload) => {
      if (!isRecord(payload) || typeof payload['host'] !== 'string') throw new Error('invalid host payload');
      const host = normalizeHostname(payload['host']);
      const settings = await ensureInitialized();
      const checkedRisk = payload['risk'] !== undefined ? validateRiskResult(payload['risk']) : null;
      const risk = checkedRisk?.ok
        ? checkedRisk.value
        : await classifyWithModel(formatHttpsUrl(host), { hostname: host, url: formatHttpsUrl(host) }, {
          aiEnabled: settings.ai?.enabled !== false
        });
      return generateThreatExplanation(host, risk, {
        localLlmEnabled: settings.ai?.localLlmEnabled !== false
      });
    },

    GET_AI_PRIVACY_ADVICE: async (payload) => {
      if (!isRecord(payload) || typeof payload['host'] !== 'string') throw new Error('invalid host payload');
      const host = normalizeHostname(payload['host']);
      const settings = await ensureInitialized();
      const siteCounters = await stats.getSiteCounters(host, settings.logRetentionDays);
      const todayStats = await stats.getToday();
      const privacyScore = calculatePrivacyScore({
        settings,
        siteContext: { host, trackersBlocked: siteCounters.trackers, paramsStripped: siteCounters.params }
      });
      const consentActive = settings.modules.annoyances === true &&
        settings.autoDeclineCookies !== false &&
        settings.perSite[host]?.disableCookieAssistant !== true;
      return generatePrivacyAdvice(host, privacyScore.score, siteCounters.trackers || 0, todayStats.cookiesCleaned || 0, consentActive);
    },

    GET_AI_INTELLIGENCE_OVERVIEW: async () => {
      const settings = await ensureInitialized();
      const [snapshot, updateState, customRules, builtInAiStatus] = await Promise.all([
        stats.getToday(),
        getUpdateState(),
        loadStoredCustomRules().catch(() => []),
        checkBuiltInAiAvailability()
      ]);
      const observedHosts = getObservedTrackers ? getObservedTrackers() : [];
      const trackerInsights = observedHosts.slice(0, 12).map((domain) => classifyTrackerDomain(domain));
      const observedCategories: Partial<Record<TrackerCategory, number>> = {};
      let cloakedCount = 0;
      for (const item of trackerInsights) {
        observedCategories[item.category] = (observedCategories[item.category] ?? 0) + 1;
        if (item.evidenceType === 'heuristic_cname') cloakedCount += 1;
      }
      const recommendations = generateSmartRecommendations({
        settings, snapshot, updateState, observedCategories, cloakedCount, customRuleCount: customRules.length
      });
      const falsePositiveDiagnostics = analyzePotentialFalsePositives({ settings, customRules, observedHosts });
      return {
        modelHealth: getModelHealthStatus(),
        builtInAiStatus,
        aiSettings: settings.ai ?? DEFAULT_AI_SETTINGS,
        trackerInsights,
        recommendations,
        falsePositiveDiagnostics
      };
    }
  };
}
