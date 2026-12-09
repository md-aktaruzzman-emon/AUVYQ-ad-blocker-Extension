/*
 * Centralized Chrome Declarative Net Request (DNR) runtime capability resolver.
 *
 * Prefers runtime chrome.declarativeNetRequest constants and method feature
 * detection over user-agent parsing. Falls back conservatively to Chrome 120
 * limits (5,000 dynamic rules) whenever modern constants are absent or
 * contradictory.
 */

export type DnrCapabilityMode = 'chrome-120' | 'chrome-121-plus' | 'unknown';
export type DnrCapabilitySource = 'runtime-api' | 'inferred' | 'mixed';

export interface DnrEffectiveBudgets {
  totalDynamicBudget: number;
  packDynamicBudget: number;
  userCustomDynamicReserve: number;
  unsafeDynamicBudget: number;
  sessionBudget: number;
  unsafeSessionBudget: number;
  regexBudget: number;
}

export interface DnrCapabilities {
  browserMajorVersion: number | null;
  capabilityMode: DnrCapabilityMode;
  source: DnrCapabilitySource;
  uncertaintyReasons: string[];

  maxDynamicRules: number;
  maxUnsafeDynamicRules: number;
  maxSessionRules: number;
  maxUnsafeSessionRules: number;
  maxStaticRulesets: number;
  maxEnabledStaticRulesets: number;
  guaranteedMinimumStaticRules: number;
  maxRegexRules: number;

  supportsLargeSafeDynamicQuota: boolean;
  supportsSessionRules: boolean;
  supportsStaticRuleCountQuery: boolean;
  supportsDynamicRuleInspection: boolean;
  supportsSessionRuleInspection: boolean;
  supportsRegexValidation: boolean;
  supportsTestMatchOutcome: boolean;

  effectiveBudgets: DnrEffectiveBudgets;
}

export type DnrApiLike = Partial<{
  MAX_NUMBER_OF_DYNAMIC_RULES: number;
  MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: number;
  MAX_NUMBER_OF_SESSION_RULES: number;
  MAX_NUMBER_OF_UNSAFE_SESSION_RULES: number;
  MAX_NUMBER_OF_STATIC_RULESETS: number;
  MAX_NUMBER_OF_ENABLED_STATIC_RULESETS: number;
  GUARANTEED_MINIMUM_STATIC_RULES: number;
  MAX_NUMBER_OF_REGEX_RULES: number;
  updateDynamicRules: unknown;
  updateSessionRules: unknown;
  updateEnabledRulesets: unknown;
  getAvailableStaticRuleCount: unknown;
  getDynamicRules: unknown;
  getSessionRules: unknown;
  getEnabledRulesets: unknown;
  isRegexSupported: unknown;
  testMatchOutcome: unknown;
}>;

const CHROME_120_DYNAMIC_BASELINE = 5000;
const CHROME_121_DYNAMIC_QUOTA = 30000;
const UNSAFE_RULE_BASELINE = 5000;
const SESSION_RULE_BASELINE = 5000;
const STATIC_RULESETS_BASELINE = 100;
const ENABLED_STATIC_RULESETS_BASELINE = 50;
const GUARANTEED_STATIC_BASELINE = 30000;
const REGEX_RULE_BASELINE = 1000;

let cachedCapabilities: DnrCapabilities | null = null;

/** Extracts Chrome/Chromium major version from a User-Agent string (diagnostic use only). */
export function parseChromeMajorVersion(userAgent?: string): number | null {
  const ua = typeof userAgent === 'string'
    ? userAgent
    : (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string' ? navigator.userAgent : '');
  if (!ua) return null;
  const match = ua.match(/(?:Chrome|Chromium|HeadlessChrome)\/(\d+)\./);
  if (!match || !match[1]) return null;
  const major = Number.parseInt(match[1], 10);
  return Number.isFinite(major) && major > 0 ? major : null;
}

function readPositiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : null;
}

