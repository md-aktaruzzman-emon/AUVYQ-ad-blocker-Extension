/*
 * Evaluates the frozen baseline (v2.1.0-int8-lr), an optional candidate, and the deterministic Tier-1 heuristics
 * under IDENTICAL conditions, and compares three approaches: heuristics-only, ML-only, hybrid.
 *
 *   node tools/ml-data/evaluate.mjs --splits val                       development analysis (safe to repeat)
 *   node tools/ml-data/evaluate.mjs --candidate cand-1 --splits test,external --tier1-ref <gitref>
 *       FINAL holdout run. Allowed ONCE per candidate (lock file); use --force only for documented re-runs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { loadRuntime, extRoot, realWorldDir, candidatesDir, baselineDir, readJson, writeJson } from './runtime.mjs';

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : dflt; };
const SPLITS = arg('splits', 'test,external').split(',');
const CAND = arg('candidate', null);
const T1_REF = arg('tier1-ref', null);
const FORCE = process.argv.includes('--force');
const FLAG = 0.4;
const BLOCK = 0.65;

const SLICES = {
  popular_benign: (r) => ['popular_benign', 'normal_benign'].includes(r.category),
  nonpopular_benign: (r) => ['nonpopular_benign', 'non_top_benign', 'external_benign'].includes(r.category),
  oauth_saas: (r) => r.category === 'oauth_saas',
  ecommerce: (r) => r.category === 'ecommerce',
  financial: (r) => r.category === 'financial',
  idn_benign: (r) => (r.tags ?? []).includes('idn') && r.label === 0,
  idn_all: (r) => (r.tags ?? []).includes('idn'),
  phishing_real: (r) => ['phishing_real', 'external_phishing'].includes(r.category),
  phishing_fixture: (r) => r.category === 'phishing_fixtures',
  typosquat: (r) => (r.category === 'typosquat' && !(r.tags ?? []).includes('subdomain-manipulation')) || r.category === 'typosquat_examples',
  subdomain_manipulation: (r) => (r.tags ?? []).includes('subdomain-manipulation'),
  homoglyph: (r) => ['homoglyph', 'homoglyph_examples'].includes(r.category),
  redirect_pattern: (r) => r.category === 'redirect_pattern',
  unusual_structure: (r) => r.category === 'suspicious_patterns'
};

async function loadFrozenTier1(ref) {
  const dir = path.join(extRoot, 'core', 'heuristic');
  const tmp = path.join(dir, '.tmp-tier1-frozen.ts');
  const out = path.join(extRoot, '.tmp-tier1-frozen.mjs');
  const show = spawnSync('git', ['show', `${ref}:extension/core/heuristic/tier1.ts`], { encoding: 'utf8', maxBuffer: 20_000_000 });
  if (show.status !== 0) throw new Error(`git show failed: ${show.stderr}`);
  fs.writeFileSync(tmp, show.stdout);
  try {
    await esbuild.build({ entryPoints: [tmp], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
    return await import(pathToFileURL(out).href);
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(out, { force: true });
  }
}

function fuse(t1, mlScore, mlProb, mlThreshold) {
  if (t1.threatType === 'confirmed') return t1.score;
  const mlFlagged = mlProb >= mlThreshold;
  const gated = mlFlagged ? mlScore : Math.min(34, mlScore);
  return t1.score < 20 && mlFlagged ? Math.min(60, gated) : Math.max(t1.score, gated);
}

function summarize(rt, scores, labels, threshold, blockThreshold) {
  const m = rt.metrics.computeMetrics(scores, labels, threshold);
  const ci = labels.length >= 20 ? rt.metrics.bootstrapIntervals(scores, labels, threshold, 500, 11) : null;
  const block = blockThreshold === null ? null : rt.metrics.computeMetrics(scores, labels, blockThreshold);
  const [fprLo, fprHi] = rt.metrics.wilsonInterval(m.confusion.fp, m.negatives);
  return {
    ...m,
    fprWilson95: [fprLo, fprHi],
    ci95: ci,
    precisionAtPrevalence: { 1: rt.metrics.precisionAtPrevalence(m.recall, m.fpr, 0.01), 10: rt.metrics.precisionAtPrevalence(m.recall, m.fpr, 0.1) },
    hardBlock: block ? { fp: block.confusion.fp, tp: block.confusion.tp, fn: block.confusion.fn, recall: block.recall, fpr: block.fpr } : null
  };
}

async function main() {
  const rt = await loadRuntime();
  const frozenT1 = T1_REF ? await loadFrozenTier1(T1_REF) : null;
  const holdout = SPLITS.some((s) => s === 'test' || s === 'external');
  let lock = null;
  let lockPath = null;
  if (holdout) {
    if (!CAND) throw new Error('Final holdout evaluation requires --candidate');
    lockPath = path.join(candidatesDir, CAND, 'config.lock.json');
    lock = readJson(lockPath);
    if (lock.holdoutEvaluated && !FORCE) throw new Error('Holdout already evaluated for this candidate (single-use). Use --force only for a documented re-run.');
  }

  const baselineArt = readJson(path.join(baselineDir, 'model-artifact.json'));
  const candArt = CAND ? readJson(path.join(candidatesDir, CAND, 'model-artifact.json')) : null;
  const clsBase = new rt.classifier.LocalUrlRiskClassifier(baselineArt);
  const clsCand = candArt ? new rt.classifier.LocalUrlRiskClassifier(candArt) : null;
  const integrity = { baseline: await clsBase.verifyModelIntegrity(), candidate: clsCand ? await clsCand.verifyModelIntegrity() : null };

  const all = readJson(path.join(realWorldDir, 'dataset.local.json')).records;
  const out = { generatedAt: new Date().toISOString(), splits: SPLITS, thresholds: { flag: FLAG, hardBlock: BLOCK, baselineML: baselineArt.hyperparameters.decisionThreshold, candidateML: candArt?.hyperparameters.decisionThreshold ?? null }, tier1Frozen: T1_REF, integrity, perSplit: {}, slices: {}, fusionConsistency: null };
  const errors = {};

  for (const split of SPLITS) {
    const recs = all.filter((r) => r.split === split);
    const labels = recs.map((r) => r.label);
    const rows = [];
    for (const r of recs) {
      const host = rt.dataset.canonicalizeUrl(r.url).host;
      const dom = r.domFeatures ?? { hostname: host, url: r.url };
      const t1cur = rt.tier1.assessThreat({ ...dom, url: r.url });
      const t1old = frozenT1 ? frozenT1.assessThreat({ ...dom, url: r.url }) : t1cur;
      const mb = clsBase.scoreFeatures(clsBase.extractFeatures(r.url, dom));
      const mc = clsCand ? clsCand.scoreFeatures(clsCand.extractFeatures(r.url, dom)) : null;
      rows.push({
        rec: r,
        tier1_frozen: t1old.score,
        tier1_current: t1cur.score,
        ml_baseline: mb.probability,
        ml_candidate: mc ? mc.probability : null,
        hybrid_baseline_frozenT1: fuse(t1old, mb.score, mb.probability, baselineArt.hyperparameters.decisionThreshold),
        hybrid_baseline_currentT1: fuse(t1cur, mb.score, mb.probability, baselineArt.hyperparameters.decisionThreshold),
        hybrid_candidate_currentT1: mc ? fuse(t1cur, mc.score, mc.probability, candArt.hyperparameters.decisionThreshold) : null,
        hybrid_candidate_frozenT1: mc ? fuse(t1old, mc.score, mc.probability, candArt.hyperparameters.decisionThreshold) : null
      });
    }

    if (split === SPLITS[0]) {
      let same = 0;
      const sample = recs.slice(0, 150);
      for (let i = 0; i < sample.length; i++) {
        const r = sample[i];
        const host = rt.dataset.canonicalizeUrl(r.url).host;
        const res = await clsBase.classify(r.url, r.domFeatures ?? { hostname: host, url: r.url });
        if (res.score === rows[i].hybrid_baseline_currentT1) same += 1;
      }
      out.fusionConsistency = { checked: sample.length, identical: same };
    }

    const variants = {
      tier1_frozen: { scores: (x) => x.tier1_frozen / 100, thr: FLAG, block: BLOCK },
      tier1_current: { scores: (x) => x.tier1_current / 100, thr: FLAG, block: BLOCK },
      ml_baseline: { scores: (x) => x.ml_baseline, thr: baselineArt.hyperparameters.decisionThreshold, block: null },
      hybrid_baseline_frozenT1: { scores: (x) => x.hybrid_baseline_frozenT1 / 100, thr: FLAG, block: BLOCK },
      hybrid_baseline_currentT1: { scores: (x) => x.hybrid_baseline_currentT1 / 100, thr: FLAG, block: BLOCK }
    };
    if (clsCand) {
      variants.ml_candidate = { scores: (x) => x.ml_candidate, thr: candArt.hyperparameters.decisionThreshold, block: null };
      variants.hybrid_candidate_currentT1 = { scores: (x) => x.hybrid_candidate_currentT1 / 100, thr: FLAG, block: BLOCK };
      variants.hybrid_candidate_frozenT1 = { scores: (x) => x.hybrid_candidate_frozenT1 / 100, thr: FLAG, block: BLOCK };
    }

    out.perSplit[split] = { records: recs.length, positives: labels.filter((l) => l === 1).length, variants: {} };
    for (const [name, v] of Object.entries(variants)) {
      const scores = rows.map(v.scores);
      out.perSplit[split].variants[name] = summarize(rt, scores, labels, v.thr, v.block);
      errors[`${split}:${name}`] = {
        falsePositives: rows.filter((x, i) => x.rec.label === 0 && scores[i] >= v.thr).map((x) => x.rec.url),
        falseNegatives: rows.filter((x, i) => x.rec.label === 1 && scores[i] < v.thr).map((x) => x.rec.url)
      };
    }

    for (const [slice, pred] of Object.entries(SLICES)) {
      const idx = rows.map((x, i) => (pred(x.rec) ? i : -1)).filter((i) => i >= 0);
      if (idx.length === 0) continue;
      out.slices[slice] ??= {};
      out.slices[slice][split] = { n: idx.length, positives: idx.filter((i) => labels[i] === 1).length, variants: {} };
      for (const [name, v] of Object.entries(variants)) {
        const scores = idx.map((i) => v.scores(rows[i]));
        const lab = idx.map((i) => labels[i]);
        const m = rt.metrics.computeMetrics(scores, lab, v.thr);
        const [, hi] = rt.metrics.wilsonInterval(m.confusion.fp, m.negatives);
        const hb = v.block === null ? null : rt.metrics.computeMetrics(scores, lab, v.block);
        out.slices[slice][split].variants[name] = { fp: m.confusion.fp, tn: m.confusion.tn, tp: m.confusion.tp, fn: m.confusion.fn, recall: m.positives ? m.recall : null, fpr: m.negatives ? m.fpr : null, fprUpper95: m.negatives ? hi : null, hardBlockFp: hb ? hb.confusion.fp : null, hardBlockTp: hb ? hb.confusion.tp : null };
      }
    }
  }

  if (holdout) {
    const dir = path.join(candidatesDir, CAND);
    writeJson(path.join(dir, 'evaluation.json'), out);
    fs.writeFileSync(path.join(dir, 'errors.local.json'), JSON.stringify(errors, null, 1));
    writeJson(lockPath, { ...lock, holdoutEvaluated: true, holdoutEvaluatedAt: new Date().toISOString() });
    console.log(`Final holdout evaluation written to candidates/${CAND}/evaluation.json`);
  } else {
    writeJson(path.join(realWorldDir, `dev-analysis-${SPLITS.join('+')}.json`), out);
    fs.writeFileSync(path.join(realWorldDir, `dev-analysis-${SPLITS.join('+')}.errors.local.json`), JSON.stringify(errors, null, 1));
    console.log(`Development analysis written (${SPLITS.join('+')}).`);
  }
  const brief = {};
  for (const [s, d] of Object.entries(out.perSplit)) {
    brief[s] = { records: d.records, positives: d.positives };
    for (const [n, v] of Object.entries(d.variants)) brief[s][n] = `acc ${v.accuracy} P ${v.precision} R ${v.recall} FPR ${v.fpr} (fp ${v.confusion.fp}/${v.negatives}) brier ${v.brier} auc ${v.rocAuc}`;
  }
  console.log(JSON.stringify({ integrity, fusionConsistency: out.fusionConsistency, brief }, null, 2));
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
