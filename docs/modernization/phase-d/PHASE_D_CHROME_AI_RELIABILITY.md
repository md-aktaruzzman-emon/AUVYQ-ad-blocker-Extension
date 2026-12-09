# AUVYQ Phase D — Chrome Built-in AI (`LanguageModel`) Reliability Report

**Date:** 2026-12-09  
**Modified File:** `extension/core/ml/builtin-ai.ts`  
**Verification Basis:** Official `developer.chrome.com` Prompt API specification (`LanguageModel.availability()`, `LanguageModel.create({ signal, initialPrompts })`, `session.prompt(text, { signal })`, `session.destroy()`) verified in this session.

---

## 1. Official Chrome Built-in AI Lifecycle & Improvements

Before Phase D, `promptGeminiNanoForThreat()` used a plain `setTimeout` + `Promise.race` without passing an `AbortController` signal into `LanguageModel.create()` or `session.prompt()`, leaving timed-out Gemini Nano inference sessions running in memory until timeout cleanup.

Phase D upgrades [`core/ml/builtin-ai.ts`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/builtin-ai.ts):

1. **Real `AbortController` & Configurable Timeout:**
   - Typed `signal?: AbortSignal` cleanly on `LanguageModel.create` and `BuiltInAiSession.prompt`.
   - `generateThreatExplanation(host, risk, options)` accepts `{ forceFallback, localLlmEnabled, timeoutMs, signal }`.
   - Creates a linked `AbortController` that aborts immediately when either `timeoutMs` (clamped `10..15000ms`, default `4000ms`) elapses or an external caller `signal` aborts.
   - Passes `controller.signal` directly into both `LanguageModel.create({ initialPrompts, signal })` / legacy `ai.languageModel.create({ systemPrompt, signal })` AND `session.prompt(promptText, { signal })`.
2. **Scoped Session Cleanup & Single-Flight Deduplication:**
   - `inFlightExplanations` deduplicates concurrent identical non-aborted requests so duplicate UI calls share one active `LanguageModel` session instead of spawning competing instances or destroying an active session prematurely.
   - Always releases `session.destroy()` and clears timeout timers/event listeners inside `finally`.
3. **Safe Deterministic Fallback & Prompt Injection Fence:**
   - Falls back deterministically to `generateDeterministicExplanation()` whenever the API is unsupported, downloading/downloadable, disabled, timed out (`AbortError`), aborted externally, or blocked by `validateLlmExplanationOutput()` against unsafe prompt-injection safe overrides inside `<untrusted_url_metadata>`.
   - Note documented honestly: on legacy experimental `ai.canCreateTextSession` or older Chrome builds whose underlying `session.prompt` ignores `options.signal`, calling `session.destroy()` in `finally` releases the session cleanly alongside our `Promise.race` guard.
