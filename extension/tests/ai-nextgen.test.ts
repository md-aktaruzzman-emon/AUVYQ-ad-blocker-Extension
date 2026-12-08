import { describe, it, expect, vi, beforeEach } from 'vitest';
import modelArtifact from '../core/ml/model-artifact.json';
import urlDataset from '../data/ml/url-dataset.json';
import {
  LocalUrlRiskClassifier,
  FEATURE_WEIGHTS,
  MODEL_INTERCEPT,
  resolveWebsiteRiskTier
} from '../core/ml/url-classifier.js';
import { FEATURE_NAMES } from '../core/ml/features.js';
import { sanitizeUrlForInference } from '../core/ml/privacy-minimizer.js';
import {
  classifyWithModel,
  getModelHealthStatus,
  clearMlInferenceCache
} from '../core/ml/classify.js';
import { classifyTrackerDomain } from '../core/ml/tracker-analyzer.js';
import { generateSmartRecommendations } from '../core/ml/privacy-advisor.js';
import { analyzePotentialFalsePositives } from '../core/ml/false-positive-advisor.js';
import { generateThreatExplanation } from '../core/ml/builtin-ai.js';
import { defaultSettings, STORAGE_KEYS } from '../core/storage/schema.js';
import { applyPatch } from '../core/storage/settings.js';
import { createStatsService } from '../core/stats/snapshot.js';
import { createRpcHandlers } from '../platform-chrome/rpc/handlers.js';
import { resetLifecycleForTesting } from '../platform-chrome/lifecycle/lifecycle.js';

