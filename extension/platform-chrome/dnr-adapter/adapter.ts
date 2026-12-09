/*
 * DNR adapter: capability-aware, diff-based atomic dynamic & session rule application
 * with preflight validation, bounded transient retry, and failure classification.
 *
 * Priority ranges (exact):
 *   user session rules  10000-10999 (Master Allow: 30000)
 *   user custom rules    9000-9999
 *   channel hotfix       8000-8999
 *   list dynamic         1000-7999
 *   bundled static          1-999
 */
import type { CompiledRule } from '../../core/rule-compiler/compiler.js';
import { validateDnrRulesBatch, validateSessionRuleQuota } from '../../core/quota-manager/quota.js';
import { getDnrCapabilities } from './capabilities.js';
import {
  classifyDnrError,
  recordDnrFailure,
  recordDnrSuccess,
  type DnrFailureCategory
} from './errors.js';

type DnrRule = chrome.declarativeNetRequest.Rule;

export const PRIORITY_RANGES = {
  userSession: { min: 10000, max: 10999 },
  userCustom: { min: 9000, max: 9999 },
  hotfix: { min: 8000, max: 8999 },
  listDynamic: { min: 1000, max: 7999 },
  bundledStatic: { min: 1, max: 999 }
} as const;

/** Dynamic range managed by this adapter for list/hotfix packs (28,000 slots, disjoint from user custom 10000-19999). */
export const PACK_ID_MIN = 20000;
export const PACK_ID_MAX = 47999;

/** Chrome supports large atomic updateDynamicRules calls; chunk only above 5,000 mutations. */
const ATOMIC_BATCH_LIMIT = 5000;
const MAX_TRANSIENT_RETRIES = 2;
const REGEX_CACHE_MAX = 1024;

const regexSupportCache = new Map<string, boolean>();

export function resetDnrAdapterForTesting(): void {
  regexSupportCache.clear();
}

export interface ApplyReport {
  added: number;
  removed: number;
  rolledBack: boolean;
  error?: string;
  failureCategory?: DnrFailureCategory;
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Deterministic id assignment within the pack range with collision probing. */
export function assignPackIds(rules: { key: string; rule: DnrRule }[]): DnrRule[] {
  if (rules.length > PACK_ID_MAX - PACK_ID_MIN + 1) {
    throw new Error(`Too many pack rules (${rules.length}), max ${PACK_ID_MAX - PACK_ID_MIN + 1}`);
  }
  const used = new Set<number>();
  const out: DnrRule[] = [];
  for (const entry of rules) {
    let id = PACK_ID_MIN + (fnv1a(entry.key) % (PACK_ID_MAX - PACK_ID_MIN + 1));
    while (used.has(id)) {
      id += 1;
      if (id > PACK_ID_MAX) id = PACK_ID_MIN;
    }
    used.add(id);
    out.push({ ...entry.rule, id });
  }
  return out;
}

class AsyncMutex {
  private queue = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const res = this.queue.then(fn, fn);
    this.queue = res.then(() => {}, () => {});
    return res;
  }
}

export const dnrMutex = new AsyncMutex();

export function rulesEqual(a: DnrRule, b: DnrRule): boolean {
  if (a.id !== b.id || a.priority !== b.priority) return false;
  if (a.action.type !== b.action.type) return false;
  if (JSON.stringify(a.action) !== JSON.stringify(b.action)) return false;
  if (JSON.stringify(a.condition) !== JSON.stringify(b.condition)) return false;
  return true;
}

