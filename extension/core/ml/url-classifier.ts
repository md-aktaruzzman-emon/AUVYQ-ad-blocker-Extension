/*
 * AUVYQ Local-First Quantized Statistical ML URL Risk Classifier.
 *
 * - Validates model artifact schema, integer bounds, numeric limits, and SHA-256 digest.
 * - Uses shared canonical 20-feature extractor (core/ml/features.ts).
 * - Uses bounded LRU caching (512 entries) keyed strictly on scrubbed privacy-safe URLs.
 * - Fails closed to deterministic Tier-1 heuristics if corrupted, malformed, or disabled.
 */
import type { RiskModel } from './classify.js';
import type { DomFeatures, RiskResult, ThreatSignal } from '../../types/schemas.js';
import { assessThreat, makeRisk } from '../heuristic/tier1.js';
import { sanitizeUrlForInference } from './privacy-minimizer.js';
import {
  FEATURE_NAMES,
  calculateShannonEntropy,
  extractUrlFeatures,
  type FeatureName,
  type UrlFeatures
} from './features.js';
import modelArtifact from './model-artifact.json';

export { calculateShannonEntropy };
export type { UrlFeatures };

export type WebsiteRiskTier = 'Low Risk' | 'Medium Risk' | 'High Risk' | 'Unknown';
export type ModelIntegrityStatus = 'verified' | 'unverified-crypto-unavailable' | 'corrupted' | 'pending';

export interface FeatureImpact {
  feature: FeatureName;
  name: string;
  weight: number;
  contribution: number;
  explanation: string;
}

export interface MlScoreResult {
  probability: number;
  score: number;
  confidence: number;
  confidenceBand: 'High' | 'Moderate' | 'Low';
  riskTier: WebsiteRiskTier;
  modelVersion: string;
  integrityStatus: ModelIntegrityStatus;
  features: UrlFeatures;
  topContributors: FeatureImpact[];
}

export interface ModelArtifactSchema {
  version: string;
  architecture: string;
  license: string;
  sha256: string;
  trainedAt: string;
  hyperparameters: { l2: number; epochs: number; decisionThreshold: number };
  featureSchemaVersion: number;
  featureNames: readonly string[];
  intercept: number;
  quantization: {
    dtype: string;
    scale: number;
    quantizedWeights: readonly number[];
    maxQuantizationError: number;
  };
  evaluation: unknown;
}

export interface ParsedModelValidation {
  valid: boolean;
  reason?: string;
  weights: Record<FeatureName, number>;
  intercept: number;
  threshold: number;
}

const INFERENCE_CACHE_MAX = 512;

function zeroWeightsMap(): Record<FeatureName, number> {
  const out = {} as Record<FeatureName, number>;
  for (const name of FEATURE_NAMES) out[name] = 0;
  return out;
}

/** Strictly validates model artifact structure, bounds, integer weights, and hash format. */
export function validateModelArtifact(raw: unknown): ParsedModelValidation {
  const weights = zeroWeightsMap();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { valid: false, reason: 'artifact not an object', weights, intercept: -4.5, threshold: 0.5 };
  }
  const artifact = raw as Partial<ModelArtifactSchema>;
  if (typeof artifact.version !== 'string' || artifact.version.length === 0) {
    return { valid: false, reason: 'missing version', weights, intercept: -4.5, threshold: 0.5 };
  }
  if (typeof artifact.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(artifact.sha256)) {
    return { valid: false, reason: 'invalid sha256 format', weights, intercept: -4.5, threshold: 0.5 };
  }
  if (typeof artifact.intercept !== 'number' || !Number.isFinite(artifact.intercept) || Math.abs(artifact.intercept) > 50) {
    return { valid: false, reason: 'invalid intercept bounds', weights, intercept: -4.5, threshold: 0.5 };
  }
  const threshold = artifact.hyperparameters?.decisionThreshold;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) {
    return { valid: false, reason: 'invalid decision threshold', weights, intercept: -4.5, threshold: 0.5 };
  }
  const q = artifact.quantization;
  if (
    !q || q.dtype !== 'int8' || typeof q.scale !== 'number' || !Number.isFinite(q.scale) || q.scale <= 0 || q.scale > 10 ||
    !Array.isArray(artifact.featureNames) || !Array.isArray(q.quantizedWeights) ||
    artifact.featureNames.length !== FEATURE_NAMES.length || q.quantizedWeights.length !== FEATURE_NAMES.length
  ) {
    return { valid: false, reason: 'quantization schema mismatch', weights, intercept: -4.5, threshold: 0.5 };
  }

  for (let i = 0; i < FEATURE_NAMES.length; i++) {
    const name = FEATURE_NAMES[i];
    const qVal = q.quantizedWeights[i];
    if (artifact.featureNames[i] !== name || typeof qVal !== 'number' || !Number.isInteger(qVal) || qVal < -127 || qVal > 127) {
      return { valid: false, reason: `invalid weight at ${name}`, weights, intercept: -4.5, threshold: 0.5 };
    }
    weights[name] = Number((qVal * q.scale).toFixed(6));
  }
  return { valid: true, weights, intercept: artifact.intercept, threshold };
}

