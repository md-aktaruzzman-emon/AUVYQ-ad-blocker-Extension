import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  validateDnrRulesBatch,
  validateSessionRuleQuota,
  allocateDynamicBudget,
  computeQuotaPressure,
  type QuotaCandidate
} from '../core/quota-manager/quota.js';
import {
  resolveDnrCapabilities,
  resetDnrCapabilitiesCacheForTesting
} from '../platform-chrome/dnr-adapter/capabilities.js';
import {
  classifyDnrError,
  redactDnrErrorMessage,
  getDnrOperationState,
  resetDnrDiagnosticsForTesting
} from '../platform-chrome/dnr-adapter/errors.js';
import {
  planStaticRulesetSwitch,
  STATIC_RULESET_CATALOG
} from '../platform-chrome/dnr-adapter/static-rulesets.js';
import {
  applyPackDiff,
  setSitePause,
  setSiteBlock,
  resetDnrAdapterForTesting
} from '../platform-chrome/dnr-adapter/adapter.js';

function makeRule(id: number, type: 'block' | 'allow' | 'redirect' | 'modifyHeaders' = 'block', regexFilter?: string): chrome.declarativeNetRequest.Rule {
  const action: chrome.declarativeNetRequest.RuleAction =
    type === 'redirect'
      ? { type: 'redirect', redirect: { extensionPath: '/resources/1x1.gif' } }
      : type === 'modifyHeaders'
        ? { type: 'modifyHeaders', responseHeaders: [{ header: 'X-Test', operation: 'remove' }] }
        : { type };
  return {
    id,
    priority: 1000,
    action,
    condition: regexFilter ? { regexFilter } : { urlFilter: `||example${id}.test^` }
  };
}

