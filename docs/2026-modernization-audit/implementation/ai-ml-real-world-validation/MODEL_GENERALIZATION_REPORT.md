# AUVYQ Part 10.4 — Model Generalization & Feature Robustness Report

## 1. Real-World Generalization Discovery (Curated vs. Wild Apex Domains)
Testing `v2.1.0-int8-lr` on the **2,631-domain real-world validation/test/external corpus** exposed a sharp generalization gap hidden by small synthetic corpora:
- On curated multi-signal phishing URLs, `v2.1.0-int8-lr` scored **`98.73%`** accuracy.
- On unseen **real apex phishing domains (`https://domain/` from Phishing.Database / OpenPhish)** paired with long-tail Tranco websites, `ml_baseline` scored **`49.30%` accuracy / `12.33%` recall** (`test`) and **`4.69%` recall** (`external`).
- **Why?** Real phishing hosts like compromised SMB domains (`serpgold.com`, `briteviewrestorations.com`) lack `/login` paths or brand keywords on the bare apex hostname. Expecting any stateless lexical URL model to classify bare compromised domains without DNS/age/feed lookups would require unacceptable benign false-positive rates (`10%+` on `nonpopular_benign`).

## 2. Production Feature & Fusion Fixes Discovered
1. **Decoded Punycode Lexical Features ([features.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/features.ts)):** Decoding `xn--` labels before computing `digitRatio`, `consonantRatio`, `hyphenCount`, and `domainEntropy` eliminated RFC 3492 bootstring artifacts that previously misclassified clean Tranco IDNs as high-entropy/digit DGA domains.
2. **Threshold-Respecting Hybrid Fusion ([url-classifier.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/url-classifier.ts)):** Fixed a structural bug where `classify()` and `evaluate.mjs` allowed ML probabilities *below* `modelArtifact.hyperparameters.decisionThreshold` (e.g., `p = 0.55` when threshold was `0.70`) to escalate into `Medium Risk` warnings (`score >= 40`). Capping sub-threshold ML contributions at `<= 34` reduced `cand-1` hybrid validation FPs from **24 down to 1 (`0.47%` FPR)** and brought `fusionConsistency` to **150/150 (100%)**.
3. **Preserved Monotonic Weights:** `cand-1` preserved non-negative risk weights (`urlLength: 0`, `pathLength: 0`, `subdomainCount: 0`, `hyphenCount: 0`, `punycodeOrLookalike: +127`, `riskyTld: +67`, `brandImpersonation: +55`, `trustedDomainAnchor: -76`), immune to length-padding evasion.

## 3. Identified Feature Shortcut in `cand-1` (Why It Was Rejected)
Training `cand-1` heavily on 510 generated single-edit typosquats + 62 homoglyphs with class weight `benignWeight: 2` shifted `intercept` to **`-1.1368`** (`24%` prior floor) and pushed `punycodeOrLookalike` to **`+127`**. While statistical FPR on `nonpopular_benign` remained low (`0.72%`), it caused a severe regression on dictionary-word 1-edit hosts like **`https://chased.com/about` -> score `91` (`High Risk`)** and **`pineapple.com` -> score `26`** (`> 20` guardrail). Catching that shortcut before promotion prevented a user-facing false-positive regression.