function computeEffectiveBudgets(limits: {
  maxDynamicRules: number;
  maxUnsafeDynamicRules: number;
  maxSessionRules: number;
  maxUnsafeSessionRules: number;
  maxRegexRules: number;
}): DnrEffectiveBudgets {
  const isLargeQuota = limits.maxDynamicRules >= CHROME_121_DYNAMIC_QUOTA;
  const safetyMargin = isLargeQuota ? 500 : 200;
  const totalDynamicBudget = Math.max(0, limits.maxDynamicRules - safetyMargin);
  const userCustomDynamicReserve = isLargeQuota
    ? Math.min(1500, Math.floor(totalDynamicBudget * 0.06))
    : Math.min(500, Math.floor(totalDynamicBudget * 0.12));
  const packDynamicBudget = Math.max(0, totalDynamicBudget - userCustomDynamicReserve);

  const unsafeDynamicBudget = Math.min(
    totalDynamicBudget,
    Math.max(0, limits.maxUnsafeDynamicRules - Math.min(500, Math.floor(limits.maxUnsafeDynamicRules * 0.1)))
  );
  const sessionBudget = Math.max(0, limits.maxSessionRules - Math.min(500, Math.floor(limits.maxSessionRules * 0.1)));
  const unsafeSessionBudget = Math.min(
    sessionBudget,
    Math.max(0, limits.maxUnsafeSessionRules - Math.min(500, Math.floor(limits.maxUnsafeSessionRules * 0.1)))
  );
  const regexBudget = Math.max(0, limits.maxRegexRules - Math.min(100, Math.floor(limits.maxRegexRules * 0.1)));

  return {
    totalDynamicBudget,
    packDynamicBudget,
    userCustomDynamicReserve,
    unsafeDynamicBudget,
    sessionBudget,
    unsafeSessionBudget,
    regexBudget
  };
}

/**
 * Resolves Chrome DNR capabilities using runtime API constants and feature detection.
 * Never trusts User-Agent alone to unlock Chrome 121+ quotas.
 */
