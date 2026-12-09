# AUVYQ Part 10.4 — ML Performance, Cache & Footprint Benchmark

Measured across `N = 641` unseen `test` URLs using [benchmark.mjs](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tools/ml-data/benchmark.mjs) (`Node v24.19.0`) and saved to [perf-benchmark.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/data/ml/real-world/perf-benchmark.json).

## 1. Benchmark Comparison (`2,000` Sync Calls; `100` Async Cache Miss/Hit Calls)
| Metric | Retained `v2.1.0-int8-lr` (`production-active`) | Candidate `cand-1` (`v2.2.0-cand-1`) | Gate / Budget |
|---|---:|---:|---|
| Artifact File Size | **`4,812 bytes`** (`4.7 KB`) | `1,807 bytes` | `< 50 KB` |
| Service Worker Bundle (`dist/sw.js`) | **`425.0 kb`** (`dist/offscreen.js`: `11.2 kb`) | — | MV3 Cold-Start Budget |
| Init + SHA-256 Verify Time | **`0.832 ms`** (`1.506 ms` cold baseline) | `0.3565 ms` | `< 10 ms` |
| Heap Delta on Singleton Load | **`0 bytes`** | `32,016 bytes` | `< 5 MB` |
| Sync Extract+Score Mean | **`0.2172 ms`** | `0.2091 ms` | `< 0.50 ms` |
| Sync Extract+Score `p50` | **`0.2202 ms`** | `0.2166 ms` | `< 0.50 ms` |
| **Sync Extract+Score `p95`** | **`0.3842 ms`** | `0.3678 ms` | `< 2.00 ms` |
| Sync Extract+Score `p99` | **`0.5207 ms`** | `0.4575 ms` | `< 2.00 ms` |
| **Throughput** | **`4,604 URLs/sec`** | `4,782 URLs/sec` | High concurrency |
| Async Hybrid Cache Miss `mean` / `p95` | `0.4782 ms` / `0.8798 ms` | `0.4679 ms` / `0.8141 ms` | `< 2.00 ms` |
| **Async Hybrid Cache Hit `mean` / `p50`** | **`0.0073 ms` / `0.0038 ms`** (**65.5x speedup**) | `0.0057 ms` / `0.0044 ms` | Bounded LRU (`100` entries cached cleanly) |