const DEFAULT_PARSED = validateModelArtifact(modelArtifact);
const EMBEDDED_ARTIFACT_BYTES = JSON.stringify(modelArtifact).length;

export const MODEL_INTERCEPT = DEFAULT_PARSED.intercept;
export const FEATURE_WEIGHTS: Record<FeatureName, number> = DEFAULT_PARSED.weights;

const FEATURE_LABELS: Record<FeatureName, string> = {
  urlLength: 'Abnormal URL Length',
  hostLength: 'Long Hostname',
  pathLength: 'Excessive Path Length',
  subdomainCount: 'Deep Subdomain Nesting',
  domainEntropy: 'High Domain Entropy',
  subdomainEntropy: 'Subdomain Lexical Entropy',
  consonantRatio: 'High Consonant Density',
  digitRatio: 'Numeric Character Ratio',
  hyphenCount: 'Excessive Hyphenation',
  sensitiveTokenCount: 'Sensitive Auth Keywords',
  riskyTld: 'High-Abuse TLD',
  isRawIp: 'Direct IP Address Host',
  hasUserinfo: 'Embedded User Credentials (@)',
  nonStandardPort: 'Non-Standard Web Port',
  hexOrBase64Tokens: 'Encoded Hash/Token Strings',
  consonantClusterLen: 'Unnatural Consonant Clusters',
  foreignOriginLogin: 'Foreign Origin Login Form',
  brandImpersonation: 'Unauthorized Brand Impersonation',
  punycodeOrLookalike: 'Punycode / Typosquat Lookalike',
  trustedDomainAnchor: 'Recognized Authority Anchor'
};

const FEATURE_EXPLANATIONS: Partial<Record<FeatureName, string>> = {
  domainEntropy: 'Domain displays elevated lexical randomness characteristic of algorithmic generation (DGA)',
  subdomainEntropy: 'Subdomain contains randomized character sequences',
  sensitiveTokenCount: 'URL path or subdomain contains credential/security keywords on an unverified domain',
  hyphenCount: 'Multiple hyphens used in domain name to mimic legitimate service URLs',
  riskyTld: 'Domain utilizes a top-level domain frequently associated with spam and phishing',
  isRawIp: 'Direct public IP address used in place of a verifiable domain name',
  hasUserinfo: 'URL uses "@" symbol to mislead browser address parsing',
  nonStandardPort: 'Website serves content over a non-standard network port',
  foreignOriginLogin: 'Login password form targets a foreign origin different from page domain',
  digitRatio: 'Unusually high proportion of numbers embedded in hostname',
  brandImpersonation: 'Protected brand name appears on an unverified domain or misleading path',
  punycodeOrLookalike: 'Hostname uses Punycode or character substitutions resembling a known domain'
};

/** Maps a calibrated risk score, host validity, and integrity status to user-facing risk tiers. */
export function resolveWebsiteRiskTier(
  score: number,
  hasValidHost: boolean,
  isConfirmedIntel = false,
  integrityStatus: ModelIntegrityStatus = 'verified'
): WebsiteRiskTier {
  if (!hasValidHost || integrityStatus === 'corrupted') return 'Unknown';
  if (isConfirmedIntel || score >= 65) return 'High Risk';
  if (score >= 35) return 'Medium Risk';
  return 'Low Risk';
}