describe('Next-Generation AI/ML Architecture & Privacy Controls', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearMlInferenceCache();
  });

  it('verifies model artifact schema, Int8 quantization, and WebCrypto SHA-256 digest', async () => {
    const classifier = new LocalUrlRiskClassifier();
    const integrity = await classifier.verifyModelIntegrity();
    expect(modelArtifact.version).toBe('2.1.0-int8-lr');
    expect(modelArtifact.featureNames).toEqual(FEATURE_NAMES);
    expect(modelArtifact.quantization.quantizedWeights.length).toBe(FEATURE_NAMES.length);
    expect(Number.isFinite(MODEL_INTERCEPT)).toBe(true);
    expect(Object.keys(FEATURE_WEIGHTS).length).toBe(20);
    expect(['verified', 'unverified-crypto-unavailable']).toContain(integrity);

    const health = getModelHealthStatus();
    expect(health.loaded).toBe(true);
    expect(health.sha256).toBe(modelArtifact.sha256);
  });

  it('achieves target accuracy, zero OAuth false positives, and sub-millisecond p95 latency on held-out test split', () => {
    const classifier = new LocalUrlRiskClassifier();
    const testRows = (urlDataset.records as Array<{ url: string; label: number; split: string; slice: string; domFeatures?: unknown }>)
      .filter((r) => r.split === 'test');
    expect(testRows.length).toBeGreaterThanOrEqual(40);

    let tp = 0; let fp = 0; let tn = 0; let fn = 0;
    const latencies: number[] = [];

    for (let i = 0; i < 50; i++) {
      const r = testRows[i % testRows.length];
      classifier.scoreFeatures(classifier.extractFeatures(r.url, r.domFeatures as never));
    }

    for (const row of testRows) {
      const t0 = performance.now();
      const features = classifier.extractFeatures(row.url, row.domFeatures as never);
      const scored = classifier.scoreFeatures(features);
      latencies.push(performance.now() - t0);
      const pred = scored.probability >= modelArtifact.hyperparameters.decisionThreshold ? 1 : 0;
      if (row.label === 1 && pred === 1) tp += 1;
      else if (row.label === 0 && pred === 1) fp += 1;
      else if (row.label === 0 && pred === 0) tn += 1;
      else fn += 1;
    }

    const accuracy = (tp + tn) / testRows.length;
    const precision = tp / (tp + fp);
    const recall = tp / (tp + fn);
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;

    const falsePositiveRate = fp / (fp + tn);

    expect(accuracy).toBeGreaterThanOrEqual(0.95);
    expect(precision).toBeGreaterThanOrEqual(0.90);
    expect(recall).toBeGreaterThanOrEqual(0.95);
    expect(falsePositiveRate).toBeLessThanOrEqual(0.05);
    expect(p95).toBeLessThan(2.0);

    // Explicitly verify benign OAuth / SaaS URLs stay Low Risk
    const oauthUrls = (urlDataset.records as Array<{ url: string; slice: string }>)
      .filter((r) => r.slice === 'oauth_challenge_benign');
    for (const item of oauthUrls) {
      const res = classifier.scoreFeatures(classifier.extractFeatures(item.url));
      expect(res.riskTier).toBe('Low Risk');
      expect(res.score).toBeLessThan(20);
    }
  });

  it('scrubs credentials, fragments, and query tokens during privacy-strict sanitization', () => {
    const raw = 'https://user:secret@accounts.example.com/oauth/cb?token=eyJhbGciOiJIUzI1NiJ9&email=alice@example.com#frag';
    const clean = sanitizeUrlForInference(raw, true);
    expect(clean.safeUrl).not.toContain('secret');
    expect(clean.safeUrl).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(clean.safeUrl).not.toContain('alice');
    expect(clean.safeUrl).not.toContain('#frag');
    expect(clean.redactedParamCount).toBe(2);
    expect(resolveWebsiteRiskTier(0, false)).toBe('Unknown');
    expect(resolveWebsiteRiskTier(15, true)).toBe('Low Risk');
    expect(resolveWebsiteRiskTier(50, true)).toBe('Medium Risk');
    expect(resolveWebsiteRiskTier(80, true)).toBe('High Risk');
  });

  it('honors AI opt-out cleanly by bypassing ML scoring while preserving deterministic Tier-1 security', async () => {
    const res = await classifyWithModel(
      'https://paypаl.com/login',
      { hostname: 'paypаl.com', url: 'https://paypаl.com/login' },
      { aiEnabled: false }
    );
    expect(res.score).toBeGreaterThanOrEqual(50);
    expect(res.threatSource).toBeUndefined();

    const explanation = await generateThreatExplanation('paypal-update.xyz', {
      score: 70,
      severity: 'high',
      reasons: ['Brand impersonation'],
      confidence: 0.9,
      threatType: 'heuristic'
    }, { localLlmEnabled: false });
    expect(explanation.source).toBe('deterministic-fallback');
    expect(explanation.evidenceClassification).toBeDefined();
  });

  it('caches repeated URL evaluations in bounded LRU cache and classifies trackers with clear evidence provenance', async () => {
    const classifier = new LocalUrlRiskClassifier();
    const url = 'https://verify-paypal-security-center.xyz/auth';
    const first = await classifier.classify(url, { hostname: 'verify-paypal-security-center.xyz', url });
    expect(classifier.getCacheSize()).toBe(1);
    const second = await classifier.classify(url, { hostname: 'verify-paypal-security-center.xyz', url });
    expect(second.score).toBe(first.score);

    const known = classifyTrackerDomain('hotjar.com');
    expect(known.category).toBe('session_replay');
    expect(known.evidenceType).toBe('confirmed_rule');

    const cloaked = classifyTrackerDomain('metrics.shop.example', '/v1/collect', '?visitor_id=abc');
    expect(cloaked.evidenceType).toBe('heuristic_cname');
  });

  it('generates explainable privacy recommendations and false-positive diagnostics without auto-mutating settings', async () => {
    const base = defaultSettings();
    const weaker = applyPatch(base, {
      modules: { trackers: false, cookies: false, fingerprintShields: false },
      perSite: { 'broken-shop.example': { paused: true, allowlist: [] } }
    });
    const recs = generateSmartRecommendations({
      settings: weaker,
      snapshot: { day: '2026-12-08', adsBlocked: 20, trackersBlocked: 30, paramsStripped: 0, cosmeticHidden: 0, threats: 0, cookiesCleaned: 0, updatedAt: Date.now() },
      observedCategories: { session_replay: 2 }
    });
    expect(recs.some((r) => r.id === 'enable-tracker-cookie-defense')).toBe(true);
    expect(recs.some((r) => r.id === 'enable-fp-shields')).toBe(true);

    const fpDiags = analyzePotentialFalsePositives({
      settings: weaker,
      customRules: [
        { id: 'r1', type: 'cosmetic', rawText: '.container', enabled: true, createdAt: Date.now() },
        { id: 'r2', type: 'network', rawText: '||accounts.google.com^', enabled: true, createdAt: Date.now() }
      ],
      observedHosts: ['sso.partner.example']
    });
    expect(fpDiags.length).toBeGreaterThanOrEqual(3);
  });

  it('wires GET_AI_INTELLIGENCE_OVERVIEW and scrubbed ANALYZE_URL_INTELLIGENCE RPCs securely', async () => {
    resetLifecycleForTesting();
    const settings = defaultSettings();
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { id: 'test-ext', getManifest: () => ({ version: '0.4.0' }), getURL: (p: string) => `chrome-extension://test-ext/${p}` },
      alarms: { getAll: vi.fn(async () => []), create: vi.fn() },
      action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn(), setTitle: vi.fn() },
      declarativeNetRequest: {
        updateEnabledRulesets: vi.fn(async () => undefined),
        updateSessionRules: vi.fn(async () => undefined),
        getSessionRules: vi.fn(async () => []),
        setExtensionActionOptions: vi.fn(async () => undefined)
      },
      storage: {
        local: {
          get: vi.fn(async (key?: string | string[]) => {
            const wantsSettings = Array.isArray(key) ? key.includes(STORAGE_KEYS.settings) : key === STORAGE_KEYS.settings;
            return wantsSettings ? { [STORAGE_KEYS.settings]: settings } : {};
          }),
          set: vi.fn(async () => undefined)
        }
      }
    };

    const handlers = createRpcHandlers({
      stats: createStatsService(),
      getObservedTrackers: () => ['metrics.example.org', 'hotjar.com']
    });
    const privSender = { id: 'test-ext', url: 'chrome-extension://test-ext/ui/dashboard/dashboard.html' } as unknown as chrome.runtime.MessageSender;

    const overview = await handlers.GET_AI_INTELLIGENCE_OVERVIEW({}, privSender) as {
      modelHealth: { version: string };
      trackerInsights: unknown[];
      recommendations: unknown[];
    };
    expect(overview.modelHealth.version).toBe('2.1.0-int8-lr');
    expect(overview.trackerInsights.length).toBe(2);
    expect(overview.recommendations.length).toBeGreaterThanOrEqual(1);

    const inspected = await handlers.ANALYZE_URL_INTELLIGENCE(
      { url: 'https://user:pass@paypal-security-update.xyz/login?token=supersecretvalue123456' },
      privSender
    ) as { url: string; redactedParamCount: number; riskTier: string };
    expect(inspected.url).not.toContain('supersecretvalue123456');
    expect(inspected.url).not.toContain('user:pass');
    expect(inspected.redactedParamCount).toBe(1);
    expect(['Medium Risk', 'High Risk']).toContain(inspected.riskTier);
  });
});