async function checkRegexRulesSupported(rules: DnrRule[]): Promise<{ ok: boolean; reason?: string }> {
  const dnr = typeof chrome !== 'undefined' ? chrome.declarativeNetRequest : undefined;
  if (!dnr || typeof dnr.isRegexSupported !== 'function') {
    return { ok: true };
  }

  for (const rule of rules) {
    const regex = rule.condition?.regexFilter;
    if (typeof regex !== 'string' || regex.length === 0) continue;
    const isCaseSensitive = rule.condition?.isUrlFilterCaseSensitive ?? true;
    const requireCapturing = Boolean(rule.action?.redirect && 'regexSubstitution' in rule.action.redirect);
    const cacheKey = `${isCaseSensitive ? '1' : '0'}:${requireCapturing ? '1' : '0'}:${regex}`;

    const cached = regexSupportCache.get(cacheKey);
    if (cached === true) continue;
    if (cached === false) {
      return { ok: false, reason: `Unsupported regexFilter on rule ${rule.id}` };
    }

    try {
      const result = await dnr.isRegexSupported({ regex, isCaseSensitive, requireCapturing });
      if (regexSupportCache.size >= REGEX_CACHE_MAX) {
        const firstKey = regexSupportCache.keys().next().value;
        if (firstKey !== undefined) regexSupportCache.delete(firstKey);
      }
      regexSupportCache.set(cacheKey, result.isSupported);
      if (!result.isSupported) {
        return {
          ok: false,
          reason: `Unsupported regexFilter on rule ${rule.id}: ${result.reason ?? 'syntaxError'}`
        };
      }
    } catch {
      // Do not fail open/closed on probe error; let updateDynamicRules validate if probe throws
    }
  }
  return { ok: true };
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function executeDynamicUpdateWithRetry(
  addRules: DnrRule[],
  removeRuleIds: number[]
): Promise<{ attempts: number; partialMutated: boolean }> {
  if (removeRuleIds.length === 0 && addRules.length === 0) {
    return { attempts: 0, partialMutated: false };
  }

  const runSingleAtomic = async () => {
    await chrome.declarativeNetRequest.updateDynamicRules({
      ...(removeRuleIds.length > 0 ? { removeRuleIds } : {}),
      ...(addRules.length > 0 ? { addRules } : {})
    });
  };

  if (removeRuleIds.length <= ATOMIC_BATCH_LIMIT && addRules.length <= ATOMIC_BATCH_LIMIT) {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_TRANSIENT_RETRIES + 1; attempt++) {
      try {
        await runSingleAtomic();
        return { attempts: attempt, partialMutated: false };
      } catch (err) {
        lastError = err;
        const classified = classifyDnrError(err);
        if (!classified.transient || attempt > MAX_TRANSIENT_RETRIES) {
          throw err;
        }
        await sleepMs(attempt * 50);
      }
    }
    throw lastError;
  }

  // Large diff (>5,000): chunked removal then chunked addition; track whether state was partially mutated.
  let mutated = false;
  for (let i = 0; i < removeRuleIds.length; i += ATOMIC_BATCH_LIMIT) {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: removeRuleIds.slice(i, i + ATOMIC_BATCH_LIMIT)
    });
    mutated = true;
  }
  try {
    for (let i = 0; i < addRules.length; i += ATOMIC_BATCH_LIMIT) {
      await chrome.declarativeNetRequest.updateDynamicRules({
        addRules: addRules.slice(i, i + ATOMIC_BATCH_LIMIT)
      });
      mutated = true;
    }
  } catch (err) {
    const wrapped = err instanceof Error ? err : new Error(String(err));
    (wrapped as Error & { partialMutated?: boolean }).partialMutated = mutated;
    throw wrapped;
  }
  return { attempts: 1, partialMutated: false };
}

/**
 * Applies a full diff of the pack serialized under dnrMutex.
 * Performs preflight shape, quota, and regex validation before calling Chrome.
 * Preserves existing rules on atomic rejection; only restores on partial chunk failure.
 */
