# AUVYQ Part 10.4 — Real-World ML Validation, Dataset Expansion & Threat Intelligence Summary

**Status:** **COMPLETE & VERIFIED FOR CHROMIUM MV3 `v0.4.0`** (`Part 11 Firefox/Cross-Browser remains DEFERRED_BY_USER`)

## Executive Summary
Part 10.4 replaced small synthetic-only validation with an independent, legally licensed **2,631-domain real-world validation corpus** (`3,719` total records), uncovered critical real-world failure modes in IDN handling and sub-threshold ML fusion, built a signed threat-feed validator with atomic rollback, and executed an objective 15-gate candidate promotion review:

1. **Real-World Corpus & Zero-Leakage Hygiene (`>= 1,000` Real Domains Achieved):**
   - Verified licences via browser inspection: MIT `Phishing.Database` (`1,200` apex domains), Tranco `GQ5JK` (`1,380` benign rank-sampled domains, locally cached & hashed in repo due to mixed upstream licences), and local-only OpenPhish Community holdout (`65` apex domains). Excluded URLhaus (Auth-Key / non-CC0 terms) and PhishTank (HTTP 403).
   - Enforced registrable-domain + brand-cluster splitting and automated near-duplicate quarantine (`33` groups quarantined), yielding **0 exact URL, 0 domain, and 0 same-class near-duplicate overlap**.
2. **Real-World Defects Found & Fixed in Production Code:**
   - **IDN False Positives Fixed ([idn.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/heuristic/idn.ts), [tier1.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/heuristic/tier1.ts), [features.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/features.ts)):** Replaced blanket `xn--` flagging with RFC 3492 decoding, script-mixing, confusable-skeleton matching, and decoded-IDN lexical extraction — dropping `test` IDN false positives from **100% (`17/17`) down to 5.88% (`1/17`)** and reducing `v2.1.0` hybrid `test` FPR **4.5x** (`9.78% -> 2.17%`).
   - **Compound Leet & IDN-Skeleton Typosquats Fixed ([tier1.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/heuristic/tier1.ts)):** Detected hyphen-token leet spoofs (`paypa1-resolution-help.net`), long-brand hyphen typosquats (`instagrram-support-appeal.net`), and decoded IDN skeletons (`xn--netfli-0ya.click`).
   - **Threshold-Gated Hybrid Fusion Fixed ([url-classifier.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/url-classifier.ts)):** Prevented sub-threshold ML probabilities from escalating benign predictions into `Medium Risk` flags (`150/150` eval parity).
3. **Signed Threat-Intel Validator & 15-Gate Promotion Discipline:**
   - Built [feed-validator.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/threat-intelligence/feed-validator.ts) enforcing monotonic versioning, TTL/age bounds, `top-domains.json` protection, SHA-256 + ECDSA P-256 verification, and atomic rollback.
   - Candidate `cand-1` (`v2.2.0-candidate-cand-1-int8-lr`) cleared 14 statistical gates (`test` FPR `0.72%`, Brier `0.2086`) **but failed the 15th safety guardrail (`regression-guard`: `chased.com/about` scored `91`)** due to `intercept = -1.1368` and `punycodeOrLookalike = +127`. Per strict promotion rules, `cand-1` was **REJECTED** and baseline **`v2.1.0-int8-lr`** was retained via verified `--rollback` (`p95 = 0.3842 ms`, `4,604 URLs/sec`).
4. **Full Verification:** **40/40 Vitest files (351/351 tests)**, **133/133 ad-coverage**, `tsc`/`eslint`/MV3 bundle validation (`dist/sw.js` `425.0kb`), and **Chromium E2E + WCAG 2.2 AA** all pass green.
