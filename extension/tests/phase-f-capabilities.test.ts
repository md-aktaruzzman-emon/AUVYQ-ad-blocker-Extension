import { describe, it, expect, beforeEach } from 'vitest';
import {
  resolveDnrCapabilities,
  parseChromeMajorVersion,
  getDnrCapabilities,
  resetDnrCapabilitiesCacheForTesting
} from '../platform-chrome/dnr-adapter/capabilities.js';

describe('Phase F — DNR Capability Detection & Chrome Compatibility', () => {
  beforeEach(() => {
    resetDnrCapabilitiesCacheForTesting();
  });

  it('parses Chrome major version from standard and headless user agents', () => {
    expect(parseChromeMajorVersion('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.109 Safari/537.36')).toBe(120);
    expect(parseChromeMajorVersion('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.6778.85 Safari/537.36')).toBe(131);
    expect(parseChromeMajorVersion('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Gecko/20100101 Firefox/128.0')).toBeNull();
    expect(parseChromeMajorVersion('')).toBeNull();
  });

  it('detects Chrome 120 baseline (5,000 dynamic limit, 5,000 unsafe, 5,000 session)', () => {
    const caps = resolveDnrCapabilities({
      userAgent: 'Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36',
      dnr: {
        MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: 5000,
        MAX_NUMBER_OF_SESSION_RULES: 5000,
        MAX_NUMBER_OF_UNSAFE_SESSION_RULES: 5000,
        MAX_NUMBER_OF_STATIC_RULESETS: 100,
        MAX_NUMBER_OF_ENABLED_STATIC_RULESETS: 50,
        GUARANTEED_MINIMUM_STATIC_RULES: 30000,
        MAX_NUMBER_OF_REGEX_RULES: 1000,
        updateSessionRules: async () => undefined,
        getAvailableStaticRuleCount: async () => 30000,
        getDynamicRules: async () => [],
        getSessionRules: async () => [],
        isRegexSupported: async () => ({ isSupported: true })
      } as unknown as Partial<typeof chrome.declarativeNetRequest>
    });

    expect(caps.browserMajorVersion).toBe(120);
    expect(caps.capabilityMode).toBe('chrome-120');
    expect(caps.supportsLargeSafeDynamicQuota).toBe(false);
    expect(caps.maxDynamicRules).toBe(5000);
    expect(caps.maxUnsafeDynamicRules).toBe(5000);
    expect(caps.maxSessionRules).toBe(5000);
    expect(caps.maxUnsafeSessionRules).toBe(5000);
    expect(caps.maxStaticRulesets).toBe(100);
    expect(caps.maxEnabledStaticRulesets).toBe(50);
    expect(caps.guaranteedMinimumStaticRules).toBe(30000);
    expect(caps.maxRegexRules).toBe(1000);
    expect(caps.effectiveBudgets.totalDynamicBudget).toBeLessThanOrEqual(5000);
    expect(caps.effectiveBudgets.packDynamicBudget).toBeLessThan(5000);
  });

  it('detects Chrome 121+ large safe dynamic quota (30,000 total, 5,000 unsafe subset)', () => {
    const caps = resolveDnrCapabilities({
      userAgent: 'Mozilla/5.0 Chrome/121.0.0.0 Safari/537.36',
      dnr: {
        MAX_NUMBER_OF_DYNAMIC_RULES: 30000,
        MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: 5000,
        MAX_NUMBER_OF_SESSION_RULES: 5000,
        MAX_NUMBER_OF_UNSAFE_SESSION_RULES: 5000,
        MAX_NUMBER_OF_STATIC_RULESETS: 100,
        MAX_NUMBER_OF_ENABLED_STATIC_RULESETS: 50,
        GUARANTEED_MINIMUM_STATIC_RULES: 30000,
        MAX_NUMBER_OF_REGEX_RULES: 1000,
        updateSessionRules: async () => undefined,
        getAvailableStaticRuleCount: async () => 30000,
        getDynamicRules: async () => [],
        getSessionRules: async () => [],
        isRegexSupported: async () => ({ isSupported: true }),
        testMatchOutcome: async () => ({ matchedRules: [] })
      } as unknown as Partial<typeof chrome.declarativeNetRequest>
    });

    expect(caps.browserMajorVersion).toBe(121);
    expect(caps.capabilityMode).toBe('chrome-121-plus');
    expect(caps.source).toBe('runtime-api');
    expect(caps.supportsLargeSafeDynamicQuota).toBe(true);
    expect(caps.maxDynamicRules).toBe(30000);
    expect(caps.maxUnsafeDynamicRules).toBe(5000);
    expect(caps.supportsTestMatchOutcome).toBe(true);
    expect(caps.effectiveBudgets.packDynamicBudget).toBe(28000);
    expect(caps.effectiveBudgets.unsafeDynamicBudget).toBe(4500);
    expect(caps.uncertaintyReasons).toEqual([]);
  });

  it('detects Chrome 128+ and current stable capabilities via runtime API constants', () => {
    const caps = resolveDnrCapabilities({
      userAgent: 'Mozilla/5.0 Chrome/134.0.0.0 Safari/537.36',
      dnr: {
        MAX_NUMBER_OF_DYNAMIC_RULES: 30000,
        MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: 5000,
        MAX_NUMBER_OF_SESSION_RULES: 5000,
        MAX_NUMBER_OF_UNSAFE_SESSION_RULES: 5000,
        MAX_NUMBER_OF_STATIC_RULESETS: 100,
        MAX_NUMBER_OF_ENABLED_STATIC_RULESETS: 50,
        GUARANTEED_MINIMUM_STATIC_RULES: 30000,
        MAX_NUMBER_OF_REGEX_RULES: 1000
      } as unknown as Partial<typeof chrome.declarativeNetRequest>
    });

    expect(caps.browserMajorVersion).toBe(134);
    expect(caps.capabilityMode).toBe('chrome-121-plus');
    expect(caps.supportsLargeSafeDynamicQuota).toBe(true);
    expect(caps.supportsTestMatchOutcome).toBe(false);
    expect(caps.supportsRegexValidation).toBe(false);
  });

  it('applies conservative 5,000 fallback when constants and browser version are missing', () => {
    const caps = resolveDnrCapabilities({
      userAgent: '',
      dnr: {}
    });

    expect(caps.browserMajorVersion).toBeNull();
    expect(caps.capabilityMode).toBe('unknown');
    expect(caps.source).toBe('inferred');
    expect(caps.supportsLargeSafeDynamicQuota).toBe(false);
    expect(caps.maxDynamicRules).toBe(5000);
    expect(caps.effectiveBudgets.totalDynamicBudget).toBeLessThanOrEqual(5000);
    expect(caps.uncertaintyReasons.length).toBeGreaterThan(0);
  });

  it('never trusts UA string alone when MAX_NUMBER_OF_DYNAMIC_RULES is missing on Chrome 121+', () => {
    const caps = resolveDnrCapabilities({
      userAgent: 'Mozilla/5.0 Chrome/128.0.0.0 Safari/537.36',
      dnr: {
        MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: 5000
      } as unknown as Partial<typeof chrome.declarativeNetRequest>
    });

    expect(caps.supportsLargeSafeDynamicQuota).toBe(false);
    expect(caps.maxDynamicRules).toBe(5000);
    expect(caps.source).toBe('mixed');
    expect(caps.uncertaintyReasons.some((r) => r.includes('MAX_NUMBER_OF_DYNAMIC_RULES'))).toBe(true);
  });

  it('enforces conservative 5,000 fallback on Chrome 120 even when MAX_NUMBER_OF_DYNAMIC_RULES=30000 is exposed', () => {
    const caps = resolveDnrCapabilities({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36',
      dnr: {
        MAX_NUMBER_OF_DYNAMIC_RULES: 30000,
        MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: 5000
      } as unknown as Partial<typeof chrome.declarativeNetRequest>
    });

    expect(caps.browserMajorVersion).toBe(120);
    expect(caps.capabilityMode).toBe('chrome-120');
    expect(caps.supportsLargeSafeDynamicQuota).toBe(false);
    expect(caps.maxDynamicRules).toBe(5000);
    expect(caps.effectiveBudgets.totalDynamicBudget).toBeLessThanOrEqual(5000);
    expect(caps.uncertaintyReasons.some((r) => r.includes('contradicts Chrome 120'))).toBe(true);
  });

  it('detects contradictory unsafe > total dynamic limits and clamps safely', () => {
    const caps = resolveDnrCapabilities({
      userAgent: 'Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36',
      dnr: {
        MAX_NUMBER_OF_DYNAMIC_RULES: 3000,
        MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: 5000
      } as unknown as Partial<typeof chrome.declarativeNetRequest>
    });

    expect(caps.maxDynamicRules).toBe(3000);
    expect(caps.maxUnsafeDynamicRules).toBe(3000);
    expect(caps.uncertaintyReasons.some((r) => r.includes('exceeds'))).toBe(true);
  });

  it('caches resolved capabilities until resetDnrCapabilitiesCacheForTesting is called', () => {
    (globalThis as unknown as { chrome: unknown }).chrome = {
      declarativeNetRequest: { MAX_NUMBER_OF_DYNAMIC_RULES: 30000 }
    };
    const first = getDnrCapabilities();
    expect(first.maxDynamicRules).toBe(30000);

    (globalThis as unknown as { chrome: unknown }).chrome = {
      declarativeNetRequest: {}
    };
    expect(getDnrCapabilities().maxDynamicRules).toBe(30000);

    resetDnrCapabilitiesCacheForTesting();
    expect(getDnrCapabilities().maxDynamicRules).toBe(5000);
  });
});