export async function applyPackDiff(
  nextRules: { key: string; rule: DnrRule }[]
): Promise<ApplyReport> {
  return dnrMutex.run(async () => {
    if (typeof chrome === 'undefined' || !chrome.declarativeNetRequest?.getDynamicRules || !chrome.declarativeNetRequest?.updateDynamicRules) {
      recordDnrFailure('api_unavailable', 'declarativeNetRequest dynamic rules API unavailable');
      return { added: 0, removed: 0, rolledBack: true, error: 'DNR API unavailable', failureCategory: 'api_unavailable' };
    }

    let existing: DnrRule[] = [];
    try {
      existing = await chrome.declarativeNetRequest.getDynamicRules();
    } catch (error) {
      const classified = classifyDnrError(error);
      recordDnrFailure(classified.category, classified.redactedMessage);
      return { added: 0, removed: 0, rolledBack: true, error: `read failed: ${classified.redactedMessage}`, failureCategory: classified.category };
    }

    const existingPackRules = existing.filter((r) => r.id >= PACK_ID_MIN && r.id <= PACK_ID_MAX);
    const existingOutsideRules = existing.filter((r) => r.id < PACK_ID_MIN || r.id > PACK_ID_MAX);
    const outsideIds = new Set(existingOutsideRules.map((r) => r.id));

    const existingMap = new Map(existingPackRules.map((r) => [r.id, r]));
    const withIds = assignPackIds(nextRules);
    const nextMap = new Map(withIds.map((r) => [r.id, r]));

    // Preflight quota & shape validation accounting for existing non-pack dynamic rules
    const caps = getDnrCapabilities();
    let outsideUnsafe = 0;
    let outsideRegex = 0;
    for (const r of existingOutsideRules) {
      if (r.action?.type === 'redirect' || r.action?.type === 'modifyHeaders') outsideUnsafe += 1;
      if (typeof r.condition?.regexFilter === 'string' && r.condition.regexFilter.length > 0) outsideRegex += 1;
    }

    const batchCheck = validateDnrRulesBatch(withIds, {
      maxTotal: Math.max(0, caps.maxDynamicRules - existingOutsideRules.length),
      maxUnsafe: Math.max(0, caps.maxUnsafeDynamicRules - outsideUnsafe),
      maxRegex: Math.max(0, caps.maxRegexRules - outsideRegex)
    }, outsideIds);

    if (!batchCheck.valid) {
      const msg = batchCheck.errors.join('; ');
      const category: DnrFailureCategory =
        batchCheck.duplicateIds.length > 0 || batchCheck.collidingIds.length > 0
          ? 'duplicate_rule_id'
          : batchCheck.invalidRuleIds.length > 0
            ? 'invalid_rule_format'
            : msg.includes('unsafe')
              ? 'unsafe_quota_exceeded'
              : 'quota_exceeded';
      recordDnrFailure(category, msg);
      return { added: 0, removed: 0, rolledBack: true, error: msg, failureCategory: category };
    }

    const removeRuleIds: number[] = [];
    const rulesToAdd: DnrRule[] = [];

    for (const [id] of existingMap) {
      if (!nextMap.has(id)) {
        removeRuleIds.push(id);
      }
    }

    for (const nextRule of withIds) {
      const prev = existingMap.get(nextRule.id);
      if (prev !== undefined) {
        if (rulesEqual(prev, nextRule)) continue;
        removeRuleIds.push(nextRule.id);
        rulesToAdd.push(nextRule);
      } else {
        rulesToAdd.push(nextRule);
      }
    }

    // Preflight regex support check on newly added/changed rules
    const regexCheck = await checkRegexRulesSupported(rulesToAdd);
    if (!regexCheck.ok) {
      const reason = regexCheck.reason ?? 'Unsupported regex rule';
      recordDnrFailure('regex_unsupported', reason);
      return { added: 0, removed: 0, rolledBack: true, error: reason, failureCategory: 'regex_unsupported' };
    }

    try {
      const execResult = await executeDynamicUpdateWithRetry(rulesToAdd, removeRuleIds);
      recordDnrSuccess({ recovered: execResult.attempts > 1 });
      return { added: rulesToAdd.length, removed: removeRuleIds.length, rolledBack: false };
    } catch (error) {
      const classified = classifyDnrError(error);
      const partialMutated = Boolean((error as Error & { partialMutated?: boolean })?.partialMutated);

      if (!partialMutated) {
        // Atomic updateDynamicRules rejected: Chrome guarantees previous rules remain untouched.
        recordDnrFailure(classified.category, classified.redactedMessage, 'idle');
        return {
          added: 0,
          removed: 0,
          rolledBack: true,
          error: classified.redactedMessage,
          failureCategory: classified.category
        };
      }

      // Partial chunked mutation failed: restore exact previous pack set.
      try {
        const nowExisting = await chrome.declarativeNetRequest.getDynamicRules();
        const currentPackIds = nowExisting
          .filter((rule) => rule.id >= PACK_ID_MIN && rule.id <= PACK_ID_MAX)
          .map((rule) => rule.id);
        await executeDynamicUpdateWithRetry(existingPackRules, currentPackIds);
        recordDnrFailure(classified.category, classified.redactedMessage, 'recovered');
        return {
          added: 0,
          removed: 0,
          rolledBack: true,
          error: classified.redactedMessage,
          failureCategory: classified.category
        };
      } catch (rollbackError) {
        const rbClassified = classifyDnrError(rollbackError);
        recordDnrFailure(rbClassified.category, `rollback failed: ${rbClassified.redactedMessage}`, 'recovery_failed');
        return {
          added: 0,
          removed: 0,
          rolledBack: true,
          error: `rollback failed: ${rbClassified.redactedMessage}`,
          failureCategory: rbClassified.category
        };
      }
    }
  });
}