describe('Phase F — Intelligent Quota Management, Static Capacity & Recovery', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetDnrCapabilitiesCacheForTesting();
    resetDnrDiagnosticsForTesting();
    resetDnrAdapterForTesting();
  });

  describe('Pre-install batch validation & duplicate detection', () => {
    it('rejects duplicate IDs, malformed rules, and external ID collisions', () => {
      const caps = resolveDnrCapabilities({ dnr: { MAX_NUMBER_OF_DYNAMIC_RULES: 30000 } });
      const rules = [
        makeRule(20001),
        makeRule(20001), // duplicate within batch
        makeRule(10005), // collides with external user rule
        { id: -1, priority: 1, action: { type: 'block' }, condition: { urlFilter: '||bad.test^' } } as unknown as chrome.declarativeNetRequest.Rule
      ];

      const res = validateDnrRulesBatch(rules, {
        maxTotal: caps.effectiveBudgets.totalDynamicBudget,
        maxUnsafe: caps.effectiveBudgets.unsafeDynamicBudget,
        maxRegex: caps.effectiveBudgets.regexBudget
      }, new Set([10005]));

      expect(res.valid).toBe(false);
      expect(res.duplicateIds).toContain(20001);
      expect(res.collidingIds).toContain(10005);
      expect(res.invalidRuleIds).toContain(-1);
    });

    it('enforces Chrome 120 5,000 total budget while allowing 30,000 on Chrome 121+', () => {
      const caps120 = resolveDnrCapabilities({ userAgent: 'Chrome/120.0.0.0', dnr: {} });
      const caps121 = resolveDnrCapabilities({
        userAgent: 'Chrome/121.0.0.0',
        dnr: { MAX_NUMBER_OF_DYNAMIC_RULES: 30000, MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: 5000 }
      });

      const candidates: QuotaCandidate[] = Array.from({ length: 6000 }, (_, i) => ({
        key: `k:${i}`,
        score: (6000 - i) / 6000,
        category: 'ads',
        rule: makeRule(20000 + i),
        cosmeticFallback: null
      }));

      const alloc120 = allocateDynamicBudget({ userRules: [], packCandidates: candidates, capabilities: caps120 });
      expect(alloc120.installedCount).toBeLessThanOrEqual(caps120.effectiveBudgets.packDynamicBudget);
      expect(alloc120.rejectedCount).toBeGreaterThan(0);
      expect(alloc120.pressureState).toBe('degraded');

      const alloc121 = allocateDynamicBudget({ userRules: [], packCandidates: candidates, capabilities: caps121 });
      expect(alloc121.installedCount).toBe(6000);
      expect(alloc121.rejectedCount).toBe(0);
      expect(alloc121.pressureState).toBe('normal');
    });

    it('never discards user custom rules under Chrome 120 quota pressure and counts unsafe rules within total', () => {
      const caps120 = resolveDnrCapabilities({ userAgent: 'Chrome/120.0.0.0', dnr: {} });
      const userRules = Array.from({ length: 100 }, (_, i) => makeRule(10000 + i));
      const packCandidates: QuotaCandidate[] = Array.from({ length: 5000 }, (_, i) => ({
        key: `pack:${i}`,
        score: 0.8,
        category: i % 2 === 0 ? 'ads' : 'trackers',
        rule: makeRule(20000 + i, i < 4600 ? 'redirect' : 'block'),
        cosmeticFallback: null
      }));

      const alloc = allocateDynamicBudget({ userRules, packCandidates, capabilities: caps120 });
      expect(alloc.userRulesProtected).toBe(100);
      expect(alloc.installedCount + alloc.userRulesProtected).toBeLessThanOrEqual(caps120.maxDynamicRules);
      expect(alloc.unsafeCount).toBeLessThanOrEqual(caps120.effectiveBudgets.unsafeDynamicBudget);
      expect(alloc.rejectedReasons['dynamic_quota_exceeded'] ?? 0).toBeGreaterThan(0);

      const caps121 = resolveDnrCapabilities({
        userAgent: 'Chrome/121.0.0.0',
        dnr: { MAX_NUMBER_OF_DYNAMIC_RULES: 30000, MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: 5000 }
      });
      const allocUnsafe = allocateDynamicBudget({ userRules, packCandidates, capabilities: caps121 });
      expect(allocUnsafe.unsafeCount).toBeLessThanOrEqual(caps121.effectiveBudgets.unsafeDynamicBudget);
      expect(allocUnsafe.rejectedReasons['unsafe_quota_exceeded'] ?? 0).toBeGreaterThan(0);
    });

    it('validates session rule limits and unsafe session rule limits', () => {
      const caps = resolveDnrCapabilities({
        dnr: { MAX_NUMBER_OF_SESSION_RULES: 5000, MAX_NUMBER_OF_UNSAFE_SESSION_RULES: 5000 }
      });
      const rules = [makeRule(10000, 'allow'), makeRule(10001, 'redirect')];
      const ok = validateSessionRuleQuota(rules, caps);
      expect(ok.valid).toBe(true);
      expect(ok.unsafeCount).toBe(1);
    });

    it('computes quota pressure states accurately at 85% and 95% thresholds', () => {
      expect(computeQuotaPressure({
        dynamicCount: 1000, dynamicMax: 30000,
        unsafeCount: 0, unsafeMax: 5000,
        sessionCount: 2, sessionMax: 5000,
        regexCount: 1, regexMax: 1000,
        degraded: false
      })).toBe('normal');

      expect(computeQuotaPressure({
        dynamicCount: 26000, dynamicMax: 30000,
        unsafeCount: 0, unsafeMax: 5000,
        sessionCount: 2, sessionMax: 5000,
        regexCount: 1, regexMax: 1000,
        degraded: false
      })).toBe('near_capacity');

      expect(computeQuotaPressure({
        dynamicCount: 29000, dynamicMax: 30000,
        unsafeCount: 0, unsafeMax: 5000,
        sessionCount: 2, sessionMax: 5000,
        regexCount: 1, regexMax: 1000,
        degraded: false
      })).toBe('capacity_constrained');

      expect(computeQuotaPressure({
        dynamicCount: 4000, dynamicMax: 5000,
        unsafeCount: 0, unsafeMax: 5000,
        sessionCount: 2, sessionMax: 5000,
        regexCount: 1, regexMax: 1000,
        degraded: true
      })).toBe('degraded');
    });
  });

  describe('Static ruleset capacity management', () => {
    it('plans atomic single-call switch and degrades optional rulesets when global static pool is constrained', () => {
      const plan = planStaticRulesetSwitch({
        desiredEnabledIds: STATIC_RULESET_CATALOG.map((r) => r.id),
        currentlyEnabledIds: ['main'],
        availableStaticRules: 5000, // only 5,000 additional static rules available
        maxEnabledRulesets: 50
      });

      expect(plan.degraded).toBe(true);
      expect(plan.enableRulesetIds).toContain('ads'); // 3,981 rules fits in 5,000
      expect(plan.omittedRulesets).toContain('trackers'); // 6,462 rules does not fit
      expect(plan.omittedRulesets).toContain('trackers-2'); // 3,012 rules does not fit
    });

    it('respects maxEnabledRulesets ceiling', () => {
      const plan = planStaticRulesetSwitch({
        desiredEnabledIds: ['main', 'ads', 'ads-2', 'trackers', 'annoyances'],
        currentlyEnabledIds: [],
        availableStaticRules: 100000,
        maxEnabledRulesets: 3
      });

      expect(plan.enableRulesetIds.length).toBe(3);
      expect(plan.enableRulesetIds).toEqual(['main', 'ads', 'ads-2']);
      expect(plan.degraded).toBe(true);
    });
  });

  describe('Error classification, redaction, regex preflight, and transient retry', () => {
    it('classifies Chrome DNR errors into structured categories and scrubs URLs', () => {
      expect(classifyDnrError(new Error('Rule with id 20001 does not have a unique ID')).category).toBe('duplicate_rule_id');
      expect(classifyDnrError(new Error('MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES exceeded')).category).toBe('unsafe_quota_exceeded');
      expect(classifyDnrError(new Error('Number of dynamic rules exceeded')).category).toBe('quota_exceeded');
      expect(classifyDnrError(new Error('Invalid regexFilter: lookahead not supported')).category).toBe('regex_unsupported');
      expect(classifyDnrError(new Error('Regex exceeds 2KB memory limit')).category).toBe('regex_size_limit');
      expect(classifyDnrError(new Error('Internal error: database busy')).transient).toBe(true);

      const scrubbed = redactDnrErrorMessage('Failed rule on https://secret.example.com/auth?token=abc123');
      expect(scrubbed).not.toContain('secret.example.com');
      expect(scrubbed).not.toContain('abc123');
    });

    it('rejects unsupported regex via isRegexSupported before calling updateDynamicRules', async () => {
      const updateDynamicRules = vi.fn(async () => undefined);
      (globalThis as unknown as { chrome: unknown }).chrome = {
        declarativeNetRequest: {
          MAX_NUMBER_OF_DYNAMIC_RULES: 30000,
          getDynamicRules: vi.fn(async () => []),
          updateDynamicRules,
          isRegexSupported: vi.fn(async ({ regex }: { regex: string }) => ({
            isSupported: !regex.includes('bad_re2'),
            reason: regex.includes('bad_re2') ? 'syntaxError' : undefined
          }))
        }
      };

      const report = await applyPackDiff([
        { key: 'bad', rule: makeRule(20001, 'block', '(?=bad_re2)') }
      ]);

      expect(updateDynamicRules).not.toHaveBeenCalled();
      expect(report.rolledBack).toBe(true);
      expect(report.failureCategory).toBe('regex_unsupported');
      expect(getDnrOperationState().lastFailureCategory).toBe('regex_unsupported');
    });

    it('retries boundedly on transient browser error and recovers', async () => {
      let existing: chrome.declarativeNetRequest.Rule[] = [];
      let attempts = 0;
      const updateDynamicRules = vi.fn(async (opts: { removeRuleIds?: number[]; addRules?: chrome.declarativeNetRequest.Rule[] }) => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('Internal error: transient IO failure');
        }
        if (opts.removeRuleIds) {
          const rm = new Set(opts.removeRuleIds);
          existing = existing.filter((r) => !rm.has(r.id));
        }
        if (opts.addRules) {
          existing = [...existing, ...opts.addRules];
        }
      });

      (globalThis as unknown as { chrome: unknown }).chrome = {
        declarativeNetRequest: {
          MAX_NUMBER_OF_DYNAMIC_RULES: 30000,
          getDynamicRules: vi.fn(async () => [...existing]),
          updateDynamicRules
        }
      };

      const report = await applyPackDiff([
        { key: 'ok', rule: makeRule(20001, 'block') }
      ]);

      expect(attempts).toBe(2);
      expect(report.rolledBack).toBe(false);
      expect(report.added).toBe(1);
      expect(getDnrOperationState().recoveryState).toBe('recovered');
    });

    it('preserves existing dynamic rules on atomic failure without wiping them', async () => {
      const existingRule = makeRule(20005, 'block');
      const existing: chrome.declarativeNetRequest.Rule[] = [existingRule];

      (globalThis as unknown as { chrome: unknown }).chrome = {
        declarativeNetRequest: {
          MAX_NUMBER_OF_DYNAMIC_RULES: 30000,
          getDynamicRules: vi.fn(async () => [...existing]),
          updateDynamicRules: vi.fn(async () => {
            throw new Error('Quota exceeded for dynamic rules');
          })
        }
      };

      const report = await applyPackDiff([
        { key: 'new', rule: makeRule(20006, 'block') }
      ]);

      expect(report.rolledBack).toBe(true);
      expect(report.failureCategory).toBe('quota_exceeded');
      expect(existing).toEqual([existingRule]);
    });

    it('records failure diagnostics when session pause/block fails', async () => {
      (globalThis as unknown as { chrome: unknown }).chrome = {
        declarativeNetRequest: {
          getSessionRules: vi.fn(async () => []),
          updateSessionRules: vi.fn(async () => {
            throw new Error('Session rule quota exceeded');
          })
        }
      };

      expect(await setSitePause('example.com', true)).toBe(false);
      expect(getDnrOperationState().lastFailureCategory).toBe('quota_exceeded');

      expect(await setSiteBlock('evil.example', true)).toBe(false);
      expect(getDnrOperationState().lastFailureCategory).toBe('quota_exceeded');
    });
  });
});
