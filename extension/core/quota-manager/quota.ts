/*
 * Quota management for Chrome Declarative Net Request (DNR) API.
 * Modernized for Chrome MV3 (Chrome 121+ specification).
 *
 * Quota Limits & Safety Margins:
 * - Guaranteed Static Rules per extension: 30,000 (additional draw from shared global pool)
 * - Safe Dynamic Rules: 30,000 (AUVYQ maintains a 28,000 safety budget)
 * - Unsafe Dynamic Rules (redirect / modifyHeaders / removeparam): 5,000 (AUVYQ maintains 4,500 budget)
 * - Session Rules: 5,000 (AUVYQ maintains 4,500 budget)
 * - Regex Rules: 1,000 (AUVYQ maintains 900 budget)
 * - Maximum Enabled Static Rulesets: 10 concurrently
 *
 * User custom rules are strictly protected and NEVER evicted or dropped to make room for remote rules.
 */
import type { PackCategory, CompiledRule } from '../rule-compiler/compiler.js';
import type { DnrCapabilities } from '../../platform-chrome/dnr-adapter/capabilities.js';

export const GUARANTEED_STATIC_CAPACITY = 30000;
export const SAFE_DYNAMIC_CAPACITY = 28000;
export const UNSAFE_DYNAMIC_CAPACITY = 4500;
export const SESSION_RULE_CAPACITY = 4500;
export const REGEX_RULE_CAPACITY = 900;
export const MAX_ENABLED_STATIC_RULESETS = 10;

export type RuleSafety = 'safe' | 'unsafe';

/**
 * Classifies a DNR rule as safe or unsafe.
 * Unsafe rules modify headers or redirect (e.g. $removeparam), subject to the strict 5,000 cap.
 */
export function classifyRuleSafety(rule: chrome.declarativeNetRequest.Rule): RuleSafety {
  const actionType = rule.action?.type;
  if (actionType === 'redirect' || actionType === 'modifyHeaders') {
    return 'unsafe';
  }
  return 'safe';
}

/** Determines if a rule utilizes regular expressions, subject to the 1,000 regex quota. */
export function isRegexRule(rule: chrome.declarativeNetRequest.Rule): boolean {
  return typeof rule.condition?.regexFilter === 'string' && rule.condition.regexFilter.length > 0;
}

/** score = frequency x confidence, clamped to a stable range [0, 1]. */
export function scoreRule(frequency: number, confidence: number): number {
  const f = Number.isFinite(frequency) ? Math.min(Math.max(frequency, 0), 1) : 0;
  const c = Number.isFinite(confidence) ? Math.min(Math.max(confidence, 0), 1) : 0;
  return Math.round(f * c * 1e6) / 1e6;
}

export interface QuotaCandidate {
  key: string;
  score: number;
  category: PackCategory;
  rule: CompiledRule['rule'];
  cosmeticFallback: string | null;
}

export interface QuotaResult {
  kept: QuotaCandidate[];
  demotedCss: string[];
  dropped: number;
  stats: {
    kept: number;
    demotedToCosmetic: number;
    dropped: number;
  };
}

/**
 * Deterministic: sort by score desc, then key asc; keep the top `capacity`;
 * demote demotable overflow, drop the rest. Same input always yields the same output.
 */
export function applyQuota(candidates: QuotaCandidate[], capacity: number): QuotaResult {
  const cap = Math.max(0, Math.floor(capacity));
  const sorted = candidates.slice().sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.key.localeCompare(b.key);
  });

  const kept: QuotaCandidate[] = [];
  const demotedCss: string[] = [];
  let dropped = 0;
  const demotedKeys = new Set<string>();

  for (let i = 0; i < sorted.length; i++) {
    const candidate = sorted[i];
    if (kept.length < cap) {
      kept.push(candidate);
      continue;
    }
    if (candidate.cosmeticFallback !== null && !demotedKeys.has(candidate.cosmeticFallback)) {
      demotedKeys.add(candidate.cosmeticFallback);
      demotedCss.push(candidate.cosmeticFallback);
    } else {
      dropped += 1;
    }
  }

  return {
    kept,
    demotedCss,
    dropped,
    stats: {
      kept: kept.length,
      demotedToCosmetic: demotedCss.length,
      dropped
    }
  };
}

export interface QuotaBreakdown {
  safeDynamic: { count: number; capacity: number; ok: boolean };
  unsafeDynamic: { count: number; capacity: number; ok: boolean };
  regexRules: { count: number; capacity: number; ok: boolean };
  totalDynamic: { count: number; capacity: number; ok: boolean };
}

/**
 * Validates a list of DNR rules against Chrome MV3 partitioned dynamic quotas.
 */