export function isAuvyqSessionRuleId(id: number): boolean {
  return (id >= PRIORITY_RANGES.userSession.min && id <= PRIORITY_RANGES.userSession.max) || id === 30000;
}

/** Per-site pause uses the lower half (10000-10498) of session ruleset IDs. */
export function sitePauseRuleId(host: string): number {
  const span = Math.floor((PRIORITY_RANGES.userSession.max - PRIORITY_RANGES.userSession.min - 8) / 2);
  const offset = (fnv1a(`pause:${host}`) * 2) % (span - (span % 2));
  return PRIORITY_RANGES.userSession.min + Math.abs(offset);
}

export async function setSitePause(host: string, paused: boolean): Promise<boolean> {
  return dnrMutex.run(async () => {
    const id = sitePauseRuleId(host);
    const id2 = id + 1;
    try {
      if (!chrome?.declarativeNetRequest?.updateSessionRules) {
        recordDnrFailure('api_unavailable', 'updateSessionRules unavailable');
        return false;
      }
      if (!paused) {
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id, id2] });
        return true;
      }
      const addRules: DnrRule[] = [
        {
          id,
          priority: PRIORITY_RANGES.userSession.min + 50,
          action: { type: 'allow' },
          condition: { initiatorDomains: [host] }
        },
        {
          id: id2,
          priority: PRIORITY_RANGES.userSession.min + 50,
          action: { type: 'allow' },
          condition: { requestDomains: [host], resourceTypes: ['main_frame', 'sub_frame'] }
        }
      ];
      if (chrome.declarativeNetRequest.getSessionRules) {
        const existingSession = await chrome.declarativeNetRequest.getSessionRules().catch(() => []);
        const remaining = existingSession.filter((r) => r.id !== id && r.id !== id2);
        const quotaCheck = validateSessionRuleQuota([...remaining, ...addRules], getDnrCapabilities());
        if (!quotaCheck.valid) {
          recordDnrFailure('quota_exceeded', quotaCheck.errors.join('; '));
          return false;
        }
      }
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [id, id2],
        addRules
      });
      return true;
    } catch (error) {
      const classified = classifyDnrError(error);
      recordDnrFailure(classified.category, classified.redactedMessage);
      return false;
    }
  });
}

/** Per-site threat block uses the upper half (10500-10998) of session ruleset IDs. */
export function siteBlockRuleId(host: string): number {
  const halfStart = PRIORITY_RANGES.userSession.min + 500;
  const span = PRIORITY_RANGES.userSession.max - halfStart - 2;
  const offset = (fnv1a(`block:${host}`) * 2) % (span - (span % 2));
  return halfStart + Math.abs(offset);
}

export async function setSiteBlock(host: string, blocked: boolean): Promise<boolean> {
  return dnrMutex.run(async () => {
    const id = siteBlockRuleId(host);
    const id2 = id + 1;
    try {
      if (!chrome?.declarativeNetRequest?.updateSessionRules) {
        recordDnrFailure('api_unavailable', 'updateSessionRules unavailable');
        return false;
      }
      if (!blocked) {
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id, id2] });
        return true;
      }
      const addRules: DnrRule[] = [
        {
          id,
          priority: PRIORITY_RANGES.userSession.max - 10,
          action: { type: 'block' },
          condition: { requestDomains: [host] }
        },
        {
          id: id2,
          priority: PRIORITY_RANGES.userSession.max - 10,
          action: { type: 'block' },
          condition: { urlFilter: `||${host}^` }
        }
      ];
      if (chrome.declarativeNetRequest.getSessionRules) {
        const existingSession = await chrome.declarativeNetRequest.getSessionRules().catch(() => []);
        const remaining = existingSession.filter((r) => r.id !== id && r.id !== id2);
        const quotaCheck = validateSessionRuleQuota([...remaining, ...addRules], getDnrCapabilities());
        if (!quotaCheck.valid) {
          recordDnrFailure('quota_exceeded', quotaCheck.errors.join('; '));
          return false;
        }
      }
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [id, id2],
        addRules
      });
      return true;
    } catch (error) {
      const classified = classifyDnrError(error);
      recordDnrFailure(classified.category, classified.redactedMessage);
      return false;
    }
  });
}

/** Converts compiled rules into quota candidates for activation. */
export function toPackEntries(rules: CompiledRule[]): { key: string; rule: DnrRule }[] {
  return rules.map((compiled) => ({ key: compiled.key, rule: compiled.rule }));
}
