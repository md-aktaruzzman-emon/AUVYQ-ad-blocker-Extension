# AUVYQ Part 10.3 — ML Performance, Size & Footprint Report

All measurements collected directly after final `v2.1.0-int8-lr` build via [train-ml-model.mjs](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tools/train-ml-model.mjs) and `esbuild.mjs`.

## 1. Inference Latency Benchmark (`N = 5,000` Measured Extractions + Int8 Scorings)
*(Warmup: `250` unmeasured calls prior to timing loop)*

| Percentile / Stat | Measured Latency | Target Bar |
|---|---:|---|
| Mean Latency | **`0.0799 ms`** | `< 0.50 ms` |
| Median (`p50`) Latency | **`0.0511 ms`** | `< 0.50 ms` |
| **`p95` Latency** | **`0.3183 ms`** | `< 2.00 ms` (Unit test enforced) |
| `p99` Latency | **`0.3700 ms`** | `< 2.00 ms` |
| 50,000-Char ReDoS Stress Sweep (20 inputs) | `< 150 ms` total | `< 150 ms` |

## 2. Artifact Size & Bundle Footprint
Separated detailed per-category & error-case tables into offline [evaluation-report.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/data/ml/evaluation-report.json) while keeping runtime [model-artifact.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/model-artifact.json) compact:
- **`model-artifact.json` Runtime Size:** **`4,812 bytes`** (~`4.7 KB`), containing 20 Int8 weights, scalar `intercept`, `scale`, threshold, SHA-256 digest, and compact summary metrics.
- **`dist/sw.js` Service Worker Bundle:** **`418.7 kb`** (complete MV3 background runtime + heuristics + ML classifier + DNR engine; down well within MV3 cold-start tolerances).
- **`dist/offscreen.js` Bundle:** **`11.2 kb`**.
- **Runtime Memory Overhead:** Bounded static Float64/Int8 weight map (20 entries) + bounded LRU URL cache (max `100` scrubbed host+pathname entries, zero unbounded array growth).
- **Third-Party ML Dependencies:** **0** runtime npm packages (`onnxruntime-web`, TF.js, and heavy WASM bundles intentionally excluded).