export function validateDynamicRuleQuota(rules: chrome.declarativeNetRequest.Rule[]): {
  valid: boolean;
  breakdown: QuotaBreakdown;
  errors: string[];
} {
  let safeCount = 0;
  let unsafeCount = 0;
  let regexCount = 0;

  for (const rule of rules) {
    if (classifyRuleSafety(rule) === 'unsafe') {
      unsafeCount++;
    } else {
      safeCount++;
    }
    if (isRegexRule(rule)) {
      regexCount++;
    }
  }

  const errors: string[] = [];
  const safeOk = safeCount <= SAFE_DYNAMIC_CAPACITY;
  const unsafeOk = unsafeCount <= UNSAFE_DYNAMIC_CAPACITY;
  const regexOk = regexCount <= REGEX_RULE_CAPACITY;
  const totalOk = rules.length <= SAFE_DYNAMIC_CAPACITY;

  if (!safeOk) errors.push(`safe dynamic rules (${safeCount}) exceed capacity (${SAFE_DYNAMIC_CAPACITY})`);
  if (!unsafeOk) errors.push(`unsafe dynamic rules (${unsafeCount}) exceed capacity (${UNSAFE_DYNAMIC_CAPACITY})`);
  if (!regexOk) errors.push(`regex rules (${regexCount}) exceed capacity (${REGEX_RULE_CAPACITY})`);
  if (!totalOk) errors.push(`total dynamic rules (${rules.length}) exceed capacity (${SAFE_DYNAMIC_CAPACITY})`);

  return {
    valid: safeOk && unsafeOk && regexOk && totalOk,
    breakdown: {
      safeDynamic: { count: safeCount, capacity: SAFE_DYNAMIC_CAPACITY, ok: safeOk },
      unsafeDynamic: { count: unsafeCount, capacity: UNSAFE_DYNAMIC_CAPACITY, ok: unsafeOk },
      regexRules: { count: regexCount, capacity: REGEX_RULE_CAPACITY, ok: regexOk },
      totalDynamic: { count: rules.length, capacity: SAFE_DYNAMIC_CAPACITY, ok: totalOk }
    },
    errors
  };
}

/**
 * Protects user-created custom rules from eviction.
 * User rules always take priority; remote list rules fill remaining capacity.
 */
export function protectUserRules(
  userRules: chrome.declarativeNetRequest.Rule[],
  remoteRules: chrome.declarativeNetRequest.Rule[],
  safeCapacity = SAFE_DYNAMIC_CAPACITY,
  unsafeCapacity = UNSAFE_DYNAMIC_CAPACITY
): {
  approvedRules: chrome.declarativeNetRequest.Rule[];
  droppedRemoteCount: number;
  userRuleCount: number;
} {
  const approved: chrome.declarativeNetRequest.Rule[] = [];
  let userSafe = 0;
  let userUnsafe = 0;

  // 1. User rules are unconditionally added first
  for (const r of userRules) {
    if (classifyRuleSafety(r) === 'unsafe') {
      userUnsafe++;
    } else {
      userSafe++;
    }
    approved.push(r);
  }

  // 2. Remote rules fill the remaining budget up to capacity
  let currentSafe = userSafe;
  let currentUnsafe = userUnsafe;
  let droppedRemote = 0;

  for (const r of remoteRules) {
    const isUnsafe = classifyRuleSafety(r) === 'unsafe';
    if (isUnsafe) {
      if (currentUnsafe < unsafeCapacity && approved.length < safeCapacity) {
        approved.push(r);
        currentUnsafe++;
      } else {
        droppedRemote++;
      }
    } else {
      if (currentSafe < safeCapacity && approved.length < safeCapacity) {
        approved.push(r);
        currentSafe++;
      } else {
        droppedRemote++;
      }
    }
  }

  return {
    approvedRules: approved,
    droppedRemoteCount: droppedRemote,
    userRuleCount: userRules.length
  };
}

/**
 * Queries the available static rule count from the browser runtime where supported.
 * Falls back safely to GUARANTEED_STATIC_CAPACITY (30,000) if unavailable.
 */
export async function getAvailableStaticRules(): Promise<number> {
  const dnr = typeof chrome !== 'undefined'
    ? (chrome.declarativeNetRequest as unknown as { getAvailableStaticRuleCount?: () => Promise<number> })
    : undefined;
  if (dnr?.getAvailableStaticRuleCount) {
    try {
      return await dnr.getAvailableStaticRuleCount();
    } catch {
      return GUARANTEED_STATIC_CAPACITY;
    }
  }
  return GUARANTEED_STATIC_CAPACITY;
}

export type QuotaPressureState =
  | 'normal'
  | 'near_capacity'
  | 'capacity_constrained'
  | 'installation_rejected'
  | 'degraded'
  | 'recovery_pending'
  | 'recovered';