export class LocalUrlRiskClassifier implements RiskModel {
  readonly version: string;
  private readonly artifact: ModelArtifactSchema | null;
  private readonly parsed: ParsedModelValidation;
  private readonly artifactBytes: number;
  private integrityStatus: ModelIntegrityStatus;
  private verifyPromise: Promise<ModelIntegrityStatus> | null = null;
  private readonly inferenceCache = new Map<string, RiskResult>();

  constructor(customArtifact: unknown = modelArtifact) {
    this.parsed = validateModelArtifact(customArtifact);
    this.artifact = this.parsed.valid ? (customArtifact as ModelArtifactSchema) : null;
    this.artifactBytes = this.artifact === modelArtifact
      ? EMBEDDED_ARTIFACT_BYTES
      : (this.artifact ? JSON.stringify(this.artifact).length : 0);
    this.version = this.artifact?.version || 'invalid-artifact';
    this.integrityStatus = this.parsed.valid ? 'pending' : 'corrupted';
  }

  getIntegrityStatus(): ModelIntegrityStatus {
    return this.integrityStatus;
  }

  getCacheSize(): number {
    return this.inferenceCache.size;
  }

  clearCache(): void {
    this.inferenceCache.clear();
  }

  getModelMetadata(): {
    version: string;
    architecture: string;
    license: string;
    sha256: string;
    trainedAt: string;
    integrityStatus: ModelIntegrityStatus;
    featureCount: number;
    cacheEntries: number;
    artifactBytes: number;
  } {
    return {
      version: this.version,
      architecture: this.artifact?.architecture || 'Unavailable (Corrupted)',
      license: this.artifact?.license || 'Unknown',
      sha256: this.artifact?.sha256 || '',
      trainedAt: this.artifact?.trainedAt || '',
      integrityStatus: this.integrityStatus,
      featureCount: FEATURE_NAMES.length,
      cacheEntries: this.inferenceCache.size,
      artifactBytes: this.artifactBytes
    };
  }

  /** Lazily verifies canonical Int8 payload digest via WebCrypto SHA-256. */
  async verifyModelIntegrity(): Promise<ModelIntegrityStatus> {
    if (!this.parsed.valid || !this.artifact) {
      this.integrityStatus = 'corrupted';
      return 'corrupted';
    }
    if (this.integrityStatus === 'verified' || this.integrityStatus === 'corrupted') {
      return this.integrityStatus;
    }
    if (this.verifyPromise !== null) return this.verifyPromise;

    const art = this.artifact;
    this.verifyPromise = (async () => {
      try {
        const subtle = globalThis.crypto?.subtle;
        if (!subtle?.digest) {
          this.integrityStatus = 'unverified-crypto-unavailable';
          return this.integrityStatus;
        }
        const subject = JSON.stringify({
          version: art.version,
          featureNames: art.featureNames,
          intercept: art.intercept,
          scale: art.quantization.scale,
          quantizedWeights: art.quantization.quantizedWeights,
          decisionThreshold: art.hyperparameters.decisionThreshold
        });
        const bytes = new TextEncoder().encode(subject);
        const digest = await subtle.digest('SHA-256', bytes);
        const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
        this.integrityStatus = hex === art.sha256 ? 'verified' : 'corrupted';
        return this.integrityStatus;
      } catch {
        this.integrityStatus = 'unverified-crypto-unavailable';
        return this.integrityStatus;
      } finally {
        this.verifyPromise = null;
      }
    })();

    return this.verifyPromise;
  }

  extractFeatures(rawUrl: string, domFeatures?: DomFeatures, privacyStrictMode = false): UrlFeatures {
    const targetUrl = privacyStrictMode
      ? (sanitizeUrlForInference(rawUrl, true).safeUrl || rawUrl)
      : rawUrl;
    return extractUrlFeatures(targetUrl, domFeatures);
  }