export function resolveDnrCapabilities(options?: {
  dnr?: DnrApiLike;
  userAgent?: string;
}): DnrCapabilities {
  const dnr: DnrApiLike = options?.dnr ?? (
    typeof chrome !== 'undefined' && chrome.declarativeNetRequest
      ? (chrome.declarativeNetRequest as unknown as DnrApiLike)
      : {}
  );
  const browserMajorVersion = parseChromeMajorVersion(options?.userAgent);
  const uncertaintyReasons: string[] = [];

  let runtimeConstantsFound = 0;
  let inferredConstantsCount = 0;

  const runtimeDynamicMax = readPositiveInt(dnr.MAX_NUMBER_OF_DYNAMIC_RULES);
  let maxDynamicRules = CHROME_120_DYNAMIC_BASELINE;
  let supportsLargeSafeDynamicQuota = false;

  if (runtimeDynamicMax !== null) {
    runtimeConstantsFound += 1;
    if (browserMajorVersion === 120 && runtimeDynamicMax >= CHROME_121_DYNAMIC_QUOTA) {
      // Verified on Chrome 120.0.6099.109: runtime exposes MAX_NUMBER_OF_DYNAMIC_RULES=30000
      // while actual dynamic rule installation is still capped at 5,000.
      maxDynamicRules = CHROME_120_DYNAMIC_BASELINE;
      supportsLargeSafeDynamicQuota = false;
      uncertaintyReasons.push(
        `MAX_NUMBER_OF_DYNAMIC_RULES (${runtimeDynamicMax}) contradicts Chrome 120 User-Agent; enforcing conservative ${CHROME_120_DYNAMIC_BASELINE} fallback`
      );
    } else {
      maxDynamicRules = runtimeDynamicMax;
      supportsLargeSafeDynamicQuota = runtimeDynamicMax >= CHROME_121_DYNAMIC_QUOTA;
    }
  } else {
    inferredConstantsCount += 1;
    if (browserMajorVersion !== null && browserMajorVersion >= 121) {
      uncertaintyReasons.push(
        `MAX_NUMBER_OF_DYNAMIC_RULES missing on Chrome ${browserMajorVersion}; using conservative ${CHROME_120_DYNAMIC_BASELINE} fallback`
      );
    } else if (browserMajorVersion === null) {
      uncertaintyReasons.push(
        `Browser version and MAX_NUMBER_OF_DYNAMIC_RULES unavailable; using conservative ${CHROME_120_DYNAMIC_BASELINE} fallback`
      );
    }
  }

  const runtimeUnsafeDynamicMax = readPositiveInt(dnr.MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES);
  let maxUnsafeDynamicRules = UNSAFE_RULE_BASELINE;
  if (runtimeUnsafeDynamicMax !== null) {
    runtimeConstantsFound += 1;
    maxUnsafeDynamicRules = runtimeUnsafeDynamicMax;
  } else {
    inferredConstantsCount += 1;
  }

  if (maxUnsafeDynamicRules > maxDynamicRules) {
    uncertaintyReasons.push(
      `Reported maxUnsafeDynamicRules (${maxUnsafeDynamicRules}) exceeds maxDynamicRules (${maxDynamicRules}); clamped`
    );
    maxUnsafeDynamicRules = maxDynamicRules;
  }

  const runtimeSessionMax = readPositiveInt(dnr.MAX_NUMBER_OF_SESSION_RULES);
  const maxSessionRules = runtimeSessionMax ?? SESSION_RULE_BASELINE;
  if (runtimeSessionMax !== null) runtimeConstantsFound += 1;
  else inferredConstantsCount += 1;

  const runtimeUnsafeSessionMax = readPositiveInt(dnr.MAX_NUMBER_OF_UNSAFE_SESSION_RULES);
  let maxUnsafeSessionRules = runtimeUnsafeSessionMax ?? UNSAFE_RULE_BASELINE;
  if (runtimeUnsafeSessionMax !== null) runtimeConstantsFound += 1;
  else inferredConstantsCount += 1;
  if (maxUnsafeSessionRules > maxSessionRules) {
    uncertaintyReasons.push(
      `Reported maxUnsafeSessionRules (${maxUnsafeSessionRules}) exceeds maxSessionRules (${maxSessionRules}); clamped`
    );
    maxUnsafeSessionRules = maxSessionRules;
  }

  const runtimeStaticRulesets = readPositiveInt(dnr.MAX_NUMBER_OF_STATIC_RULESETS);
  const maxStaticRulesets = runtimeStaticRulesets ?? STATIC_RULESETS_BASELINE;
  if (runtimeStaticRulesets !== null) runtimeConstantsFound += 1;
  else inferredConstantsCount += 1;

  const runtimeEnabledStaticRulesets = readPositiveInt(dnr.MAX_NUMBER_OF_ENABLED_STATIC_RULESETS);
  const maxEnabledStaticRulesets = runtimeEnabledStaticRulesets ?? ENABLED_STATIC_RULESETS_BASELINE;
  if (runtimeEnabledStaticRulesets !== null) runtimeConstantsFound += 1;
  else inferredConstantsCount += 1;

  const runtimeGuaranteedStatic = readPositiveInt(dnr.GUARANTEED_MINIMUM_STATIC_RULES);
  const guaranteedMinimumStaticRules = runtimeGuaranteedStatic ?? GUARANTEED_STATIC_BASELINE;
  if (runtimeGuaranteedStatic !== null) runtimeConstantsFound += 1;
  else inferredConstantsCount += 1;

  const runtimeRegexMax = readPositiveInt(dnr.MAX_NUMBER_OF_REGEX_RULES);
  const maxRegexRules = runtimeRegexMax ?? REGEX_RULE_BASELINE;
  if (runtimeRegexMax !== null) runtimeConstantsFound += 1;
  else inferredConstantsCount += 1;

  let capabilityMode: DnrCapabilityMode = 'unknown';
  if (supportsLargeSafeDynamicQuota) {
    capabilityMode = 'chrome-121-plus';
  } else if (browserMajorVersion === 120 || (runtimeDynamicMax !== null && runtimeDynamicMax < CHROME_121_DYNAMIC_QUOTA)) {
    capabilityMode = 'chrome-120';
  }

  let source: DnrCapabilitySource = 'inferred';
  if (runtimeConstantsFound > 0 && inferredConstantsCount === 0) {
    source = 'runtime-api';
  } else if (runtimeConstantsFound > 0) {
    source = 'mixed';
  }

  return {
    browserMajorVersion,
    capabilityMode,
    source,
    uncertaintyReasons,
    maxDynamicRules,
    maxUnsafeDynamicRules,
    maxSessionRules,
    maxUnsafeSessionRules,
    maxStaticRulesets,
    maxEnabledStaticRulesets,
    guaranteedMinimumStaticRules,
    maxRegexRules,
    supportsLargeSafeDynamicQuota,
    supportsSessionRules: typeof dnr.updateSessionRules === 'function',
    supportsStaticRuleCountQuery: typeof dnr.getAvailableStaticRuleCount === 'function',
    supportsDynamicRuleInspection: typeof dnr.getDynamicRules === 'function',
    supportsSessionRuleInspection: typeof dnr.getSessionRules === 'function',
    supportsRegexValidation: typeof dnr.isRegexSupported === 'function',
    supportsTestMatchOutcome: typeof dnr.testMatchOutcome === 'function',
    effectiveBudgets: computeEffectiveBudgets({
      maxDynamicRules,
      maxUnsafeDynamicRules,
      maxSessionRules,
      maxUnsafeSessionRules,
      maxRegexRules
    })
  };
}

/** Returns cached runtime DNR capabilities (resolves lazily on first call). */
export function getDnrCapabilities(): DnrCapabilities {
  if (cachedCapabilities === null) {
    cachedCapabilities = resolveDnrCapabilities();
  }
  return cachedCapabilities;
}

/** Resets cached capabilities for unit tests. */
export function resetDnrCapabilitiesCacheForTesting(): void {
  cachedCapabilities = null;
}
