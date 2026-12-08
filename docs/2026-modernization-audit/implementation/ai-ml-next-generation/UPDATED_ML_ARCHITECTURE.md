# AUVYQ — Updated ML Architecture (`v2.0.0-int8-lr`)

**Target Platform:** Chromium Manifest V3 Service Worker (`dist/sw.js` `411.7 kb`) & Extension UI Pages  
**Dependencies Added:** Zero runtime npm dependencies (`extension/package.json` runtime deps remain `0`)  

---

## 1. End-to-End Inference & Explanation Pipeline

```
Live Navigation / User Action (extension:// popup, dashboard, report)
  │
  ▼
extension/core/ml/privacy-minimizer.ts :: sanitizeUrlForInference(url, strictMode)
  ├─ Strips userinfo (@), #fragment, and sensitive query values (tokens, emails, secrets)
  │
  ▼
extension/core/ml/classify.ts :: classifyWithModel(url, domFeatures, { aiEnabled })
  ├─ If aiEnabled === false ──► Pure Deterministic Tier-1 (core/heuristic/tier1.ts)
  │
  └─ If aiEnabled === true  ──► LocalUrlRiskClassifier (v2.0.0-int8-lr)
       ├─ Lazy WebCrypto SHA-256 check on model-artifact.json
       │    └─ If corrupted ──► Automatic Fail-Closed Fallback to Tier-1
       ├─ Bounded LRU Inference Cache (512 minimized URL keys)
       ├─ Canonical 20-Feature Extraction (core/ml/features.ts)
       ├─ Int8 Dequantized Scoring + Sigmoid + Feature Attribution
       └─ Corroboration Guard (caps uncorroborated ML predictions <= 60; never auto-blocks)
  │
  ▼
extension/core/ml/builtin-ai.ts :: generateThreatExplanation(host, risk, { localLlmEnabled })
  ├─ Labels Evidence Provenance: Confirmed Threat Feed | Deterministic Heuristic | Local ML Estimate
  ├─ Optional Chrome Built-in AI (`LanguageModel` / `ai.languageModel`, 4s timeout, destroyed cleanly)
  └─ Instant Deterministic Template Fallback
```

## 2. Core AI/ML Module Inventory

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| Feature Schema | `extension/core/ml/features.ts` | Single canonical 20-feature extractor shared by `tools/train-ml-model.mjs` and runtime inference |
| Model Artifact | `extension/core/ml/model-artifact.json` | 3,809-byte Int8 quantized LR weights, hyperparameters, SHA-256 checksum, evaluation snapshot |
| Risk Classifier | `extension/core/ml/url-classifier.ts` | Schema validation, Int8 dequantization, lazy SHA-256 verification, LRU cache, corroboration |
| Model Seam | `extension/core/ml/classify.ts` | Opt-out gating (`aiEnabled`), health reporting (`getModelHealthStatus`), Tier-1 fallback |
| Privacy Minimizer | `extension/core/ml/privacy-minimizer.ts` | Query value scrubbing, credential/fragment stripping, bracketed origin normalization |
| Tracker Analyzer | `extension/core/ml/tracker-analyzer.ts` | DNR vs ML benchmark record, CNAME cloaking heuristic, `classifyTrackerDomain` explanations |
| Privacy Advisor | `extension/core/ml/privacy-advisor.ts` | `generateSmartRecommendations` from live settings, filter staleness, and tracker categories |
| FP Assistant | `extension/core/ml/false-positive-advisor.ts` | `analyzePotentialFalsePositives` across custom rules, paused sites, and auth/CDN patterns |
| Built-in AI Bridge | `extension/core/ml/builtin-ai.ts` | Chrome 138+ `LanguageModel` + legacy Prompt API detection, evidence tagging, deterministic templates |