  scoreFeatures(features: UrlFeatures): MlScoreResult {
    if (!this.parsed.valid || this.integrityStatus === 'corrupted') {
      return {
        probability: 0,
        score: 0,
        confidence: 0,
        confidenceBand: 'Low',
        riskTier: 'Unknown',
        modelVersion: this.version,
        integrityStatus: 'corrupted',
        features,
        topContributors: []
      };
    }

    let z = this.parsed.intercept;
    const impacts: FeatureImpact[] = [];

    for (const key of FEATURE_NAMES) {
      const weight = this.parsed.weights[key];
      const rawVal = features[key];
      const val = Number.isFinite(rawVal) ? Math.min(1, Math.max(0, rawVal)) : 0;
      const contribution = val * weight;
      z += contribution;

      if (contribution > 0.25) {
        impacts.push({
          feature: key,
          name: FEATURE_LABELS[key] || key,
          weight,
          contribution: Number(contribution.toFixed(2)),
          explanation: FEATURE_EXPLANATIONS[key] || `Suspicious structural feature detected: ${FEATURE_LABELS[key] || key}`
        });
      }
    }

    const probability = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
    const score = Math.round(probability * 100);
    impacts.sort((a, b) => b.contribution - a.contribution);

    // Calibrated confidence reflects distance from decision threshold (not certainty of maliciousness)
    const margin = Math.abs(probability - this.parsed.threshold);
    const confidence = Number(Math.min(0.95, 0.5 + margin * 0.9).toFixed(2));
    const confidenceBand: MlScoreResult['confidenceBand'] = margin >= 0.3 ? 'High' : margin >= 0.15 ? 'Moderate' : 'Low';

    return {
      probability: Number(probability.toFixed(3)),
      score,
      confidence,
      confidenceBand,
      riskTier: resolveWebsiteRiskTier(score, true, false, this.integrityStatus),
      modelVersion: this.version,
      integrityStatus: this.integrityStatus,
      features,
      topContributors: impacts.slice(0, 4)
    };
  }

  private getCached(key: string): RiskResult | undefined {
    const cached = this.inferenceCache.get(key);
    if (!cached) return undefined;
    this.inferenceCache.delete(key);
    this.inferenceCache.set(key, cached);
    return cached;
  }

  private setCached(key: string, value: RiskResult): void {
    if (this.inferenceCache.size >= INFERENCE_CACHE_MAX) {
      const oldest = this.inferenceCache.keys().next().value;
      if (oldest !== undefined) this.inferenceCache.delete(oldest);
    }
    this.inferenceCache.set(key, value);
  }

  async classify(url: string, domFeatures: DomFeatures): Promise<RiskResult> {
    const status = await this.verifyModelIntegrity();
    const minimized = sanitizeUrlForInference(url, true);
    const hasLogin = Boolean(domFeatures.loginForms?.length);
    const cacheKey = hasLogin ? '' : minimized.safeUrl;

    if (cacheKey && status !== 'corrupted') {
      const hit = this.getCached(cacheKey);
      if (hit) return hit;
    }

    const tier1 = assessThreat({ ...domFeatures, url });
    if (status === 'corrupted' || tier1.threatType === 'confirmed') {
      return tier1;
    }

    const features = this.extractFeatures(url, domFeatures);
    const mlResult = this.scoreFeatures(features);
    const mlFlagged = mlResult.probability >= this.parsed.threshold;
    // ML predictions below the artifact's calibrated decisionThreshold must stay in Low Risk (<= 34).
    const gatedMlScore = mlFlagged ? mlResult.score : Math.min(34, mlResult.score);
    const combinedScore = Math.max(tier1.score, gatedMlScore);
    const reasons = [...tier1.reasons];
    if (mlFlagged) {
      for (const c of mlResult.topContributors) {
        if (!reasons.includes(c.explanation)) reasons.push(c.explanation);
      }
    }

    const signals: ThreatSignal[] = tier1.signals ? [...tier1.signals] : [];
    for (const c of mlResult.topContributors) {
      signals.push({
        category: `ml_${c.feature}`,
        description: c.explanation,
        weight: Math.round(c.contribution * 10)
      });
    }

    // Corroboration Guard: uncorroborated ML predictions never produce a hard block / High Risk
    const finalScore = (tier1.score < 20 && mlFlagged)
      ? Math.min(60, gatedMlScore)
      : combinedScore;

    const result = makeRisk(
      finalScore,
      reasons,
      Math.max(tier1.confidence, mlResult.confidence),
      'heuristic',
      `Local-ML-${this.version}`,
      signals
    );
    if (cacheKey) this.setCached(cacheKey, result);
    return result;
  }
}
