/*
 * AUVYQ cosmetic, scriptlet dispatch, custom rule, and element picker RPC handlers.
 */
import type { RpcHandler } from '../../types/messages.js';
import type { Settings } from '../../types/schemas.js';
import { STORAGE_KEYS } from '../../core/storage/schema.js';
import { isSitePaused } from '../../core/storage/settings.js';
import { validateHostnameInput, isRecord } from '../../core/validation/schemas.js';
import { normalizeHostname, getDomainCandidates } from '../../core/domain/normalize.js';
import type { createStatsService } from '../../core/stats/snapshot.js';
import { ensureInitialized, AsyncMutex } from '../lifecycle/lifecycle.js';
import { deployMainWorldForFrame } from '../scripting/main-world-bridge.js';
import {
  cosmeticCache,
  createCosmeticKey,
  invalidateCosmeticCaches
} from '../../core/cosmetic-engine/cache.js';

interface StaticGenericCosmetic {
  ads?: string[];
  annoyances?: string[];
}

let cachedStaticGeneric: StaticGenericCosmetic | null = null;
let cachedStaticSpecific: Record<string, unknown> | null = null;
let cachedStaticExceptions: Record<string, unknown> | null = null;
let cachedGenerichideHosts: Set<string> | null = null;
let staticCosmeticLoadPromise: Promise<void> | null = null;

async function ensureStaticCosmeticLoaded(): Promise<{
  generic: StaticGenericCosmetic;
  specific: Record<string, unknown>;
  exceptions: Record<string, unknown>;
  generichideHosts: Set<string>;
}> {
  if (
    cachedStaticGeneric !== null &&
    cachedStaticSpecific !== null &&
    cachedStaticExceptions !== null &&
    cachedGenerichideHosts !== null
  ) {
    return {
      generic: cachedStaticGeneric,
      specific: cachedStaticSpecific,
      exceptions: cachedStaticExceptions,
      generichideHosts: cachedGenerichideHosts
    };
  }
  if (staticCosmeticLoadPromise === null) {
    staticCosmeticLoadPromise = (async () => {
      try {
        if (typeof chrome !== 'undefined' && chrome.runtime?.getURL && typeof fetch === 'function') {
          const [genRes, specRes, excRes, ghRes] = await Promise.all([
            fetch(chrome.runtime.getURL('data/cosmetic/generic.json')).catch(() => null),
            fetch(chrome.runtime.getURL('data/cosmetic/specific.json')).catch(() => null),
            fetch(chrome.runtime.getURL('data/cosmetic/exceptions.json')).catch(() => null),
            fetch(chrome.runtime.getURL('data/cosmetic/generichide.json')).catch(() => null)
          ]);
          cachedStaticGeneric = genRes && genRes.ok ? (await genRes.json()) as StaticGenericCosmetic : {};
          cachedStaticSpecific = specRes && specRes.ok ? (await specRes.json()) as Record<string, unknown> : {};
          cachedStaticExceptions = excRes && excRes.ok ? (await excRes.json()) as Record<string, unknown> : {};
          const ghRaw = ghRes && ghRes.ok ? (await ghRes.json()) as unknown : [];
          cachedGenerichideHosts = new Set(
            Array.isArray(ghRaw) ? ghRaw.filter((h): h is string => typeof h === 'string') : []
          );
          return;
        }
      } catch {
        // non-fatal fallback in mocked environments
      }
      cachedStaticGeneric = {};
      cachedStaticSpecific = {};
      cachedStaticExceptions = {};
      cachedGenerichideHosts = new Set();
    })().finally(() => {
      staticCosmeticLoadPromise = null;
    });
  }
  await staticCosmeticLoadPromise;
  return {
    generic: cachedStaticGeneric ?? {},
    specific: cachedStaticSpecific ?? {},
    exceptions: cachedStaticExceptions ?? {},
    generichideHosts: cachedGenerichideHosts ?? new Set()
  };
}
import {
  loadStoredCustomRules,
  saveStoredCustomRules,
  syncCustomNetworkRules,
  validateCustomRuleInput,
  generateRuleId,
  exportCustomRules,
  importCustomRules,
  type CustomRule,
  type CustomRuleType
} from '../../core/rule-manager/custom-rules.js';
import { isPrivilegedSender } from './rpc.js';
import { senderTabHost } from './handlers-privacy.js';

