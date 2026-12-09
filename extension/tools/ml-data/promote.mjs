/*
 * Candidate-model promotion gate evaluator and safe rollback CLI.
 *
 *   node tools/ml-data/promote.mjs --id cand-1            evaluate promotion gates -> write promotion-decision.json
 *   node tools/ml-data/promote.mjs --id cand-1 --apply    promote candidate artifact to production ONLY if decision === PROMOTE
 *   node tools/ml-data/promote.mjs --rollback             restore frozen baseline v2.1.0-int8-lr to production
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  loadRuntime,
  extRoot,
  realWorldDir,
  candidatesDir,
  baselineDir,
  readJson,
  writeJson
} from './runtime.mjs';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : dflt;
};
const ROLLBACK = process.argv.includes('--rollback');
const APPLY = process.argv.includes('--apply');
const ID = arg('id', 'cand-1');

function toModelEvidence(evalData, variantKey, artifactPath, integrity, latencyP95Ms) {
  const artifact = readJson(artifactPath);
  const testVar = evalData.perSplit.test.variants[variantKey];
  const extVar = evalData.perSplit.external.variants[variantKey];
  const slices = {};
  for (const [sliceName, splitMap] of Object.entries(evalData.slices)) {
    const src = splitMap.test ?? splitMap.external;
    if (!src?.variants?.[variantKey]) continue;
    const v = src.variants[variantKey];
    slices[sliceName] = {
      n: src.n,
      negatives: v.fp + v.tn,
      fp: v.fp,
      recall: v.recall ?? undefined
    };
  }
  return {
    version: artifact.version,
    artifactBytes: fs.statSync(artifactPath).size,
    integrity,
    test: {
      fp: testVar.confusion.fp,
      negatives: testVar.negatives,
      recall: testVar.recall,
      f1: testVar.f1,
      brier: testVar.brier,
      ece: testVar.ece
    },
    external: {
      fp: extVar.confusion.fp,
      negatives: extVar.negatives,
      recall: extVar.recall,
      f1: extVar.f1,
      brier: extVar.brier,
      ece: extVar.ece
    },
    slices,
    latencyP95Ms
  };
}

const BENIGN_REGRESSION_PROBES = [
  'https://pineapple.com/recipes',
  'https://grapple.org/store',
  'https://chased.com/about',
  'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fmail.google.com'
];

function measureMaxBenignRegressionScore(rt, artifactPath) {
  const art = readJson(artifactPath);
  const cls = new rt.classifier.LocalUrlRiskClassifier(art);
  let maxScore = 0;
  for (const url of BENIGN_REGRESSION_PROBES) {
    const s = cls.scoreFeatures(cls.extractFeatures(url)).score;
    if (s > maxScore) maxScore = s;
  }
  return maxScore;
}

function measureLatencyP95(rt, artifactPath, urls) {
  const art = readJson(artifactPath);
  const cls = new rt.classifier.LocalUrlRiskClassifier(art);
  for (let i = 0; i < 150; i++) cls.scoreFeatures(cls.extractFeatures(urls[i % urls.length]));
  const runs = 2000;
  const times = [];
  for (let i = 0; i < runs; i++) {
    const u = urls[i % urls.length];
    const t0 = performance.now();
    cls.scoreFeatures(cls.extractFeatures(u));
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return Number(times[Math.floor(times.length * 0.95)].toFixed(4));
}

async function main() {
  const prodArtifactPath = path.join(extRoot, 'core', 'ml', 'model-artifact.json');
  const baseArtifactPath = path.join(baselineDir, 'model-artifact.json');

  if (ROLLBACK) {
    fs.copyFileSync(baseArtifactPath, prodArtifactPath);
    const restored = readJson(prodArtifactPath);
    console.log(JSON.stringify({ action: 'ROLLBACK', activeVersion: restored.version, sha256: restored.sha256 }, null, 2));
    return;
  }

  const rt = await loadRuntime();
  const candDir = path.join(candidatesDir, ID);
  const candArtifactPath = path.join(candDir, 'model-artifact.json');
  const lock = readJson(path.join(candDir, 'config.lock.json'));
  const evalData = readJson(path.join(candDir, 'evaluation.json'));
  const manifest = readJson(path.join(realWorldDir, 'manifest.json'));
  const testUrls = readJson(path.join(realWorldDir, 'dataset.local.json')).records
    .filter((r) => r.split === 'test')
    .slice(0, 200)
    .map((r) => r.url);

  // Verify reproducibility independently via --verify
  const verifyRun = spawnSync(process.execPath, [path.join(extRoot, 'tools', 'ml-data', 'train-candidate.mjs'), '--id', ID, '--verify'], {
    cwd: extRoot,
    encoding: 'utf8'
  });
  let reproducedHash = '';
  if (verifyRun.status === 0) {
    try {
      reproducedHash = JSON.parse(verifyRun.stdout.trim()).reproducedHash ?? JSON.parse(verifyRun.stdout.trim()).reproducibleHash ?? '';
    } catch {
      reproducedHash = '';
    }
  }

  const baseP95 = measureLatencyP95(rt, baseArtifactPath, testUrls);
  const candP95 = measureLatencyP95(rt, candArtifactPath, testUrls);

  const baselineEvidence = toModelEvidence(evalData, 'hybrid_baseline_currentT1', baseArtifactPath, evalData.integrity.baseline, baseP95);
  baselineEvidence.maxBenignRegressionScore = measureMaxBenignRegressionScore(rt, baseArtifactPath);
  const candidateEvidence = toModelEvidence(evalData, 'hybrid_candidate_currentT1', candArtifactPath, evalData.integrity.candidate, candP95);
  candidateEvidence.maxBenignRegressionScore = measureMaxBenignRegressionScore(rt, candArtifactPath);
  const datasetEvidence = {
    realDomainGroups: manifest.counts.realDomainGroups,
    domainOverlap: manifest.leakageAudit.domainOverlap,
    exactUrlOverlap: manifest.leakageAudit.exactUrlOverlap,
    nearDuplicatePairs: manifest.leakageAudit.nearDuplicatePairs,
    reproducibleHash: lock.reproducibleHash,
    reproducedHash,
    holdoutTouchedDuringTuning: Boolean(lock.holdoutTouchedDuringTuning)
  };

  const result = rt.promotion.evaluatePromotion(baselineEvidence, candidateEvidence, datasetEvidence);
  const report = {
    decidedAt: new Date().toISOString(),
    candidateId: ID,
    baselineVersion: baselineEvidence.version,
    candidateVersion: candidateEvidence.version,
    ...result,
    evidence: { baseline: baselineEvidence, candidate: candidateEvidence, dataset: datasetEvidence }
  };
  writeJson(path.join(candDir, 'promotion-decision.json'), report);

  if (APPLY) {
    if (result.decision !== 'PROMOTE') {
      console.error(`Refusing to apply candidate '${ID}': decision is REJECT.`);
      process.exitCode = 1;
    } else {
      fs.copyFileSync(candArtifactPath, prodArtifactPath);
      console.log(`Promoted candidate '${candidateEvidence.version}' to ${prodArtifactPath}`);
    }
  }

  console.log(JSON.stringify({ decision: result.decision, reasons: result.reasons, gates: result.gates }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
