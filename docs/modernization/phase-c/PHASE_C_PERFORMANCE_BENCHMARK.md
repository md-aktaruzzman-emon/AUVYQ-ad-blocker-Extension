# AUVYQ Phase C — Cosmetic & Extension Performance Benchmark

**Date:** 2026-12-09  
**Target:** `extension/content/cosmetic-injector.js` & Production Package (`extension/dist/`)

---

## 1. Before vs After Benchmark — `cosmetic-injector.js` (`MutationObserver` & Initial Scan)

| Metric | Measurement Harness | Pre-Phase-C (Observed TDD RED) | Post-Phase-C (Observed GREEN) | Measured Delta |
| :--- | :--- | :--- | :--- | :--- |
| Full-document `document.querySelectorAll()` calls on initial boot | `tests/phase-c-cosmetic-perf.test.ts` (`vm` DOM simulation) | `100` separate single-selector full-document scans (failed `<= 12` assertion at `100`) | Bounded chunked queries (`<= 12` assertions satisfied; `6` combined 25-selector chunks for `127` active selectors) | **>= 88% reduction** in initial `document.querySelectorAll` calls |
| Full-document `document.querySelectorAll()` calls during `MutationObserver` bursts | `tests/phase-c-cosmetic-perf.test.ts` (`2,000` seeded article nodes + `40` staggered mixed mutation batches) | Triggered full-DOM `reportIfChanged` sweeps (up to `100` calls per 1.5s active window) | **`0` full-document `document.querySelectorAll()` scans** | **100% elimination** of full-document mutation scans |
| Dynamic nested ad hiding correctness (`2,000` DOM nodes + `40` batches) | `tests/phase-c-cosmetic-perf.test.ts` | Checked only top-level `addedNodes` in JS collapse loop | `40/40` (`100%`) nested `.ad-banner` collapsed; `0/2040` legitimate nodes hidden | Nested subtree coverage fixed with `0` false positives |
| Live Chromium MV3 DOM stress benchmark (`1,500` articles + `25` dynamic mutation batches) | `tools/e2e-browser-qa.mjs` (`CHROMIUM_COSMETIC_BENCHMARK_MS`) | Not measured separately in Chromium pre-C | **`113.1 ms`** total elapsed across `1,500` seeded articles + `25` rAF/timeout mutation frames; **`25/25`** nested `.ad-banner` nodes hidden; `.legit-story` visible | Verified sub-120ms completion in real headless Chromium |

---

## 2. Production Bundle Size Check (Phase A Lean Build Preserved)

| Artifact | Phase B Baseline | Phase C Final | Limit / Target |
| :--- | :--- | :--- | :--- |
| `dist/sw.js` | `448.2 kb` | `455.8 kb` | Bounded SW single-file bundle (`+7.6 kb` for unified `core/cookie-classifier/classifier.ts` + `$important` priority & snapshot timing) |
| `dist/offscreen.js` | `11.2 kb` | `11.2 kb` | Unchanged |
| Total `extension/dist/` Size | `1,229,051` bytes | **`1,243,852` bytes** (~`1.24 MB`) | `< 1.50 MB` (`validate-resources.mjs` passing; all `26` files in `extension/data/ml/` excluded from `dist/` and preserved on disk) |
