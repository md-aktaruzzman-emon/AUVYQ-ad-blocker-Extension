/*
 * Candidate-model promotion gates. A candidate replaces the baseline only if EVERY gate passes.
 * Pure logic so it can be unit-tested; the CLI in tools/ml-data/promote.mjs only supplies evidence.
 */
export interface SliceStat {
  n: number;
  negatives: number;
  fp: number;
  recall?: number;
}

export interface ModelEvidence {
  version: string;
  artifactBytes: number;
  integrity: 'verified' | 'corrupted' | 'pending' | 'unverified-crypto-unavailable';
  /** Hybrid (production) decision metrics on the frozen final holdout and the external holdout. */
  test: { fp: number; negatives: number; recall: number; f1: number; brier: number; ece: number };
  external: { fp: number; negatives: number; recall: number; f1: number; brier: number; ece: number };
  slices: Record<string, SliceStat>;
  latencyP95Ms: number;
  /** Optional max risk score across dictionary-word & OAuth benign regression probes (must stay <= 20). */
  maxBenignRegressionScore?: number;
}

export interface DatasetEvidence {
  realDomainGroups: number;
  domainOverlap: number;
  exactUrlOverlap: number;
  nearDuplicatePairs: number;
  /** Hash of dataset + training config; must equal the hash from an independent re-run. */
  reproducibleHash: string;
  reproducedHash: string;
  holdoutTouchedDuringTuning: boolean;
}

export interface PromotionPolicy {
  minRealDomainGroups: number;
  maxFpr: number;
  maxLatencyP95Ms: number;
  maxLatencyRatio: number;
  maxBrierRegression: number;
  maxEceRegression: number;
  maxRecallRegression: number;
  minMeaningfulGain: number;
  protectedSlices: string[];
  maxBenignRegressionScore: number;
}

export const DEFAULT_POLICY: PromotionPolicy = {
  minRealDomainGroups: 1000,
  maxFpr: 0.02,
  maxLatencyP95Ms: 2,
  maxLatencyRatio: 2.5,
  maxBrierRegression: 0.005,
  maxEceRegression: 0.02,
  maxRecallRegression: 0.02,
  minMeaningfulGain: 0.02,
  protectedSlices: ['oauth_saas', 'ecommerce', 'financial', 'popular_benign', 'nonpopular_benign', 'idn_benign'],
  maxBenignRegressionScore: 20
};

export interface GateResult {
  gate: string;
  pass: boolean;
  detail: string;
}

export interface PromotionDecision {
  decision: 'PROMOTE' | 'REJECT';
  gates: GateResult[];
  reasons: string[];
}

const fpr = (fp: number, neg: number): number => (neg > 0 ? fp / neg : 0);

export function evaluatePromotion(
  baseline: ModelEvidence,
  candidate: ModelEvidence,
  data: DatasetEvidence,
  policy: PromotionPolicy = DEFAULT_POLICY
): PromotionDecision {
  const gates: GateResult[] = [];
  const add = (gate: string, pass: boolean, detail: string): void => {
    gates.push({ gate, pass, detail });
  };

  add(
    'dataset-size',
    data.realDomainGroups >= policy.minRealDomainGroups,
    `${data.realDomainGroups} real domain groups (minimum ${policy.minRealDomainGroups})`
  );
  add(
    'no-leakage',
    data.domainOverlap === 0 && data.exactUrlOverlap === 0 && data.nearDuplicatePairs === 0,
    `domain overlap ${data.domainOverlap}, exact URL overlap ${data.exactUrlOverlap}, near-duplicate pairs ${data.nearDuplicatePairs}`
  );
  add('holdout-discipline', !data.holdoutTouchedDuringTuning, data.holdoutTouchedDuringTuning ? 'holdout used while tuning' : 'holdout untouched during tuning');
  add(
    'reproducible',
    data.reproducibleHash.length > 0 && data.reproducibleHash === data.reproducedHash,
    `hash ${data.reproducibleHash.slice(0, 12) || 'missing'} vs re-run ${data.reproducedHash.slice(0, 12) || 'missing'}`
  );
  add('artifact-integrity', candidate.integrity === 'verified', `integrity status: ${candidate.integrity}`);

  for (const name of ['test', 'external'] as const) {
    const b = baseline[name];
    const c = candidate[name];
    const cf = fpr(c.fp, c.negatives);
    const bf = fpr(b.fp, b.negatives);
    add(`fpr-${name}`, cf <= policy.maxFpr && cf <= bf + 1e-9, `candidate FPR ${cf.toFixed(4)} (${c.fp}/${c.negatives}) vs baseline ${bf.toFixed(4)} (${b.fp}/${b.negatives}), cap ${policy.maxFpr}`);
    add(`recall-${name}`, c.recall >= b.recall - policy.maxRecallRegression, `candidate recall ${c.recall} vs baseline ${b.recall}`);
    add(`calibration-${name}`, c.brier <= b.brier + policy.maxBrierRegression && c.ece <= b.ece + policy.maxEceRegression, `Brier ${c.brier} vs ${b.brier}, ECE ${c.ece} vs ${b.ece}`);
  }

  const regressed: string[] = [];
  for (const slice of policy.protectedSlices) {
    const b = baseline.slices[slice];
    const c = candidate.slices[slice];
    if (!b || !c) continue;
    if (c.fp > b.fp) regressed.push(`${slice} (${b.fp} -> ${c.fp} false positives)`);
  }
  add('protected-slices', regressed.length === 0, regressed.length === 0 ? 'no extra false positives on protected slices' : regressed.join('; '));
  if (candidate.maxBenignRegressionScore !== undefined) {
    add(
      'regression-guard',
      candidate.maxBenignRegressionScore <= policy.maxBenignRegressionScore,
      `max benign regression probe score ${candidate.maxBenignRegressionScore} (limit <= ${policy.maxBenignRegressionScore})`
    );
  }

  add(
    'latency',
    candidate.latencyP95Ms <= policy.maxLatencyP95Ms && candidate.latencyP95Ms <= baseline.latencyP95Ms * policy.maxLatencyRatio,
    `p95 ${candidate.latencyP95Ms} ms vs baseline ${baseline.latencyP95Ms} ms`
  );

  const gain = (['test', 'external'] as const).some((k) => {
    const b = baseline[k];
    const c = candidate[k];
    return c.f1 - b.f1 >= policy.minMeaningfulGain || c.recall - b.recall >= policy.minMeaningfulGain;
  });
  add('measurable-benefit', gain, gain ? 'F1 or recall improved by the required margin on a holdout' : `no holdout showed a >= ${policy.minMeaningfulGain} F1/recall gain`);

  const failed = gates.filter((g) => !g.pass);
  return {
    decision: failed.length === 0 ? 'PROMOTE' : 'REJECT',
    gates,
    reasons: failed.map((g) => `${g.gate}: ${g.detail}`)
  };
}
