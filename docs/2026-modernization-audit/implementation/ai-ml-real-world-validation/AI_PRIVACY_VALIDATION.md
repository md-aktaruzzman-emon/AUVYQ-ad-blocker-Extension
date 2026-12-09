# AUVYQ Part 10.4 — AI Privacy & Local-First Data Validation Report

## 1. Local-First Inference & Zero History Collection
- **100% On-Device Classification:** Verified across `v2.1.0-int8-lr`, `idn.ts`, `tier1.ts`, and `feed-validator.ts` — zero browsing URLs, domains, predictions, or cache telemetry are ever transmitted to external servers.
- **No Personal Browsing History Training:** Models train exclusively from offline licensed feeds (`top-domains.json`, MIT `Phishing.Database`, local Tranco snapshot) and curated fixtures (`train-ml-model.mjs` / `train-candidate.mjs`).
- **AI Opt-Out Invariant:** Verified both in unit tests ([part10-4-real-world-validation.test.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tests/part10-4-real-world-validation.test.ts) Test 7) and live Chromium (`#ai-enabled-switch`) that disabling AI bypasses ML scoring while keeping Tier-1 heuristics, DNR ad blocking (`815` rules, `133/133` audit), and privacy controls active.

## 2. Third-Party Feed Data Protection & URL Minimization
- **Raw Data Segregation:** Downloaded raw Tranco & OpenPhish artifacts reside solely under `.gitignore`d `extension/data/ml/real-world/raw/` and `*.local.json` and never enter Chrome `dist/`.
- **Sanitized Storage:** External OpenPhish local inspection artifacts pass through [privacy-minimizer.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/privacy-minimizer.ts) (`sanitizeUrlForInference(u, true)`), scrubbing credentials, hash fragments, path emails/JWTs/UUIDs/API keys, and sensitive query parameters before storage.
- **No Credentials or Private Signing Keys:** Only ECDSA P-256 public verification keys (`verify`) exist in extension code ([channel.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/update-channel/channel.ts)); tests synthesize ephemeral WebCrypto keypairs solely in RAM.
