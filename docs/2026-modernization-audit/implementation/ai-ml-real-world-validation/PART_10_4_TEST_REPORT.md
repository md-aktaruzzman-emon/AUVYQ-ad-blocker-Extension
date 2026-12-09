# AUVYQ Part 10.4 — Verification & Test Report

All checks executed on final repository state after all source edits (`2026-12-09`).

## 1. Automated Command Results
| Command / Suite | Coverage | Result |
|---|---|---|
| `node tools/ml-data/ingest.mjs` | Downloads Tranco `GQ5JK`, MIT `Phishing.Database`, local OpenPhish; deduplicates, caps (`<=3`), splits by domain/cluster, quarantines near-dups | **PASSED** (`2,631` real domains, `0` leakage) |
| `node tools/ml-data/train-candidate.mjs --id cand-1` & `--verify` | Monotonic LR candidate training on `train`/`val`, reproducible SHA-256 verification | **PASSED** (`4f82eb4f1ecf` verified bit-for-bit) |
| `node tools/ml-data/evaluate.mjs --candidate cand-1 --splits test,external --tier1-ref HEAD` | Single-use locked holdout comparison across 11 slices & 8 variants | **PASSED** (`150/150` fusion parity) |
| `node tools/ml-data/promote.mjs --id cand-1` & `--rollback` | 15-gate promotion check + safe baseline rollback verification | **PASSED** (`REJECT` on `regression-guard`; `v2.1.0-int8-lr` restored) |
| `node tools/ml-data/benchmark.mjs` | Init, SHA-256, sync p50/p95/p99, cache hit vs miss, throughput, heap | **PASSED** (`p95 = 0.3842 ms`, `4,604 URLs/sec`) |
| `npm --prefix extension run check` (`tsc --noEmit` + `eslint .` + `vitest run` + `esbuild.mjs` + `validate`) | Full extension TypeScript, ESLint, **40 Vitest files (351 tests)** including [part10-4-real-world-validation.test.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tests/part10-4-real-world-validation.test.ts), MV3 build (`dist/sw.js` `425.0kb`), & manifest/resource validation | **40 / 40 files passed, 351 / 351 tests passed**, `0` errors |
| `node extension/tools/ad-coverage-audit.mjs` | Local DOM ad-blocking audit + 22 legitimate controls | **133 / 133 blocked (`100%`)**, **`0` false positives** |
| `npm --prefix extension run test:e2e` | Chromium MV3 unpacked browser QA: Popup, Dashboard, `axe-core` WCAG 2.2 AA dark/light, mobile 375px layout, offscreen backup round-trip, consent opt-out, threat interstitial, element picker | **PASSED** (`exit 0`) |

## 2. Dedicated Part 10.4 Tests Covered (`extension/tests/part10-4-real-world-validation.test.ts`)
Verified 7 test blocks covering: dataset dedup & conflicting-label dropping, cluster splitting & near-duplicate quarantine (`auditLeakage`), committed `manifest.json` (`>= 1,000` real domains, `0` leakage) & frozen `v2.1.0` SHA-256 match, ECDSA P-256 signed threat-feed update + atomic rollback, IDN script/confusable/punycode & compound leet typosquat checks, calibration/Wilson/prevalence math + `PROMOTE` vs `REJECT` gates (including `maxBenignRegressionScore` guard), and privacy minimization + `aiEnabled: false` fallback.
