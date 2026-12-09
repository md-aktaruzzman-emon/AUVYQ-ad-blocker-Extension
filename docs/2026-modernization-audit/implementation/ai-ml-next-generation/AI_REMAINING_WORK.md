# AUVYQ — AI Remaining Work & Documented Constraints

All planned extension features, model upgrades, privacy controls, and browser E2E checks are **complete** for Chromium MV3 `v0.4.0`. The items below document real environment boundaries and future optional enhancements cleanly:

1. **Real-World Evaluation Achieved (`>= 1,000` Real Domains), Multi-Snapshot Drift Pending:**
   - Part 10.4 ingested **2,631 distinct real registrable domain groups** (`1,374` benign Tranco `GQ5JK`, `1,200` MIT `Phishing.Database`, `65` local-only OpenPhish `external` holdout) with 0 cross-split leakage, fulfilling the `>= 1,000` domain evaluation milestone (`docs/2026-modernization-audit/implementation/ai-ml-real-world-validation/`).
   - Remaining data gaps: (a) raw `Phishing.Database` active entries supply bare apex domains lacking full deceptive URL paths, constraining string-only recall on compromised small-business hosts; (b) longitudinal multi-day time-based validation requires scheduled periodic snapshots of `ingest.mjs`; (c) future candidate retraining (`cand-2`) should rebalance dictionary-word negatives so `regression-guard` (`chased.com <= 20`) clears before promotion.
2. **Chromium Built-in Gemini Nano Hardware Requirement:**
   - `extension/core/ml/builtin-ai.ts` detects `LanguageModel.availability()` and `ai.languageModel`, verified via unit mocks and fallback paths. Actual Gemini Nano inference inside headless Playwright Chromium (`chromium-1254`) reports unavailable because model binaries require desktop Chrome flags/component download on supported hardware; AUVYQ automatically executes the verified deterministic explanation engine whenever Gemini Nano is absent or downloading.
3. **Cross-Browser Event Page / DNS Uncloaking (Part 11 — `DEFERRED_BY_USER`):**
   - True DNS CNAME record lookup (`browser.dns.resolve`) belongs to the deferred Firefox/WebExtension phase (`PART_11_DEFERRED_NOTES.md`) and was intentionally not started on Chrome MV3.
