/*
 * AUVYQ ML Seam & Risk Classification Orchestrator.
 *
 * Provides:
 * - Deterministic Tier-1 baseline heuristics (sync, zero-latency).
 * - Pluggable RiskModel interface for on-device machine learning classifiers.
 * - Active default: LocalUrlRiskClassifier v2.1.0-int8-lr (<0.1ms, Int8 quantized LR, SHA-256 verified).
 * - Strict respect for user AI opt-out (aiEnabled: false) and automatic fallback on model errors.
 */
import type { DomFeatures, RiskResult } from '../../types/schemas.js';
import { assessThreat } from '../heuristic/tier1.js';
import { LocalUrlRiskClassifier, type ModelIntegrityStatus } from './url-classifier.js';

export interface RiskModel {
  readonly version?: string;
  classify(url: string, features: DomFeatures): Promise<RiskResult>;
}

export interface ClassifyOptions {
  aiEnabled?: boolean;
}

export interface ModelHealthStatus {
  loaded: boolean;
  version: string;
  architecture: string;
  license: string;
  sha256: string;
  trainedAt: string;
  integrityStatus: ModelIntegrityStatus;
  featureCount: number;
  cacheEntries: number;
  artifactBytes: number;
}

export let activeRiskModel: RiskModel | null = new LocalUrlRiskClassifier();

export function setActiveRiskModel(model: RiskModel | null): void {
  activeRiskModel = model;
}

export function getActiveRiskModel(): RiskModel | null {
  return activeRiskModel;
}

/** Synchronously runs deterministic Tier-1 heuristics without ML inference. */
export function classify(url: string, domFeatures: DomFeatures): RiskResult {
  return assessThreat({ ...domFeatures, url });
}

/** Returns version, license, integrity state, and cache telemetry for the active model. */
export function getModelHealthStatus(): ModelHealthStatus {
  if (activeRiskModel instanceof LocalUrlRiskClassifier) {
    return { loaded: true, ...activeRiskModel.getModelMetadata() };
  }
  return {
    loaded: activeRiskModel !== null,
    version: activeRiskModel?.version ?? 'disabled',
    architecture: activeRiskModel ? 'Custom RiskModel' : 'Tier-1 Deterministic Only',
    license: 'MIT',
    sha256: '',
    trainedAt: '',
    integrityStatus: activeRiskModel ? 'pending' : 'unverified-crypto-unavailable',
    featureCount: 0,
    cacheEntries: 0,
    artifactBytes: 0
  };
}

/** Clears cached inference entries when settings or privacy mode change. */
export function clearMlInferenceCache(): void {
  if (activeRiskModel instanceof LocalUrlRiskClassifier) {
    activeRiskModel.clearCache();
  }
}

/**
 * Asynchronous ML-assisted classification with AI opt-out support and deterministic Tier-1 fallback.
 */
export async function classifyWithModel(
  url: string,
  domFeatures: DomFeatures,
  options?: ClassifyOptions
): Promise<RiskResult> {
  if (options?.aiEnabled === false) {
    return classify(url, domFeatures);
  }
  if (activeRiskModel !== null) {
    try {
      return await activeRiskModel.classify(url, domFeatures);
    } catch {
      // Model failure must never break protection: fall through to Tier 1.
    }
  }
  return classify(url, domFeatures);
}