type StatsService = ReturnType<typeof createStatsService>;
const ANNOYANCE_CSS_RE = /cookie|newsletter|subscribe|push-notification|web-push|onesignal|smart-banner|social-share|sticky-social/i;
const customRulesMutex = new AsyncMutex();

function extractRuleSelector(ruleLine: string): string {
  const idx = ruleLine.indexOf('{');
  return idx >= 0 ? ruleLine.slice(0, idx).trim() : '';
}

function pushUniqueLine(line: string, seen: Set<string>, out: string[], exceptedSelectors?: Set<string>): void {
  if (line.length === 0 || seen.has(line)) return;
  if (exceptedSelectors && exceptedSelectors.size > 0) {
    const sel = extractRuleSelector(line);
    if (sel.length > 0 && exceptedSelectors.has(sel)) return;
  }
  seen.add(line);
  out.push(line);
}

function collectGenericCss(
  settings: Settings,
  packGeneric: unknown,
  staticGeneric: StaticGenericCosmetic,
  seen: Set<string>,
  out: string[],
  exceptedSelectors?: Set<string>
): void {
  if (typeof packGeneric === 'string' && packGeneric.length > 0) {
    let lines = packGeneric.split('\n');
    if (!settings.modules.annoyances) lines = lines.filter((l) => !ANNOYANCE_CSS_RE.test(l));
    else if (!settings.modules.ads) lines = lines.filter((l) => ANNOYANCE_CSS_RE.test(l));
    for (const line of lines) pushUniqueLine(line, seen, out, exceptedSelectors);
  }
  if (settings.modules.ads && Array.isArray(staticGeneric.ads)) {
    for (const line of staticGeneric.ads) pushUniqueLine(line, seen, out, exceptedSelectors);
  }
  if (settings.modules.annoyances && Array.isArray(staticGeneric.annoyances)) {
    for (const line of staticGeneric.annoyances) pushUniqueLine(line, seen, out, exceptedSelectors);
  }
}

function collectDomainCss(
  candidates: string[],
  dynamicDomainMap: Record<string, unknown>,
  staticDomainMap: Record<string, unknown>,
  seen: Set<string>,
  out: string[],
  exceptedSelectors?: Set<string>
): void {
  for (const candidate of candidates) {
    for (const rules of [dynamicDomainMap[candidate], staticDomainMap[candidate]]) {
      if (Array.isArray(rules)) {
        for (const r of rules) {
          if (typeof r === 'string') pushUniqueLine(r, seen, out, exceptedSelectors);
        }
      } else if (typeof rules === 'string') {
        pushUniqueLine(rules, seen, out, exceptedSelectors);
      }
    }
  }
}

