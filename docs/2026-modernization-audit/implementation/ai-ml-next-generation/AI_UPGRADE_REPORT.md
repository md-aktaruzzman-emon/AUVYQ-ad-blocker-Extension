# AUVYQ — Next-Generation AI/ML Upgrade Report

**Document ID:** `AUV-ML-NEXTGEN-UPGRADE`  
**Extension Version:** `0.4.0`  
**Model Artifact Version:** `2.0.0-int8-lr`  
**Date:** December 8, 2026  

---

## 1. Executive Summary

This upgrade audits and modernizes AUVYQ's existing local AI/ML stack inside the Chrome Manifest V3 extension (`c:\z code emon\Extrention for crome\extension`) without introducing bloated WebAssembly binaries, CSP relaxations (`wasm-unsafe-eval`), or external cloud telemetry.

### Investigation Reality Check (Pre-Upgrade State)
1. **ONNX Status:** Repository inspection confirmed **0 `.onnx` model files** and **0 ONNX/TFJS dependencies** in `extension/package.json`.
2. **Active Pre-Upgrade Model:** `extension/core/ml/classify.ts` ran `LocalUrlRiskClassifier` (`version = '1.0.0-statistical-lr'`), a hand-written 17-feature logistic regression model (`MODEL_INTERCEPT = -4.5`, hard-coded static weights) in `extension/core/ml/url-classifier.ts`.
3. **Identified Gaps:**
   - Hand-guessed weights lacked reproducible train/val/test training, calibration, quantization, and integrity verification (`sha256`).
   - OAuth / SaaS challenge URLs (e.g. `accounts.google.com/v3/signin?...&state=...` with auth keywords + long query tokens) lacked authoritative host anchoring and query minimization, contributing to baseline false positives (`Baseline v1 Test FPR = 0.0313`).
   - Built-in `GET_AI_PRIVACY_ADVICE` was orphaned from the UI, observed tracker classifications from `tracker-analyzer.ts` were not surfaced in the Dashboard, there was no AI opt-out control in `Settings`, and raw URLs with query tokens were returned unmasked by `ANALYZE_URL_INTELLIGENCE`.

### Upgrade Highlights
- **Trained, Quantized, SHA-256 Verified Model (`v2.0.0-int8-lr`):** Trained via `extension/tools/train-ml-model.mjs` using domain-grouped splits (309 curated URLs across 299 unique registrable domains) and compiled directly against the canonical `extension/core/ml/features.ts` extractor (0 train-serve skew). Exported as a `3,809`-byte Int8-quantized JSON artifact (`extension/core/ml/model-artifact.json`).
- **Held-Out Test Gains:** On the held-out `test` split (`48` URLs), Int8 model `v2.0.0-int8-lr` achieved `1.000` Accuracy (`16` TP, `0` FP, `32` TN, `0` FN), improving over Baseline `v1.0.0` (`0.9792` Accuracy, `1` FP, `0.0313` FPR), with `0.0` OAuth Challenge FPR and `p95 = 0.2579 ms` latency.
- **Privacy-First Controls & Minimization:** Added `extension/core/ml/privacy-minimizer.ts`, `settings.ai` (`enabled`, `localLlmEnabled`, `privacyStrictMode`), bounded 512-entry LRU caching, and UI toggles in Dashboard Settings.
- **Six End-to-End Intelligent Capabilities Integrated:** Website Risk Tiers (`Low Risk`/`Medium Risk`/`High Risk`/`Unknown`), AI Tracker Classifier (`GET_AI_INTELLIGENCE_OVERVIEW`), Smart Privacy & Filter Recommendations (`privacy-advisor.ts`), False-Positive Assistant (`false-positive-advisor.ts`), Explainable Evidence Classification (`Confirmed Threat Feed` / `Deterministic Heuristic` / `Local ML Estimate`), and Site Privacy Report integration (`report.js`).
