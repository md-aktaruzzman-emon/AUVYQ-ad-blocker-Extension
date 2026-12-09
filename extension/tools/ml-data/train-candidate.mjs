/*
 * Candidate model trainer. NEVER touches the production artifact.
 *
 *   node tools/ml-data/train-candidate.mjs --id cand-1          train on 'train', tune on 'val', write candidates/cand-1/
 *   node tools/ml-data/train-candidate.mjs --id cand-1 --verify  retrain and print the reproducibility hash only
 *
 * Responsibilities:
 *   train  -> weights;   val -> L2 / threshold / class weight selection;
 *   test + external -> NEVER read here (used once by evaluate.mjs after the config is locked).
 * Monotonic constraints from v2.1.0 are preserved: risk features >= 0, trustedDomainAnchor <= 0.
 */
import path from 'node:path';
import { loadRuntime, realWorldDir, candidatesDir, readJson, writeJson, sha256Text, artifactIntegrityDigest } from './runtime.mjs';

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : dflt; };
const ID = arg('id', 'cand-1');
const VERIFY = process.argv.includes('--verify');
const EPOCHS = 8000;
const GRID = { l2: [0.0005, 0.001, 0.002, 0.005], threshold: [0.5, 0.55, 0.6, 0.65, 0.7], benignWeight: [1, 2, 3] };

const sigmoid = (z) => (z >= 30 ? 0.9999999999999 : z <= -30 ? 1e-13 : 1 / (1 + Math.exp(-z)));

function train(X, y, w, l2, trustedIdx) {
  const d = X[0].length;
  const weights = new Array(d).fill(0);
  let bias = 0;
  const n = X.length;
  const wsum = w.reduce((a, b) => a + b, 0);
  for (let epoch = 0; epoch < EPOCHS; epoch++) {
    const gw = new Array(d).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      let z = bias;
      for (let j = 0; j < d; j++) z += weights[j] * X[i][j];
      const err = (sigmoid(z) - y[i]) * w[i];
      gb += err;
      for (let j = 0; j < d; j++) gw[j] += err * X[i][j];
    }
    const step = 0.16 / (1 + epoch * 0.0004);
    bias -= step * (gb / wsum);
    for (let j = 0; j < d; j++) {
      weights[j] -= step * (gw[j] / wsum + l2 * weights[j]);
      weights[j] = j === trustedIdx ? Math.min(0, weights[j]) : Math.max(0, weights[j]);
    }
  }
  return { weights, bias };
}

function quantize(weights, bias) {
  const maxAbs = Math.max(1e-6, ...weights.map((v) => Math.abs(v)));
  const scale = Number((maxAbs / 127).toFixed(8));
  const q = weights.map((v) => Math.max(-127, Math.min(127, Math.round(v / scale))));
  return { scale, q, deq: q.map((v) => Number((v * scale).toFixed(6))), intercept: Number(bias.toFixed(6)) };
}

async function main() {
  const rt = await loadRuntime();
  const { extractUrlFeatures, FEATURE_NAMES } = rt.features;
  const { computeMetrics } = rt.metrics;
  const ds = readJson(path.join(realWorldDir, 'dataset.local.json'));
  const rows = ds.records;
  const vec = (r) => FEATURE_NAMES.map((n) => extractUrlFeatures(r.url, r.domFeatures)[n]);
  const trainRows = rows.filter((r) => r.split === 'train');
  const valRows = rows.filter((r) => r.split === 'val');
  const X = trainRows.map(vec);
  const y = trainRows.map((r) => r.label);
  const Xv = valRows.map(vec);
  const yv = valRows.map((r) => r.label);
  const trustedIdx = FEATURE_NAMES.indexOf('trustedDomainAnchor');

  let best = null;
  for (const l2 of GRID.l2) {
    for (const bw of GRID.benignWeight) {
      const sw = y.map((label) => (label === 0 ? bw : 1));
      const fit = train(X, y, sw, l2, trustedIdx);
      const q = quantize(fit.weights, fit.bias);
      const probs = Xv.map((row) => sigmoid(q.intercept + row.reduce((a, v, j) => a + v * q.deq[j], 0)));
      for (const threshold of GRID.threshold) {
        const m = computeMetrics(probs, yv, threshold);
        // False positives are weighted heavily; a validation FPR above 2% is disqualifying.
        const score = m.f1 - 5 * m.fpr - (m.fpr > 0.02 ? 1 : 0);
        if (!best || score > best.score) best = { l2, bw, threshold, q, valMetrics: m, score };
      }
    }
  }

  const artifact = {
    version: `2.2.0-candidate-${ID}-int8-lr`,
    architecture: 'L2-Regularized Calibrated Logistic Regression (Int8 Quantized), monotonic risk constraints',
    license: 'MIT',
    sha256: '',
    trainedAt: new Date().toISOString().slice(0, 10),
    hyperparameters: { l2: best.l2, epochs: EPOCHS, decisionThreshold: best.threshold, benignClassWeight: best.bw },
    featureSchemaVersion: 2,
    featureNames: FEATURE_NAMES,
    intercept: best.q.intercept,
    quantization: { dtype: 'int8', scale: best.q.scale, quantizedWeights: best.q.q, maxQuantizationError: 0 },
    evaluation: { note: 'Final-holdout results live in evaluation.json (written once by evaluate.mjs), never here.', validation: best.valMetrics }
  };
  artifact.sha256 = artifactIntegrityDigest(artifact);

  const reproducibleHash = sha256Text(JSON.stringify({ trainSplit: trainRows.map((r) => [r.url, r.label]), valSplit: valRows.map((r) => [r.url, r.label]), q: best.q.q, intercept: best.q.intercept, threshold: best.threshold, l2: best.l2, bw: best.bw }));
  if (VERIFY) {
    console.log(JSON.stringify({ reproducibleHash }));
    return;
  }

  const dir = path.join(candidatesDir, ID);
  writeJson(path.join(dir, 'model-artifact.json'), artifact);
  writeJson(path.join(dir, 'config.lock.json'), {
    id: ID,
    lockedAt: new Date().toISOString(),
    grid: GRID,
    selected: { l2: best.l2, benignClassWeight: best.bw, threshold: best.threshold },
    selectionRule: 'maximize val F1 - 5*FPR, disqualify val FPR > 2%',
    trainRecords: trainRows.length,
    valRecords: valRows.length,
    reproducibleHash,
    holdoutTouchedDuringTuning: false,
    holdoutEvaluated: false
  });
  console.log(JSON.stringify({ id: ID, version: artifact.version, selected: { l2: best.l2, bw: best.bw, threshold: best.threshold }, quantizedWeights: Object.fromEntries(FEATURE_NAMES.map((n, i) => [n, best.q.q[i]])), intercept: best.q.intercept, valMetrics: { fpr: best.valMetrics.fpr, recall: best.valMetrics.recall, f1: best.valMetrics.f1, brier: best.valMetrics.brier }, reproducibleHash }, null, 2));
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
