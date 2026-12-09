/*
 * Offline evaluation metrics shared by training tools and tests (never imported by the service worker).
 * All functions are pure and deterministic given a seed.
 */
export type Label = 0 | 1;

export interface Confusion {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
}

export interface BinaryMetrics {
  samples: number;
  positives: number;
  negatives: number;
  confusion: Confusion;
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  fpr: number;
  fnr: number;
  rocAuc: number | null;
  prAuc: number | null;
  brier: number;
  ece: number;
}

export function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const round = (v: number, d = 4): number => Number(v.toFixed(d));

export function rocAuc(scores: number[], labels: Label[]): number | null {
  const pos: number[] = [];
  const neg: number[] = [];
  scores.forEach((s, i) => (labels[i] === 1 ? pos : neg).push(s));
  if (pos.length === 0 || neg.length === 0) return null;
  let wins = 0;
  for (const p of pos) {
    for (const n of neg) wins += p > n ? 1 : p === n ? 0.5 : 0;
  }
  return round(wins / (pos.length * neg.length));
}

/** Average precision (step-wise PR-AUC). */
export function prAuc(scores: number[], labels: Label[]): number | null {
  const totalPos = labels.filter((l) => l === 1).length;
  if (totalPos === 0) return null;
  const order = scores.map((s, i) => ({ s, y: labels[i] })).sort((a, b) => b.s - a.s);
  let tp = 0;
  let fp = 0;
  let prevRecall = 0;
  let ap = 0;
  for (const item of order) {
    if (item.y === 1) tp += 1;
    else fp += 1;
    const recall = tp / totalPos;
    ap += (tp / (tp + fp)) * (recall - prevRecall);
    prevRecall = recall;
  }
  return round(ap);
}

export function computeMetrics(scores: number[], labels: Label[], threshold: number): BinaryMetrics {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let brierSum = 0;
  scores.forEach((s, i) => {
    const y = labels[i];
    brierSum += (s - y) ** 2;
    const pred = s >= threshold ? 1 : 0;
    if (y === 1 && pred === 1) tp += 1;
    else if (y === 0 && pred === 1) fp += 1;
    else if (y === 0) tn += 1;
    else fn += 1;
  });
  const n = scores.length;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  let ece = 0;
  for (let b = 0; b < 10; b++) {
    const lo = b / 10;
    const hi = (b + 1) / 10 + (b === 9 ? 0.0001 : 0);
    const idx: number[] = [];
    scores.forEach((s, i) => {
      if (s >= lo && s < hi) idx.push(i);
    });
    if (idx.length === 0) continue;
    const avgP = idx.reduce((a, k) => a + scores[k], 0) / idx.length;
    const avgY = idx.reduce((a, k) => a + labels[k], 0) / idx.length;
    ece += (idx.length / n) * Math.abs(avgP - avgY);
  }
  return {
    samples: n,
    positives: tp + fn,
    negatives: tn + fp,
    confusion: { tp, fp, tn, fn },
    accuracy: n > 0 ? round((tp + tn) / n) : 0,
    precision: round(precision),
    recall: round(recall),
    f1: precision + recall > 0 ? round((2 * precision * recall) / (precision + recall)) : 0,
    fpr: fp + tn > 0 ? round(fp / (fp + tn)) : 0,
    fnr: fn + tp > 0 ? round(fn / (fn + tp)) : 0,
    rocAuc: rocAuc(scores, labels),
    prAuc: prAuc(scores, labels),
    brier: n > 0 ? round(brierSum / n) : 0,
    ece: round(ece)
  };
}

/** Wilson score interval; stays informative when k = 0 (unlike the bootstrap). */
export function wilsonInterval(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [round(Math.max(0, centre - half)), round(Math.min(1, centre + half))];
}

export interface BootstrapIntervals {
  iterations: number;
  accuracy: [number, number];
  f1: [number, number];
  fpr: [number, number];
  recall: [number, number];
}

export function bootstrapIntervals(
  scores: number[],
  labels: Label[],
  threshold: number,
  iterations = 1000,
  seed = 7
): BootstrapIntervals {
  const rand = seededRng(seed);
  const n = scores.length;
  const acc: number[] = [];
  const f1: number[] = [];
  const fpr: number[] = [];
  const rec: number[] = [];
  for (let b = 0; b < iterations; b++) {
    const s: number[] = [];
    const y: Label[] = [];
    for (let i = 0; i < n; i++) {
      const k = Math.floor(rand() * n);
      s.push(scores[k]);
      y.push(labels[k]);
    }
    const m = computeMetrics(s, y, threshold);
    acc.push(m.accuracy);
    f1.push(m.f1);
    fpr.push(m.fpr);
    rec.push(m.recall);
  }
  const pair = (arr: number[]): [number, number] => {
    if (arr.length === 0) return [0, 0];
    const sorted = [...arr].sort((a, b) => a - b);
    return [sorted[Math.floor(sorted.length * 0.025)], sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.975))]];
  };
  return { iterations, accuracy: pair(acc), f1: pair(f1), fpr: pair(fpr), recall: pair(rec) };
}

/**
 * Precision expected if the same TPR/FPR applied at a realistic phishing prevalence.
 * Evaluation sets are roughly balanced, so raw precision overstates real-world precision.
 */
export function precisionAtPrevalence(recall: number, fpr: number, prevalence: number): number {
  const tp = recall * prevalence;
  const fp = fpr * (1 - prevalence);
  return tp + fp > 0 ? round(tp / (tp + fp)) : 1;
}
