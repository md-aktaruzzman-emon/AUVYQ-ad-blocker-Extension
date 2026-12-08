# AUVYQ — Intelligent Privacy & Data Minimization Report

## 1. Privacy Architecture Guarantees

1. **100% On-Device Inference:** Zero cloud endpoints, zero third-party LLM API keys, and zero external model telemetry requests exist across `extension/core/ml/` and `extension/platform-chrome/rpc/`.
2. **Strict Data Minimization (`extension/core/ml/privacy-minimizer.ts`):**
   - `sanitizeUrlForInference(rawUrl, strictMode)` strips URL userinfo (`username`/`password`), hash fragments (`#...`), and replaces sensitive query parameters (`token`, `access_token`, `id_token`, `code`, `state`, `nonce`, `session`, `email`, `password`, etc.) — or *all* query values when `ai.privacyStrictMode` is active — with `[redacted]` prior to URL inspection caching, response construction, or local prompt formatting.
   - `request-observer/observer.ts::recentTrackerCounts` records **only minimized hostnames** (bounded FIFO `<= 100` entries) in volatile SW memory — never full paths, query strings, or tab navigation history.
3. **Optional AI & Non-Destructive Controls (`settings.ai`):**
   - `ai.enabled` (`true` by default): When switched `false` in Dashboard Settings, `classifyWithModel()` bypasses `LocalUrlRiskClassifier` immediately and executes pure deterministic Tier-1 security heuristics; core DNR ad/tracker blocking and cookie cleanup continue unaffected.
   - `ai.localLlmEnabled` (`true` by default): Controls whether Chrome's local Built-in Prompt API is queried when `readily` available; when `false`, only deterministic templates run.
   - `ai.privacyStrictMode` (`true` by default): Forces query value redaction on every local AI evaluation.
4. **Zero Silent Mutations:** Smart Recommendations and False-Positive Diagnostics never alter `settings`, `perSite` exceptions, or custom rules automatically; changes occur solely upon explicit button click via `SET_SETTINGS`.
