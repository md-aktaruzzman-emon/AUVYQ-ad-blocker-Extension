# AUVYQ — AI Remaining Work & Documented Constraints

All planned extension features, model upgrades, privacy controls, and browser E2E checks are **complete** for Chromium MV3 `v0.4.0`. The items below document real environment boundaries and future optional enhancements cleanly:

1. **Web-Scale External Corpus Benchmarking (Data Constraint):**
   - Because this workspace builds offline without live external dataset downloads, `url-dataset.json` was expanded cleanly to **503** domain-grouped URLs (**490** unique registrable domain groups across 8 stratified evaluation categories) built from `top-domains.json`, `malicious-domains.json` (`CC0 / Abuse.ch`), and curated robustness/adversarial fixtures (see `docs/2026-modernization-audit/implementation/ai-ml-robustness/`).
   - Future releases with an authorized CI pipeline fetching full Tranco 1M benign snapshots (`>= 1,000` live web domains) and live CC0 PhishTank/OpenPhish streams can re-run `node extension/tools/train-ml-model.mjs` against expanded offline snapshots to widen long-tail gTLD coverage.
2. **Chromium Built-in Gemini Nano Hardware Requirement:**
   - `extension/core/ml/builtin-ai.ts` detects `LanguageModel.availability()` and `ai.languageModel`, verified via unit mocks and fallback paths. Actual Gemini Nano inference inside headless Playwright Chromium (`chromium-1254`) reports unavailable because model binaries require desktop Chrome flags/component download on supported hardware; AUVYQ automatically executes the verified deterministic explanation engine whenever Gemini Nano is absent or downloading.
3. **Cross-Browser Event Page / DNS Uncloaking (Part 11 — `DEFERRED_BY_USER`):**
   - True DNS CNAME record lookup (`browser.dns.resolve`) belongs to the deferred Firefox/WebExtension phase (`PART_11_DEFERRED_NOTES.md`) and was intentionally not started on Chrome MV3.