/** Creates cosmetic, custom rule, and element picker RPC handlers. */
export function createFilterHandlers(stats: StatsService): Record<string, RpcHandler> {
  return {
    GET_COSMETIC: async (payload, sender) => {
      if (!isRecord(payload)) throw new Error('bad payload');
      const host = validateHostnameInput(payload['host']);
      if (!host.ok) throw new Error(host.error);
      const settings = await ensureInitialized();
      if (sender.tab?.id !== undefined && sender.frameId !== undefined) {
        const frameUrl = sender.url ?? sender.tab.url ?? '';
        if (frameUrl.length > 0) {
          void deployMainWorldForFrame({
            tabId: sender.tab.id,
            frameId: sender.frameId,
            url: frameUrl,
            settings,
            documentId: sender.documentId
          });
        }
      }
      const isPaused = isSitePaused(settings, host.value);
      if (!settings.masterEnabled || (!settings.modules.ads && !settings.modules.annoyances) || isPaused) {
        return { css: '', selectors: [], enabled: false };
      }

      const cacheKey = createCosmeticKey(host.value, settings.modules.ads, settings.modules.annoyances === true, isPaused);
      const cached = cosmeticCache.get(cacheKey);
      if (cached !== undefined) return cached;

      const result = await chrome.storage.local.get(STORAGE_KEYS.pack);
      const pack = result[STORAGE_KEYS.pack];
      const cosmetic = isRecord(pack) && isRecord(pack['cosmetic']) ? pack['cosmetic'] : undefined;
      const cssParts: string[] = [];
      const seenRules = new Set<string>();
      const candidates = getDomainCandidates(host.value);

      const {
        generic: staticGenericCosmetic,
        specific: staticSpecificCosmetic,
        exceptions: staticCosmeticExceptions,
        generichideHosts
      } = await ensureStaticCosmeticLoaded();

      const exceptedSelectors = new Set<string>();
      for (const candidate of candidates) {
        const exc = staticCosmeticExceptions[candidate];
        if (Array.isArray(exc)) {
          for (const sel of exc) {
            if (typeof sel === 'string' && sel.length > 0) exceptedSelectors.add(sel);
          }
        }
      }

      const isGenerichide = candidates.some((candidate) => generichideHosts.has(candidate));
      if (!isGenerichide) {
        collectGenericCss(settings, cosmetic?.['genericCss'], staticGenericCosmetic, seenRules, cssParts, exceptedSelectors);
      }
      collectDomainCss(
        candidates,
        cosmetic && isRecord(cosmetic['perDomain']) ? cosmetic['perDomain'] : {},
        isRecord(staticSpecificCosmetic) ? staticSpecificCosmetic : {},
        seenRules,
        cssParts,
        exceptedSelectors
      );

      for (const rule of await loadStoredCustomRules().catch(() => [])) {
        if (rule.enabled && rule.type === 'cosmetic' && rule.rawText && (!rule.domain || candidates.includes(rule.domain.toLowerCase()))) {
          pushUniqueLine(`${rule.rawText} { display: none !important; }`, seenRules, cssParts);
        }
      }

      const css = cssParts.join('\n').slice(0, 1024 * 1024);
      const selectors = css.split('\n').map((l) => { const i = l.indexOf('{'); return i >= 0 ? l.slice(0, i).trim() : ''; }).filter(Boolean).slice(0, 500);
      const response = {
        css,
        selectors,
        enabled: true,
        genericHidden: isGenerichide,
        exceptedSelectors: exceptedSelectors.size > 0 ? [...exceptedSelectors] : []
      };
      cosmeticCache.set(cacheKey, response);
      return response;
    },

    REPORT_COSMETIC: async (payload, sender) => {
      if (!isRecord(payload)) throw new Error('bad payload');
      const host = isPrivilegedSender(sender)
        ? (typeof payload['host'] === 'string' ? normalizeHostname(payload['host']) : '')
        : senderTabHost(sender);
      const count = typeof payload['count'] === 'number' && Number.isSafeInteger(payload['count']) && payload['count'] > 0
        ? Math.min(payload['count'], 200)
        : 0;
      if (count === 0) return { recorded: false };
      await stats.recordEvents([{ category: 'cosmetic', count }]).catch(() => undefined);
      if (host.length > 0) await stats.recordSiteEvents([{ host, category: 'cosmetic', count }]).catch(() => undefined);
      return { recorded: true };
    },

    GET_CUSTOM_RULES: async () => ({ rules: await loadStoredCustomRules() }),

    ADD_CUSTOM_RULE: async (payload, sender) => {
      if (!isRecord(payload) || typeof payload['rawText'] !== 'string') throw new Error('bad payload');
      const requestedType: CustomRuleType = (payload['type'] === 'network' || payload['ruleType'] === 'network') ? 'network' : 'cosmetic';
      let type: CustomRuleType = requestedType;
      let domain: string | undefined;
      if (typeof payload['domain'] === 'string' && payload['domain'].trim().length > 0) {
        const normalized = normalizeHostname(payload['domain']);
        if (!normalized) throw new Error('invalid domain');
        domain = normalized;
      }

      if (!isPrivilegedSender(sender)) {
        if (requestedType === 'network') throw new Error('unauthorized: content scripts cannot create network rules');
        type = 'cosmetic';
        const senderHost = senderTabHost(sender);
        if (!senderHost) throw new Error('unauthorized: sender host could not be verified');
        domain = senderHost;
      }

      const validation = validateCustomRuleInput(payload['rawText'], type, domain);
      if (!validation.valid) throw new Error(validation.error || 'invalid custom rule');

      return customRulesMutex.run(async () => {
        const rules = await loadStoredCustomRules();
        const newRule: CustomRule = {
          id: generateRuleId(), type, rawText: validation.normalized || payload['rawText'] as string,
          domain, enabled: true, createdAt: Date.now()
        };
        const updated = [newRule, ...rules.slice(0, 999)];
        await saveStoredCustomRules(updated);
        if (type === 'network') await syncCustomNetworkRules(updated);
        invalidateCosmeticCaches();
        return { rule: newRule };
      });
    },

    UPDATE_CUSTOM_RULE: async (payload) => {
      if (!isRecord(payload) || typeof payload['id'] !== 'string') throw new Error('bad payload');
      const ruleId = payload['id'];
      const nextRawText = typeof payload['rawText'] === 'string' && payload['rawText'].trim().length > 0 ? payload['rawText'] : undefined;
      const nextEnabled = typeof payload['enabled'] === 'boolean' ? payload['enabled'] : undefined;
      return customRulesMutex.run(async () => {
        const rules = await loadStoredCustomRules();
        const index = rules.findIndex((r) => r.id === ruleId);
        if (index === -1) throw new Error('custom rule not found');
        const existing = rules[index];
        let rawText = existing.rawText;
        if (nextRawText !== undefined) {
          const val = validateCustomRuleInput(nextRawText, existing.type, existing.domain);
          if (!val.valid) throw new Error(val.error || 'invalid custom rule');
          rawText = val.normalized || nextRawText.trim();
        }
        const updatedRule: CustomRule = { ...existing, rawText, enabled: nextEnabled ?? existing.enabled };
        const nextRules = rules.map((r, i) => (i === index ? updatedRule : r));
        await saveStoredCustomRules(nextRules);
        if (existing.type === 'network') await syncCustomNetworkRules(nextRules);
        invalidateCosmeticCaches();
        return { rule: updatedRule };
      });
    },

    DELETE_CUSTOM_RULE: async (payload) => {
      if (!isRecord(payload) || typeof payload['id'] !== 'string') throw new Error('bad payload');
      const ruleId = payload['id'];
      return customRulesMutex.run(async () => {
        const filtered = (await loadStoredCustomRules()).filter((r) => r.id !== ruleId);
        await saveStoredCustomRules(filtered);
        await syncCustomNetworkRules(filtered);
        invalidateCosmeticCaches();
        return { deleted: true };
      });
    },

    IMPORT_CUSTOM_RULES: async (payload) => {
      if (!isRecord(payload) || typeof payload['payload'] !== 'string') throw new Error('bad payload');
      const outcome = importCustomRules(payload['payload']);
      if (outcome.imported.length > 0) {
        await customRulesMutex.run(async () => {
          const existing = await loadStoredCustomRules();
          const keys = new Set(existing.map((r) => `${r.type}:${r.domain || ''}:${r.rawText}`));
          const toAdd = outcome.imported.filter((r) => !keys.has(`${r.type}:${r.domain || ''}:${r.rawText}`));
          const merged = [...toAdd, ...existing].slice(0, 1000);
          await saveStoredCustomRules(merged);
          await syncCustomNetworkRules(merged);
          invalidateCosmeticCaches();
        });
      }
      return { imported: outcome.imported.length, errors: outcome.errors };
    },

    EXPORT_CUSTOM_RULES: async (payload) => {
      const format = isRecord(payload) && payload['format'] === 'json' ? 'json' : 'text';
      const rules = await loadStoredCustomRules();
      return { payload: exportCustomRules(rules, format), count: rules.length };
    },

    START_ELEMENT_PICKER: async (payload, sender) => {
      const extOrigin = typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL('') : '';
      const senderIsExtPage = Boolean(extOrigin && sender.tab?.url?.startsWith(extOrigin));
      let tabId = isRecord(payload) && typeof payload['tabId'] === 'number'
        ? payload['tabId']
        : (senderIsExtPage ? undefined : sender.tab?.id);
      if (tabId === undefined) {
        const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }).catch(() => []);
        tabId = (tabs.find((t) => t.active) || tabs[0])?.id;
        if (tabId !== undefined && chrome.tabs?.update) await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
      }
      if (tabId === undefined) throw new Error('Open a website tab (http/https) first to launch the Visual Element Picker.');
      if (typeof chrome !== 'undefined' && chrome.scripting?.executeScript) {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content/element-picker.js'] });
      }
      return { started: true, tabId };
    }
  };
}
