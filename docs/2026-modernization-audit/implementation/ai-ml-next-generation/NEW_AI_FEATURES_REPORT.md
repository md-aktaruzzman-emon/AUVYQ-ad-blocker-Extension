# AUVYQ — New Intelligent AI Features Report

All implemented features are wired into live service worker RPC handlers (`GET_AI_STATUS`, `ANALYZE_URL_INTELLIGENCE`, `GET_AI_EXPLANATION`, `GET_AI_PRIVACY_ADVICE`, `GET_AI_INTELLIGENCE_OVERVIEW`) and extension UI components without modifying core DNR blocking independence.

| # | Feature | Module(s) & RPC | How It Works & Guardrails |
| :-: | :--- | :--- | :--- |
| 1 | **Upgraded Phishing & URL Classifier** | `core/ml/features.ts`, `url-classifier.ts`, `model-artifact.json` | 20 lexical/structural/authority/lookalike signals + Int8 LR + Tier-1 corroboration cap; excludes single weak signals from blocking |
| 2 | **AI-Powered Tracker Classification** | `core/ml/tracker-analyzer.ts`, `request-observer/observer.ts`, Activity UI | Classifies observed tracker hosts (`advertising`, `analytics`, `session_replay`, `social_tracking`, `fingerprinting`) with `Confirmed Rule` vs `CNAME Heuristic` vs `Statistical Estimate` explanations; DNR remains primary |
| 3 | **Website Risk Assessment Tiers** | `url-classifier.ts::resolveWebsiteRiskTier`, Dashboard Inspector, Site Report | Maps assessments to `Low Risk`, `Medium Risk`, `High Risk`, or `Unknown`, preserving ML confidence separation from verified Abuse.ch intel |
| 4 | **AI Privacy Advisor** | `core/ml/privacy-advisor.ts`, Activity panel (`#ai-recommendations-list`) | Audits module posture, cookie isolation, observed session-replay/FP exposure, and filter check age; suggests actions requiring explicit user click |
| 5 | **Explainable AI Security Assistant** | `core/ml/builtin-ai.ts`, Dashboard Inspector, Site Report | Tags outputs with `Confirmed Threat Feed`, `Deterministic Heuristic`, `Local ML Estimate`, or `Clean Assessment` |
| 6 | **Intelligent False-Positive Assistant** | `core/ml/false-positive-advisor.ts`, Custom Rules panel (`#ai-fp-diagnostics-list`) | Audits custom rules (`div`, `.container`, `<5` char network rules, auth/captcha/payment hosts) and paused domains; never auto-disables protection |
| 7 | **Smart Filtering Recommendations** | `core/ml/privacy-advisor.ts`, Activity UI Apply buttons | Recommends enabling Fingerprint Shields or Annoyances/Consent Auto-Decline based on real intercepted tracking data via explicit user consent (`SET_SETTINGS`) |
| 8 | **Local Chrome Prompt API Explanations** | `core/ml/builtin-ai.ts`, Settings AI switches | Probes Chrome 138+ `LanguageModel` & `ai.languageModel`, respects `ai.localLlmEnabled`, enforces 4s timeout + `session.destroy()` cleanup, falls back deterministically |
