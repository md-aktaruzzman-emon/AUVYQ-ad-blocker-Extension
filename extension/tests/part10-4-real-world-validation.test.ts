import { describe, it, expect } from 'vitest';
import baselineManifest from '../data/ml/baseline/v2.1.0-int8-lr/MANIFEST.json';
import baselineArtifact from '../data/ml/baseline/v2.1.0-int8-lr/model-artifact.json';
import realWorldManifest from '../data/ml/real-world/manifest.json';
import {
  canonicalizeUrl,
  validateRecord,
  dedupeRecords,
  capPerGroup,
  splitByDomainGroup,
  quarantineNearDuplicates,
  auditLeakage,
  type DatasetRecord
} from '../core/ml/eval/dataset-tools.js';
import {
  computeMetrics,
  wilsonInterval,
  precisionAtPrevalence,
  bootstrapIntervals
} from '../core/ml/eval/metrics.js';
import {
  evaluatePromotion,
  DEFAULT_POLICY,
  type ModelEvidence,
  type DatasetEvidence
} from '../core/ml/eval/promotion.js';
import {
  validateThreatFeed,
  applyThreatFeedUpdate,
  feedDigest,
  isValidFeedDomain,
  type ThreatFeedPayload,
  type ThreatFeedSnapshot
} from '../core/threat-intelligence/feed-validator.js';
import { signatureMessage } from '../core/update-channel/channel.js';
import { punycodeDecode, analyzeLabel, isHomoglyphLabel } from '../core/heuristic/idn.js';
import { detectHomoglyph, typosquatCheck, assessThreat } from '../core/heuristic/tier1.js';
import { LocalUrlRiskClassifier } from '../core/ml/url-classifier.js';
import { classifyWithModel } from '../core/ml/classify.js';
import { sanitizeUrlForInference } from '../core/ml/privacy-minimizer.js';

