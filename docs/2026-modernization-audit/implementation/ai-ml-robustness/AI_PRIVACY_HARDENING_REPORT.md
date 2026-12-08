# AUVYQ Part 10.3 — AI Privacy & Data Minimization Hardening Report

## 1. Local-Only Inference & Network Isolation
- **Zero External ML/LLM Requests:** URL scoring ([classify.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/classify.ts)), tracker classification ([tracker-analyzer.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/tracker-analyzer.ts)), privacy/FP advisors, and Built-in AI explanations ([builtin-ai.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/builtin-ai.ts)) execute strictly locally on-device with zero remote telemetry endpoints.
- **User AI Opt-Out (`aiSettings`):** Setting `aiEnabled: false` bypasses ML scoring while preserving deterministic Tier-1 heuristic/threat protection; `localLlmEnabled: false` disables Chrome `LanguageModel` prompts while keeping deterministic threat explanations active (verified across Vitest and Playwright E2E `#ai-enabled-switch`).

## 2. Hardened URL Sanitization (`extension/core/ml/privacy-minimizer.ts`)
Upgraded `sanitizeUrlForInference(rawUrl, strictMode)` with defense-in-depth scrubbing:
- **Scheme Allowlist:** Rejects non-HTTP(S) schemes (`javascript:`, `data:`, `chrome:`) by returning empty `safeUrl` (`redactedParamCount: 0`, `redactedPathSegments: 0`).
- **Path PII & Secret Segment Scrubbing (`scrubPathname`):** Redacts embedded secrets across URL path segments before returning `safeUrl` or telemetry:
  - Email addresses -> `[email]`
  - JWTs (`eyJ...`) -> `[jwt]`
  - UUIDs -> `[uuid]`
  - Prefixed tokens (`sk_live_`, `ghp_`, `xoxb-`, `AIza`) & long hex/base64 reset tokens -> `[token]`
- **Credentials, Fragments & Query Stripping:** Strips username/password credentials (`https://user:pass@...`), strips hash fragments (`#...`), and scrubs query tokens (`token`, `code`, `email`, etc.) while keeping `redactedParamCount` and `redactedPathSegments` counters accurate.
- **RPC Hardening (`ANALYZE_URL_INTELLIGENCE`):** [handlers-security.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/platform-chrome/rpc/handlers-security.ts) extracts structural features securely in memory, then discards raw input and returns strictly `minimized.safeUrl`, total redacted counts (`redactedParamCount + redactedPathSegments`), and `redactedPathSegments`.
- **Prompt Data Minimization:** `builtin-ai.ts` passes strictly domain/reason metadata (`hostname`, numeric score, summary categories) — never full browsing URLs, cookies, form inputs, or query tokens.
