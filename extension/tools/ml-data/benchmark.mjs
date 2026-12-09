/*
 * Reproducible ML performance, initialization, cache-effectiveness, throughput, and memory benchmark.
 * Never edits or mutates model artifacts; writes telemetry to extension/data/ml/real-world/perf-benchmark.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadRuntime, extRoot, realWorldDir, candidatesDir, baselineDir, readJson, writeJson } from './runtime.mjs';

function stats(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    samples: s.length,
    meanMs: Number((sum / s.length).toFixed(4)),
    p50Ms: Number(s[Math.floor(s.length * 0.5)].toFixed(4)),
    p95Ms: Number(s[Math.floor(s.length * 0.95)].toFixed(4)),
    p99Ms: Number(s[Math.floor(s.length * 0.99)].toFixed(4))
  };
}

async function benchModel(rt, artifactPath, urls, label) {
  const heapBefore = process.memoryUsage().heapUsed;
  const art = readJson(artifactPath);
  const tInit0 = performance.now();
  const cls = new rt.classifier.LocalUrlRiskClassifier(art);
  await cls.verifyModelIntegrity();
  const initMs = Number((performance.now() - tInit0).toFixed(4));
  const heapAfter = process.memoryUsage().heapUsed;

  for (let i = 0; i < 200; i++) cls.scoreFeatures(cls.extractFeatures(urls[i % urls.length]));

  const coldTimes = [];
  for (let i = 0; i < 2000; i++) {
    const u = urls[i % urls.length];
    const t0 = performance.now();
    cls.scoreFeatures(cls.extractFeatures(u));
    coldTimes.push(performance.now() - t0);
  }
  const cold = stats(coldTimes);

  // Measure async full hybrid path (miss vs warm cache hit) on 150 distinct test URLs
  cls.clearCache();
  const sample = urls.slice(0, 100);
  const missTimes = [];
  for (const u of sample) {
    const h = rt.dataset.canonicalizeUrl(u)?.host ?? 'example.org';
    const t0 = performance.now();
    await cls.classify(u, { hostname: h, url: u });
    missTimes.push(performance.now() - t0);
  }
  const hitTimes = [];
  for (const u of sample) {
    const h = rt.dataset.canonicalizeUrl(u)?.host ?? 'example.org';
    const t0 = performance.now();
    await cls.classify(u, { hostname: h, url: u });
    hitTimes.push(performance.now() - t0);
  }

  return {
    label,
    version: art.version,
    artifactBytes: fs.statSync(artifactPath).size,
    initAndVerifyMs: initMs,
    heapDeltaBytes: Math.max(0, heapAfter - heapBefore),
    syncExtractAndScore: cold,
    throughputUrlsPerSec: Math.round(1000 / Math.max(0.0001, cold.meanMs)),
    asyncHybridCacheMiss: stats(missTimes),
    asyncHybridCacheHit: stats(hitTimes),
    cacheSizeAfter100: cls.getCacheSize()
  };
}

async function main() {
  const rt = await loadRuntime();
  const urls = readJson(path.join(realWorldDir, 'dataset.local.json')).records
    .filter((r) => r.split === 'test')
    .map((r) => r.url);

  const baselinePath = path.join(baselineDir, 'model-artifact.json');
  const candPath = path.join(candidatesDir, 'cand-1', 'model-artifact.json');
  const prodPath = path.join(extRoot, 'core', 'ml', 'model-artifact.json');

  const results = {
    measuredAt: new Date().toISOString(),
    nodeVersion: process.version,
    testUrlPoolSize: urls.length,
    baseline: await benchModel(rt, baselinePath, urls, 'baseline-v2.1.0'),
    candidate: fs.existsSync(candPath) ? await benchModel(rt, candPath, urls, 'candidate-cand-1') : null,
    productionActive: await benchModel(rt, prodPath, urls, 'production-active')
  };
  writeJson(path.join(realWorldDir, 'perf-benchmark.json'), results);
  console.log(JSON.stringify(results, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