/**
 * Thresholds justified by burst headroom:
 * - 85% (near_capacity): preserves 15% headroom for user custom rules & session toggles.
 * - 95% (capacity_constrained): immediate risk of hitting hard browser cap on next mutation.
 */
export const NEAR_CAPACITY_RATIO = 0.85;
export const CAPACITY_CONSTRAINED_RATIO = 0.95;

export interface DnrBatchBudget {
  maxTotal: number;
  maxUnsafe: number;
  maxRegex: number;
}

export interface BatchValidationResult {
  valid: boolean;
  totalCount: number;
  safeCount: number;
  unsafeCount: number;
  regexCount: number;
  duplicateIds: number[];
  collidingIds: number[];
  invalidRuleIds: number[];
  errors: string[];
}

const VALID_ACTION_TYPES = new Set<string>([
  'block', 'allow', 'allowAllRequests', 'upgradeScheme', 'redirect', 'modifyHeaders'
]);

/**
 * Validates a batch of DNR rules before sending to Chrome:
 * checks rule shape, duplicate IDs, collisions with external IDs, and safe/unsafe/regex budgets.
 */
export function validateDnrRulesBatch(
  rules: chrome.declarativeNetRequest.Rule[],
  budget: DnrBatchBudget,
  existingOutsideIds?: Set<number>
): BatchValidationResult {
  const seenIds = new Set<number>();
  const duplicateIds: number[] = [];
  const collidingIds: number[] = [];
  const invalidRuleIds: number[] = [];
  const errors: string[] = [];

  let safeCount = 0;
  let unsafeCount = 0;
  let regexCount = 0;

  for (const rule of rules) {
    if (
      !rule ||
      typeof rule !== 'object' ||
      typeof rule.id !== 'number' ||
      !Number.isInteger(rule.id) ||
      rule.id < 1 ||
      typeof rule.priority !== 'number' ||
      !Number.isInteger(rule.priority) ||
      rule.priority < 1 ||
      !rule.action ||
      !VALID_ACTION_TYPES.has(rule.action.type) ||
      !rule.condition ||
      typeof rule.condition !== 'object'
    ) {
      invalidRuleIds.push(typeof rule?.id === 'number' ? rule.id : -1);
      continue;
    }

    if (seenIds.has(rule.id)) {
      duplicateIds.push(rule.id);
    } else {
      seenIds.add(rule.id);
    }

    if (existingOutsideIds?.has(rule.id)) {
      collidingIds.push(rule.id);
    }

    if (classifyRuleSafety(rule) === 'unsafe') {
      unsafeCount += 1;
    } else {
      safeCount += 1;
    }

    if (isRegexRule(rule)) {
      regexCount += 1;
    }
  }

  if (invalidRuleIds.length > 0) {
    errors.push(`${invalidRuleIds.length} invalid rule shape(s)`);
  }
  if (duplicateIds.length > 0) {
    errors.push(`${duplicateIds.length} duplicate rule ID(s)`);
  }
  if (collidingIds.length > 0) {
    errors.push(`${collidingIds.length} rule ID collision(s) with existing rules`);
  }
  if (rules.length > budget.maxTotal) {
    errors.push(`total rules (${rules.length}) exceed budget (${budget.maxTotal})`);
  }
  if (unsafeCount > budget.maxUnsafe) {
    errors.push(`unsafe rules (${unsafeCount}) exceed budget (${budget.maxUnsafe})`);
  }
  if (regexCount > budget.maxRegex) {
    errors.push(`regex rules (${regexCount}) exceed budget (${budget.maxRegex})`);
  }

  return {
    valid: errors.length === 0,
    totalCount: rules.length,
    safeCount,
    unsafeCount,
    regexCount,
    duplicateIds,
    collidingIds,
    invalidRuleIds,
    errors
  };
}

/** Validates session rules against runtime session/unsafe/regex budgets. */
export function validateSessionRuleQuota(
  rules: chrome.declarativeNetRequest.Rule[],
  capabilities: DnrCapabilities
): BatchValidationResult {
  return validateDnrRulesBatch(rules, {
    maxTotal: capabilities.effectiveBudgets.sessionBudget,
    maxUnsafe: capabilities.effectiveBudgets.unsafeSessionBudget,
    maxRegex: capabilities.effectiveBudgets.regexBudget
  });
}

export interface DynamicAllocationResult {
  keptPackCandidates: QuotaCandidate[];
  demotedCss: string[];
  requestedCount: number;
  installedCount: number;
  userRulesProtected: number;
  safeCount: number;
  unsafeCount: number;
  regexCount: number;
  rejectedCount: number;
  rejectedKeys: string[];
  rejectedReasons: Record<string, number>;
  pressureState: QuotaPressureState;
}

