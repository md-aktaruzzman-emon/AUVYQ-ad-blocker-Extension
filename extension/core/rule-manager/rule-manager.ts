/*
 * Rule Manager: Comprehensive Rule Lifecycle & Prioritization.
 *
 * Partitioned ID Allocations:
 * - Static Rulesets: 1..9999 (scoped per static JSON ruleset file)
 * - User Custom Rules: 10000..19999 (highest priority, persistent, never evicted)
 * - Dynamic Remote Rules: 20000..28999 (updated via signed update channel)
 * - Session Rules: 30000..34999 (temporary paused-site overrides, master allow rule)
 *
 * Priority Tiers:
 * - Master Allow (Protection Off): 30000
 * - Site-Paused Session Allow: 20000
 * - User Custom Allow Rules: 9500..9999
 * - User Custom Block Rules: 9000..9499
 * - Dynamic Allow Rules: 7000..7999
 * - Dynamic Block Rules: 1000..6999
 * - Static Rules: 1..2 (allow = 2, block = 1)
 */

export const USER_RULE_ID_MIN = 10000;
export const USER_RULE_ID_MAX = 19999;
export const DYNAMIC_RULE_ID_MIN = 20000;
export const DYNAMIC_RULE_ID_MAX = 47999;
export const SESSION_RULE_ID_MIN = 10000;
export const MASTER_ALLOW_RULE_ID = 30000;

export interface UserFilterRule {
  id: string; // uuid or string key
  rawText: string;
  enabled: boolean;
  createdAt: number;
}

export interface RuleManagerStorage {
  getUserRules(): Promise<UserFilterRule[]>;
  saveUserRules(rules: UserFilterRule[]): Promise<void>;
}

/** Generates a deterministic hash key for a rule condition to prevent duplicates. */
export function conditionFingerprint(condition: chrome.declarativeNetRequest.RuleCondition): string {
  const parts: string[] = [
    condition.urlFilter ?? '',
    condition.regexFilter ?? '',
    (condition.requestDomains ?? []).slice().sort().join(','),
    (condition.excludedRequestDomains ?? []).slice().sort().join(','),
    (condition.initiatorDomains ?? []).slice().sort().join(','),
    (condition.excludedInitiatorDomains ?? []).slice().sort().join(','),
    (condition.resourceTypes ?? []).slice().sort().join(','),
    condition.domainType ?? ''
  ];
  return parts.join('§');
}

/**
 * Converts a simple user domain rule (e.g. "example.com" or "||example.com^")
 * into a valid DNR Rule with priority in the User Custom Rule range.
 */
export function compileUserRule(
  rawText: string,
  numericId: number
): chrome.declarativeNetRequest.Rule | null {
  const trimmed = rawText.trim();
  if (trimmed.length === 0 || trimmed.startsWith('!') || trimmed.startsWith('#')) return null;

  let isAllow = false;
  let pattern = trimmed;
  if (pattern.startsWith('@@')) {
    isAllow = true;
    pattern = pattern.slice(2);
  }

  let isImportant = false;
  const dollarIdx = pattern.lastIndexOf('$');
  if (dollarIdx > 0) {
    const rawOpts = pattern.slice(dollarIdx + 1).split(',').map((o) => o.trim()).filter(Boolean);
    if (rawOpts.includes('important')) {
      isImportant = true;
      const remaining = rawOpts.filter((o) => o !== 'important');
      pattern = remaining.length > 0
        ? `${pattern.slice(0, dollarIdx)}$${remaining.join(',')}`
        : pattern.slice(0, dollarIdx);
    }
  }

  // If user just typed a bare domain e.g. "adserver.com"
  if (!pattern.startsWith('||') && !pattern.startsWith('/') && !pattern.startsWith('http')) {
    pattern = `||${pattern}^`;
  }

  const priority = isImportant
    ? (isAllow ? 9900 : 9700)
    : (isAllow ? 9500 : 9000);
  const action: chrome.declarativeNetRequest.RuleAction = {
    type: isAllow ? 'allow' : 'block'
  };

  const condition: chrome.declarativeNetRequest.RuleCondition = {};
  if (pattern.startsWith('/') && pattern.endsWith('/')) {
    condition.regexFilter = pattern.slice(1, -1);
  } else {
    condition.urlFilter = pattern;
  }

  return {
    id: numericId,
    priority,
    action,
    condition
  };
}