describe('Part 10.4 — Real-World Validation, Dataset Hygiene, IDN/Typosquatting, Threat Intel & Promotion Gates', () => {
  it('1. Deduplicates URLs, drops conflicting-label real domains, and caps per-group dominance', () => {
    const raw: DatasetRecord[] = [
      { url: 'https://Example.COM/login#frag', label: 1, source: 'feed-a', category: 'phishing_real' },
      { url: 'https://example.com/login', label: 1, source: 'feed-b', category: 'phishing_real' }, // exact dup
      { url: 'https://conflict.org/a', label: 0, source: 'list-a', category: 'nonpopular_benign' },
      { url: 'https://conflict.org/b', label: 1, source: 'list-b', category: 'phishing_real' }, // noisy domain
      { url: 'ftp://invalid-scheme.example/file', label: 1, source: 'feed-a', category: 'phishing_real' },
      { url: 'https://host-cap.net/p1', label: 1, source: 'feed-a', category: 'phishing_real' },
      { url: 'https://host-cap.net/p2', label: 1, source: 'feed-a', category: 'phishing_real' },
      { url: 'https://host-cap.net/p3', label: 1, source: 'feed-a', category: 'phishing_real' },
      { url: 'https://host-cap.net/p4', label: 1, source: 'feed-a', category: 'phishing_real' }
    ];

    expect(canonicalizeUrl('HTTP://SUB.Example.ORG/Path#hash')?.href).toBe('http://sub.example.org/path');
    expect(validateRecord(raw[0])).toEqual([]);

    const { kept, dropped } = dedupeRecords(raw);
    expect(dropped.some((d) => d.reason === 'exact-duplicate')).toBe(true);
    expect(dropped.some((d) => d.reason === 'conflicting-label-for-domain')).toBe(true);
    expect(dropped.some((d) => d.reason.startsWith('invalid:'))).toBe(true);
    expect(kept.filter((r) => r.domainGroup === 'conflict.org')).toHaveLength(0);

    const capped = capPerGroup(kept, 2);
    expect(capped.filter((r) => r.domainGroup === 'host-cap.net')).toHaveLength(2);
  });

  it('2. Splits cleanly by registrable domain / cluster and detects/quarantines near-duplicate leakage', () => {
    const records: DatasetRecord[] = [
      { url: 'https://sub1.alpha-portal.org/a', label: 0, source: 's', category: 'c', domainGroup: 'alpha-portal.org' },
      { url: 'https://sub2.alpha-portal.org/b', label: 0, source: 's', category: 'c', domainGroup: 'alpha-portal.org' },
      { url: 'https://bravo-shop.com/a', label: 0, source: 's', category: 'c', domainGroup: 'bravo-shop.com' },
      { url: 'https://charlie-docs.net/a', label: 0, source: 's', category: 'c', domainGroup: 'charlie-docs.net' },
      { url: 'https://brand-spoof-1.xyz/', label: 1, source: 's', category: 't', domainGroup: 'brand-spoof-1.xyz', clusterKey: 'b:brand' },
      { url: 'https://brand-spoof-2.top/', label: 1, source: 's', category: 't', domainGroup: 'brand-spoof-2.top', clusterKey: 'b:brand' },
      { url: 'https://other-phish.click/', label: 1, source: 's', category: 't', domainGroup: 'other-phish.click' }
    ];

    const split = splitByDomainGroup(records, { train: 0.6, val: 0.2 }, 42);
    const alphaSplits = new Set(split.filter((r) => r.domainGroup === 'alpha-portal.org').map((r) => r.split));
    const brandSplits = new Set(split.filter((r) => r.clusterKey === 'b:brand').map((r) => r.split));
    expect(alphaSplits.size).toBe(1);
    expect(brandSplits.size).toBe(1);

    // Explicitly construct near-duplicate train vs test pair across TLDs / 1-edit
    const leaky: DatasetRecord[] = [
      { url: 'https://secure-wallet-portal.com/login', label: 1, source: 's', category: 'phish', domainGroup: 'secure-wallet-portal.com', split: 'train' },
      { url: 'https://secure-wallet-portal.net/login', label: 1, source: 's', category: 'phish', domainGroup: 'secure-wallet-portal.net', split: 'test' },
      { url: 'https://clean-benign-site.org/', label: 0, source: 's', category: 'benign', domainGroup: 'clean-benign-site.org', split: 'test' }
    ];
    const before = auditLeakage(leaky);
    expect(before.nearDuplicatePairs).toBe(1);

    const { records: cleaned, quarantinedGroups } = quarantineNearDuplicates(leaky);
    expect(quarantinedGroups).toBe(1);
    expect(auditLeakage(cleaned).nearDuplicatePairs).toBe(0);
    expect(auditLeakage(cleaned).domainOverlap).toBe(0);
    expect(auditLeakage(cleaned).exactUrlOverlap).toBe(0);
  });

  it('3. Verifies committed real-world dataset manifest (>= 1,000 real domains, 0% leakage) and frozen baseline manifest', async () => {
    expect(realWorldManifest.counts.realDomainGroups).toBeGreaterThanOrEqual(1000);
    expect(realWorldManifest.leakageAudit.domainOverlap).toBe(0);
    expect(realWorldManifest.leakageAudit.exactUrlOverlap).toBe(0);
    expect(realWorldManifest.leakageAudit.nearDuplicatePairs).toBe(0);
    expect(realWorldManifest.sources.some((s) => s.name.includes('Phishing.Database') && s.license === 'MIT')).toBe(true);

    expect(baselineManifest.version).toBe('2.1.0-int8-lr');
    const cls = new LocalUrlRiskClassifier(baselineArtifact);
    const status = await cls.verifyModelIntegrity();
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      expect(status).toBe('verified');
    }
    expect(baselineManifest.integrityDigest).toBe(baselineManifest.integrityDigestRecomputed);
  });

  it('4. Validates signed threat-intel feed updates, prevents rollback/stale/top-domain injection, and rolls back atomically', async () => {
    const now = new Date('2026-12-09T12:00:00Z');
    const active: ThreatFeedSnapshot = {
      version: 10,
      source: 'mit-phish-db',
      issuedAt: '2026-12-08T12:00:00Z',
      expiresAt: '2026-12-15T12:00:00Z',
      domains: ['existing-evil.xyz']
    };

    expect(isValidFeedDomain('google.com').ok).toBe(false); // protected top domain never injected
    expect(isValidFeedDomain('198.51.100.1').ok).toBe(false);
    expect(isValidFeedDomain('Phish-Sample.XYZ').ok).toBe(true);

    // Reject expired, version downgrade, and missing signature
    expect(validateThreatFeed({ schema: 1, version: 10, issuedAt: '2026-12-09T00:00:00Z', expiresAt: '2026-12-20T00:00:00Z', entries: [{ domain: 'bad-a.xyz', addedAt: '2026-12-09T00:00:00Z' }] }, active, now).ok).toBe(false);
    expect(validateThreatFeed({ schema: 1, version: 11, issuedAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-05T00:00:00Z', entries: [{ domain: 'bad-a.xyz', addedAt: '2026-12-01T00:00:00Z' }] }, active, now).ok).toBe(false);

    // Valid ECDSA P-256 signed payload applies; tampered digest triggers atomic rollback leaving active untouched
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
      const payload: ThreatFeedPayload = {
        schema: 1,
        version: 11,
        source: 'verified-feed',
        issuedAt: '2026-12-09T10:00:00Z',
        expiresAt: '2026-12-16T10:00:00Z',
        entries: [
          { domain: 'new-phish-one.xyz', addedAt: '2026-12-09T09:00:00Z' },
          { domain: 'stale-old-domain.top', addedAt: '2025-01-01T00:00:00Z' }
        ]
      };
      // Expect rejection because 50% of entries (> 30% policy limit) are stale
      expect(validateThreatFeed({ ...payload, sha256: 'a'.repeat(64), signature: 'sig' }, active, now).ok).toBe(false);

      payload.entries = [
        { domain: 'new-phish-one.xyz', addedAt: '2026-12-09T09:00:00Z' },
        { domain: 'new-phish-two.top', addedAt: '2026-12-09T08:00:00Z' }
      ];
      payload.sha256 = await feedDigest(payload);
      const rawSig = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        kp.privateKey,
        new TextEncoder().encode(signatureMessage('threat-feed', String(payload.version), payload.sha256))
      );
      // Wait: verifySignature uses derToRawSignature if DER, OR wait — WebCrypto produces 64-byte raw IEEE P1363 signature, verify how derToRawSignature handles 64-byte raw
      payload.signature = btoa(String.fromCharCode(...new Uint8Array(rawSig)));

      const goodOutcome = await applyThreatFeedUpdate(active, payload, now, { signingKey: pubJwk });
      expect(goodOutcome.applied).toBe(true);
      expect(goodOutcome.rolledBack).toBe(false);
      expect(goodOutcome.active.domains).toEqual(['new-phish-one.xyz', 'new-phish-two.top']);

      // Tampering entries after signing must roll back atomically to `active`
      const tampered = { ...payload, entries: [{ domain: 'hijacked-clean.com', addedAt: '2026-12-09T09:00:00Z' }] };
      const badOutcome = await applyThreatFeedUpdate(active, tampered, now, { signingKey: pubJwk });
      expect(badOutcome.applied).toBe(false);
      expect(badOutcome.rolledBack).toBe(true);
      expect(badOutcome.active).toBe(active);
    }
  });

  it('5. Distinguishes legitimate IDNs from homoglyph/punycode spoofs and detects compound leet typosquats safely', () => {
    expect(punycodeDecode('mnchen-3ya')).toBe('münchen');
    expect(analyzeLabel('xn--e1afmkfd').scripts).toEqual(['Cyrillic']);

    // Legitimate non-English IDNs must NOT trigger homoglyph alerts
    for (const legitIdn of ['münchen.de', 'zürich.ch', 'københavn.dk', '日本語.jp', 'русский-пример.рф', 'المثال.مصر', 'xn--80aaco5bemccfl7i.xn--p1ai']) {
      expect(detectHomoglyph(legitIdn), `Legit IDN ${legitIdn} falsely flagged`).toBe(false);
    }

    // Actual homoglyph & whole-script Cyrillic-on-ASCII spoofs ARE flagged
    for (const badIdn of ['xn--pple-43d.com', 'xn--pypal-4ve.com', 'secure.bank.xn--e1awd7f.com', 'xn--invalid---9999999.com']) {
      expect(detectHomoglyph(badIdn), `Spoof ${badIdn} missed`).toBe(true);
    }
    expect(isHomoglyphLabel('äpple', new Set(['apple']))).toBe(true);

    // Compound leet + long-brand hyphen typosquats caught without hitting legit OAuth/non-top hosts
    expect(typosquatCheck('paypa1-resolution-help.net').suspicious).toBe(true);
    expect(typosquatCheck('instagrram-support-appeal.net').suspicious).toBe(true);
    expect(typosquatCheck('xn--netfli-0ya.click').suspicious).toBe(true);
    expect(typosquatCheck('accounts.google.com').suspicious).toBe(false);
    expect(typosquatCheck('greenvalley-coop.com').suspicious).toBe(false);
  });

  it('6. Computes calibration, Wilson bounds, prevalence-adjusted precision, and enforces PROMOTE vs REJECT gates cleanly', () => {
    const scores = [0.05, 0.1, 0.2, 0.35, 0.65, 0.8, 0.9, 0.95];
    const labels = [0, 0, 0, 0, 1, 1, 1, 1] as const;
    const m = computeMetrics(scores, [...labels], 0.5);
    expect(m.accuracy).toBe(1);
    expect(m.rocAuc).toBe(1);
    expect(m.brier).toBeLessThan(0.06);
    expect(wilsonInterval(0, 100)[1]).toBeLessThan(0.05);
    expect(precisionAtPrevalence(0.9, 0.01, 0.01)).toBeLessThan(0.5);
    expect(bootstrapIntervals(scores, [...labels], 0.5, 50, 1).iterations).toBe(50);

    const makeEvidence = (version: string, fp: number, f1: number, brier = 0.2, integrity: ModelEvidence['integrity'] = 'verified'): ModelEvidence => ({
      version,
      artifactBytes: 4800,
      integrity,
      test: { fp, negatives: 200, recall: 0.7, f1, brier, ece: 0.08 },
      external: { fp: 0, negatives: 100, recall: 0.7, f1, brier, ece: 0.08 },
      slices: { oauth_saas: { n: 10, negatives: 10, fp: 0 }, popular_benign: { n: 50, negatives: 50, fp: 0 } },
      latencyP95Ms: 0.3
    });
    const base = makeEvidence('2.1.0-int8-lr', 1, 0.75);
    const data: DatasetEvidence = {
      realDomainGroups: 2500,
      domainOverlap: 0,
      exactUrlOverlap: 0,
      nearDuplicatePairs: 0,
      reproducibleHash: 'abc123',
      reproducedHash: 'abc123',
      holdoutTouchedDuringTuning: false
    };

    const promoteRes = evaluatePromotion(base, makeEvidence('2.2.0', 0, 0.82), data, DEFAULT_POLICY);
    expect(promoteRes.decision).toBe('PROMOTE');

    // Reject on FPR regression, small dataset, leakage, unverified artifact, or insufficient gain
    expect(evaluatePromotion(base, makeEvidence('2.2.0', 6, 0.85), data).decision).toBe('REJECT');
    expect(evaluatePromotion(base, makeEvidence('2.2.0', 0, 0.85), { ...data, realDomainGroups: 500 }).decision).toBe('REJECT');
    expect(evaluatePromotion(base, makeEvidence('2.2.0', 0, 0.85), { ...data, domainOverlap: 1 }).decision).toBe('REJECT');
    expect(evaluatePromotion(base, makeEvidence('2.2.0', 0, 0.85, 0.2, 'corrupted'), data).decision).toBe('REJECT');
    expect(evaluatePromotion(base, makeEvidence('2.2.0', 1, 0.755), data).decision).toBe('REJECT');
    expect(evaluatePromotion(base, { ...makeEvidence('2.2.0', 0, 0.82), maxBenignRegressionScore: 91 }, data).decision).toBe('REJECT');
  });

  it('7. Preserves privacy minimization and deterministic Tier-1 fallback when AI is disabled', async () => {
    const clean = sanitizeUrlForInference('https://user:pass@site.example/reset/0123456789abcdef0123456789abcdef?token=secret#frag', true);
    expect(clean.safeUrl).not.toContain('pass');
    expect(clean.safeUrl).not.toContain('secret');
    expect(clean.safeUrl).not.toContain('0123456789abcdef0123456789abcdef');

    const offResult = await classifyWithModel(
      'https://paypal-verify-login.xyz/auth',
      { hostname: 'paypal-verify-login.xyz', url: 'https://paypal-verify-login.xyz/auth' },
      { aiEnabled: false }
    );
    expect(offResult.score).toBeGreaterThanOrEqual(60);
    expect(assessThreat({ url: 'https://paypal.com/signin', hostname: 'paypal.com' }).severity).toBe('none');
  });
});