/**
 * Capability-aware dynamic rule allocator.
 * Unconditionally protects user custom rules first, then allocates remaining
 * total, unsafe, and regex budgets to scored pack candidates without silent truncation.
 */
export function allocateDynamicBudget(options: {
  userRules: chrome.declarativeNetRequest.Rule[];
  packCandidates: QuotaCandidate[];
  capabilities: DnrCapabilities;
}): DynamicAllocationResult {
  const { userRules, packCandidates, capabilities } = options;
  const budgets = capabilities.effectiveBudgets;

  let userUnsafe = 0;
  let userRegex = 0;
  for (const r of userRules) {
    if (classifyRuleSafety(r) === 'unsafe') userUnsafe += 1;
    if (isRegexRule(r)) userRegex += 1;
  }

  const remainingTotal = Math.max(0, Math.min(
    budgets.packDynamicBudget,
    budgets.totalDynamicBudget - userRules.length
  ));
  const remainingUnsafe = Math.max(0, budgets.unsafeDynamicBudget - userUnsafe);
  const remainingRegex = Math.max(0, budgets.regexBudget - userRegex);

  const primary = applyQuota(packCandidates, remainingTotal);
  const keptPackCandidates: QuotaCandidate[] = [];
  const rejectedKeys: string[] = [];
  const rejectedReasons: Record<string, number> = {};

  const recordReject = (key: string, reason: string) => {
    rejectedKeys.push(key);
    rejectedReasons[reason] = (rejectedReasons[reason] ?? 0) + 1;
  };

  if (primary.dropped > 0 || primary.demotedCss.length > 0) {
    const keptSet = new Set(primary.kept.map((k) => k.key));
    for (const c of packCandidates) {
      if (!keptSet.has(c.key)) {
        recordReject(c.key, c.cosmeticFallback ? 'demoted_to_cosmetic' : 'dynamic_quota_exceeded');
      }
    }
  }

  let packUnsafe = 0;
  let packRegex = 0;
  let packSafe = 0;

  for (const item of primary.kept) {
    const unsafe = classifyRuleSafety(item.rule) === 'unsafe';
    const regex = isRegexRule(item.rule);
    if (regex && packRegex >= remainingRegex) {
      recordReject(item.key, 'regex_quota_exceeded');
      continue;
    }
    if (unsafe && packUnsafe >= remainingUnsafe) {
      recordReject(item.key, 'unsafe_quota_exceeded');
      continue;
    }
    if (regex) packRegex += 1;
    if (unsafe) packUnsafe += 1;
    else packSafe += 1;
    keptPackCandidates.push(item);
  }

  const totalInstalled = userRules.length + keptPackCandidates.length;
  const totalUnsafe = userUnsafe + packUnsafe;
  const totalRegex = userRegex + packRegex;
  const rejectedCount = packCandidates.length - keptPackCandidates.length;

  const pressureState = computeQuotaPressure({
    dynamicCount: totalInstalled,
    dynamicMax: capabilities.maxDynamicRules,
    unsafeCount: totalUnsafe,
    unsafeMax: capabilities.maxUnsafeDynamicRules,
    sessionCount: 0,
    sessionMax: capabilities.maxSessionRules,
    regexCount: totalRegex,
    regexMax: capabilities.maxRegexRules,
    degraded: rejectedCount > 0
  });

  return {
    keptPackCandidates,
    demotedCss: primary.demotedCss,
    requestedCount: packCandidates.length,
    installedCount: keptPackCandidates.length,
    userRulesProtected: userRules.length,
    safeCount: (userRules.length - userUnsafe) + packSafe,
    unsafeCount: totalUnsafe,
    regexCount: totalRegex,
    rejectedCount,
    rejectedKeys: rejectedKeys.slice(0, 100),
    rejectedReasons,
    pressureState
  };
}

export function computeQuotaPressure(metrics: {
  dynamicCount: number;
  dynamicMax: number;
  unsafeCount: number;
  unsafeMax: number;
  sessionCount: number;
  sessionMax: number;
  regexCount: number;
  regexMax: number;
  degraded: boolean;
}): QuotaPressureState {
  if (metrics.degraded) return 'degraded';
  const ratios = [
    metrics.dynamicMax > 0 ? metrics.dynamicCount / metrics.dynamicMax : 0,
    metrics.unsafeMax > 0 ? metrics.unsafeCount / metrics.unsafeMax : 0,
    metrics.sessionMax > 0 ? metrics.sessionCount / metrics.sessionMax : 0,
    metrics.regexMax > 0 ? metrics.regexCount / metrics.regexMax : 0
  ];
  const peak = Math.max(...ratios);
  if (peak >= CAPACITY_CONSTRAINED_RATIO) return 'capacity_constrained';
  if (peak >= NEAR_CAPACITY_RATIO) return 'near_capacity';
  return 'normal';
}
