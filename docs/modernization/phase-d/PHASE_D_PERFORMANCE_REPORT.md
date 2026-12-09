# AUVYQ Phase D — Build Footprint & Performance Report

**Date:** 2026-12-09  
**Baseline Comparison:** Phase C (`1,243,852` bytes) vs Phase D Final

---

## 1. Extension Package & Bundle Size Verification

| Artifact / Metric | Phase C Baseline | Phase D Final | Status |
| :--- | :--- | :--- | :--- |
| `dist/sw.js` | `455.8 kb` | **`469.2 kb`** | `+13.4 kb` for runtime threat-feed hydration, validated update routing, deduped threat logging, & AI cancellation/telemetry |
| `dist/offscreen.js` | `11.2 kb` | `11.2 kb` | Unchanged |
| Total `extension/dist/` Size | `1,243,852` bytes (~`1.24 MB`) | **`1,258,327` bytes** (~`1.26 MB`) | Well under `1.50 MB` Phase A limit (`validate-resources.mjs` passing) |
| Offline `extension/data/ml/` Corpora | `26` files (excluded from `dist/`) | `26` files (excluded from `dist/`) | Intact for offline ML workflows |

---

## 2. Runtime Efficiency & Background Behavior

- **Threat Lookup Complexity (`checkMaliciousIntelligence`):** $O(1)$ `Set.has` lookups over normalized host + `registrableDomain` across bundled baseline and active verified dynamic snapshot, zero external network calls during navigation checks.
- **Chromium Cosmetic DOM Stress Benchmark:** Re-verified live in headless Chromium (`tools/e2e-browser-qa.mjs`) across `1,500` pre-existing articles and `25` staggered mutation frames: **`112.8 ms`** elapsed, `25/25` dynamic nested ads collapsed, `0` false positives.
- **Built-in AI Concurrency & Resource Bounds:** `inFlightExplanations` single-flights concurrent requests for the same host/risk signature while `AbortController` + `session.destroy()` release Prompt API resources promptly on timeout or caller abort.
- **No Additional Polling:** Threat feed updates reuse the existing `ALARMS.updateCheck` (720-minute interval) without adding background timers.
