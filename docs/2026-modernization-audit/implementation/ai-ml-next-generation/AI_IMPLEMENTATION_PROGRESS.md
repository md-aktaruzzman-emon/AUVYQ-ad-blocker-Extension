# AUVYQ — AI Implementation Progress

| ID | Work Item | Status | Evidence Artifact / File |
| :-: | :--- | :---: | :--- |
| AI-01 | Audit existing `classify.ts`, `url-classifier.ts`, `builtin-ai.ts`, `tracker-analyzer.ts` | **COMPLETED** | Verified 0 `.onnx` files; documented OAuth FP & orphaned UI gaps |
| AI-02 | Lock canonical feature contract (`20` features) | **COMPLETED** | `extension/core/ml/features.ts` |
| AI-03 | Build domain-grouped training/eval dataset (`309` URLs / `299` domains) | **COMPLETED** | `extension/data/ml/url-dataset.json`, `extension/tools/train-ml-model.mjs` |
| AI-04 | Train L2-regularized LR, Int8 quantize, SHA-256 sign artifact | **COMPLETED** | `extension/core/ml/model-artifact.json` (`2.0.0-int8-lr`) |
| AI-05 | Upgrade `LocalUrlRiskClassifier` with WebCrypto SHA-256 verify, LRU cache, Tier-1 fallback | **COMPLETED** | `extension/core/ml/url-classifier.ts`, `extension/core/ml/classify.ts` |
| AI-06 | Implement strict URL privacy minimizer | **COMPLETED** | `extension/core/ml/privacy-minimizer.ts` |
| AI-07 | Implement AI Privacy Advisor & Smart Filtering Recommendations | **COMPLETED** | `extension/core/ml/privacy-advisor.ts` |
| AI-08 | Implement Intelligent False-Positive Assistance | **COMPLETED** | `extension/core/ml/false-positive-advisor.ts` |
| AI-09 | Upgrade Tracker Analyzer & Built-in AI evidence provenance | **COMPLETED** | `extension/core/ml/tracker-analyzer.ts`, `extension/core/ml/builtin-ai.ts` |
| AI-10 | Add optional `settings.ai` controls, RPC overview handler & observer host summary | **COMPLETED** | `types/schemas.ts`, `core/storage/*`, `rpc/handlers-privacy.ts`, `handlers-security.ts`, `observer.ts` |
| AI-11 | Upgrade Dashboard UI (Threats, Activity Advisor, FP Assistant, AI Settings) & Site Report | **COMPLETED** | `ui/dashboard/dashboard.html`, `dashboard.js`, `panels/ai-intelligence.js`, `threats-cookies.js`, `site-report/report.js` |
| AI-12 | Add unit tests, E2E browser checks, and author 12 deliverable reports | **COMPLETED** | `tests/ai-nextgen.test.ts`, `tools/e2e-browser-qa.mjs`, `docs/.../ai-ml-next-generation/*.md` |
