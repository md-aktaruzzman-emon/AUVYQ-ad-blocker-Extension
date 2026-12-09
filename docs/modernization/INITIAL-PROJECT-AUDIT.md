# AUVYQ — Comprehensive Current-Source Project Audit & Modernization Roadmap

**Date:** 2026-12-09  
**Target Platform:** Chrome Manifest V3 (`extension/`, Version `0.4.0`, Git baseline `209e5c2`)  
**Verification Basis:** Direct inspection of source files (`sw.ts`, `offscreen.ts`, `manifest.json`, `core/`, `platform-chrome/`, `content/`, `ui/`, `tools/`, `esbuild.mjs`, `vendor/`), static checks (`tsc --noEmit`, `tsc --noUnusedLocals --noUnusedParameters`, `eslint .`, `npm audit --json`, redacted secret scan), unit suite (`vitest run`), DOM audit (`ad-coverage-audit.mjs`), and Chromium Playwright + `axe-core` E2E (`test:e2e`).

---

## 1. Baseline Health & Automated Check Summary

| Check | Outcome | Observed Evidence |
| :--- | :--- | :--- |
| TypeScript (`npm run typecheck`) | PASS (0 errors) | Strict TS across `core/`, `platform-chrome/`, `sw.ts`, `offscreen.ts`, `tests/` |
| TypeScript Unused Audit (`--noUnusedLocals --noUnusedParameters`) | FAIL (`exit 2`, 35 items) | Unused imports/vars/params across 6 runtime TS files & 11 test files |
| ESLint (`npm run lint`) | PASS (0 errors) | Only lints `.js`/`.mjs` (`eslint.config.js`); enforces no `innerHTML`, `eval`, `Function` |
| Unit & Integration Suite (`npm test`) | PASS (`40/40` suites, `351/351` tests) | Covers parser, compiler, quota, crypto, MV3 hygiene, RPC security, ML robustness & 10.4 |
| Build & Manifest/Resource Validation (`npm run build && npm run validate`) | PASS (`dist/sw.js` `425.0kb`, `dist/offscreen.js` `11.2kb`) | Wait: **`dist/` total size is 48.57 MB (`48,572,967` bytes)** due to copied ML raw training corpora! |
| Ad Coverage Fixture (`tools/ad-coverage-audit.mjs`) | PASS (`133/133`, `0` FP) | Verified against local DOM fixture (`fixtures/ad-coverage-test.html`) |
| Chromium Playwright + `axe-core` E2E (`npm run test:e2e`) | PASS (`exit 0`) | Popup, 9 dashboard panels (dark/light WCAG 2.2 AA), offscreen vault, consent opt-out, picker `Esc`, warning interstitial |
| Dependency Audit (`npm audit --json`) | `9` dev advisories (`3` critical, `3` high, `3` moderate); **`0` prod runtime packages** | All 9 advisories sit in `devDependencies` (`vitest`, `vite`, `@vitest/mocker`, `tinypool`, `esbuild`, `cross-spawn`, `brace-expansion`, `source-map-js`) |
| Redacted Secret Scan (`secret-scan`) | CLEAN (`0` real credentials) | Hits only inside synthetic regex/redaction test strings (`privacy-minimizer.ts`, `ai-robustness.test.ts`, docs) |

---

## 2. Verification of Previous Audit Status (What Holds vs What Drifted/Remains)

Confirmed genuinely fixed in current source:
- **MAIN-world `window.__auvyq*` globals & DOM markers (`Part 2`):** Replaced with non-enumerable module-local/window property guards (`__shield_guard_init__`, `__dispatch_guard_init__`, `__cosmetic_guard_init__`) and zero `data-auvyq` attributes.
- **RPC Privilege Boundary (`Part 2`):** `isPrivilegedSender` in `platform-chrome/rpc/rpc.ts` checks `sender.id`, `sender.tab.url`, `sender.url`, and `sender.origin` fail-closed.
- **`innerHTML` / `eval()` / Private Signing Keys (`Part 2`):** Zero `innerHTML`, `outerHTML`, `eval()`, `new Function`, or private JWK `'d'` keys anywhere in runtime source (`channel.ts` contains only public P-256 `(x, y)` coordinates).
- **SW Decomposition (`Part 5`) & Offscreen Crypto (`Part 9`):** `sw.ts` is 178 lines, top-level listeners are synchronous, and PBKDF2/AES-GCM vault runs in `offscreen.ts`.
- **ML Architecture (`Parts 10.2–10.4`):** Honest Int8 Logistic Regression (`v2.1.0-int8-lr`, SHA-256 verified, 20 shared features, PII scrubbing via `privacy-minimizer.ts`, prompt injection sanitization in `builtin-ai.ts`).

Verified gaps/bugs still present in live source (below):

---

## 3. Prioritized Issues & Defects Found in Current Source

### CRITICAL
- **None found in active secret exposure or remote-code execution.** Zero private signing keys, zero real secrets, zero `eval`/`innerHTML` in production runtime code.

### HIGH

1. **MAIN-World Scriptlet Handshake Race / Auth Nonce Hijack** *(Resolved in Phase B — [PHASE_B_SCRIPTLET_SECURITY_REPORT.md](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-b/PHASE_B_SCRIPTLET_SECURITY_REPORT.md))*
   - **Resolved in Phase B:** Removed static `MAIN`-world `content_scripts` entries and DOM `CustomEvent`/`authNonce` channels (`auvyq-scriptlet-ready`, `auvyq-scriptlets`, `auvyq-fp-config`, `auvyq-fp-ready`) across `manifest.json`, `scriptlet-dispatch.js`, `fp-shields.js`, and `cosmetic-injector.js`; replaced with SW `chrome.scripting.executeScript({ world: 'MAIN', injectImmediately: true, func, args })` via `main-world-bridge.ts`.

2. **Extension Build Package Bloated to 48.57 MB (`dist/`) with Offline ML Training Corpora**
   - **Files:** `extension/esbuild.mjs` (lines 20–31), `extension/data/ml/real-world/raw/`
   - **Root Cause:** `STATIC_ASSETS` copies the entire `data/` directory into `dist/data/`, shipping `top-1m.csv` (22.7 MB), `phishing-domains-ACTIVE.txt` (11.0 MB), `top-1m.csv.zip` (9.7 MB), `dataset.local.json` (719 KB), `manifest.json` (499 KB), `errors.local.json`, and `candidates/` inside the built extension package, alongside `assets/banner.png` (2.09 MB).
   - **Impact:** Extension ZIP/unpacked package size is ~48.6 MB instead of <1.5 MB; exposes local offline evaluation artifacts (`*.local.json`) inside `dist/`; increases install/reload I/O and violates Chrome Web Store lean packaging hygiene.
   - **Recommended Fix:** Exclude `data/ml/real-world/`, `data/ml/candidates/`, `data/ml/baseline/`, `data/ml/url-dataset.json`, `data/ml/evaluation-report.json`, and `assets/banner.*` from `copyStatic()` in `esbuild.mjs` (keep only runtime files such as `data/cosmetic/`, `data/scriptlets/`, `data/filter-metadata.json`, `data/default-filters.txt`, `data/malicious-domains.json`, `data/top-domains.json`, `data/tracking-params.json`, `data/cookie-classification.json`, `data/scriptlet-map.json`).

3. **Cookie Guard Over-Broad Global Sweep on Tab Close (`balanced` Preset) & Pause Bypass** *(Resolved in Phase C — [PHASE_C_COOKIE_GUARD_REPORT.md](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-c/PHASE_C_COOKIE_GUARD_REPORT.md))*
   - **Resolved in Phase C:** Eliminated `chrome.cookies.getAll({})` fallback calls in `cleanupForTab()` across all presets when `observedTrackerHosts` is empty, added parent-domain + expiry-aware `isSitePausedForCookie()` checks across both target domains and ephemeral `tabHost`, and added `inFlightCookieOps` / `2000ms` TTL guards to prevent `chrome.cookies.onChanged` re-entrancy.

### MEDIUM

4. **Popup Pause Countdown Never Displays (`data.siteReport` Undefined in `GET_SNAPSHOT`)** *(Resolved in Phase C — [PHASE_C_POPUP_TIMER_REPORT.md](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-c/PHASE_C_POPUP_TIMER_REPORT.md))*
   - **Resolved in Phase C:** `GET_SNAPSHOT` now returns authoritative `pausedUntil` & `remainingSeconds` (and `null` cleanly when expired or indefinite), and `popup.js` renders live 1s countdowns with single-shot expiration refresh and `pagehide` interval cleanup.

5. **Static Filter Lists Are Minimal Snapshots (815 Total DNR Rules vs 30k Guaranteed Limit) & `$important` Ignored** *(Resolved in Phases C & D — [PHASE_D_FILTER_LIST_VALIDATION.md](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-d/PHASE_D_FILTER_LIST_VALIDATION.md))*
   - **Resolved in Phases C & D:** `$important` propagates cleanly through `FilterIR`, `compileRulesDetailed` (`1000..7999` 4-tier priority), `compileUserRule` (`9000..9900`), and `compile-filters.mjs` (`1..4`); `vendor/sources.json` records full maintainer/verifiedAt/updateStrategy metadata; `compile-filters.mjs` enforces RE2 lookaround/backreference checks (`regex:invalid-re2`), reports explicit unsupported conversions, tracks `dnrQuota` (`815 / 30000` = `2.72%`), and `feed-validator.ts` is wired into signed `runUpdateCheck()` (`pkg.id === 'threat-feed'`) + `intel.ts`.

6. **Duplicate & Divergent Cookie Classification Logic** *(Resolved in Phase C — [PHASE_C_COOKIE_CLASSIFICATION_REPORT.md](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-c/PHASE_C_COOKIE_CLASSIFICATION_REPORT.md))*
   - **Resolved in Phase C:** Created canonical [`core/cookie-classifier/classifier.ts`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/cookie-classifier/classifier.ts) (`8` granular categories prioritizing security/authentication/shopping) shared cleanly by `cookie-guard/guard.ts`, `handlers-privacy.ts`, `threats-cookies.js`, and `dashboard.css`.

7. **Hardcoded AI Memory Telemetry & Live-Scan Performance Overhead in Cosmetic Observer** *(Resolved in Phases C & D — [PHASE_D_MODEL_TELEMETRY.md](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-d/PHASE_D_MODEL_TELEMETRY.md))*
   - **Resolved in Phase C:** Replaced 100-query `countHidden()` loops in `cosmetic-injector.js` with pre-validated combined selector chunking (`<= 25`), lazy `requestIdleCallback` initial counting, `0` full-DOM scans on `MutationObserver`, and clean teardown.
   - **Resolved in Phase D:** Removed hardcoded `memoryHeapEstimatedKb: 42` in `GET_AI_STATUS`; replaced with serialized `artifactBytes`, runtime `performance.memory.usedJSHeapSize` (or explicit `null` when unavailable), integrity-checked `localMlActive`, and live UI pills in `ai-intelligence.js`.

8. **`CLEAR_AUVYQ_DATA` Leaves Custom Rules & Dynamic User Rules Behind** *(Resolved in Phase B — [PHASE_B_FACTORY_RESET_REPORT.md](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-b/PHASE_B_FACTORY_RESET_REPORT.md))*
   - **Resolved in Phase B:** `CLEAR_AUVYQ_DATA` now executes under `settingsMutex`, clears every `STORAGE_KEYS` key (`customRules` & `cosmeticBypass` included), clears `chrome.storage.session` and IndexedDB `'kv'`, purges user DNR rules (`10000..19999`), pack rules, and AUVYQ-only session rules (`isAuvyqSessionRuleId`), resets observer/cosmetic/stats/ML caches cleanly, and surfaces partial failures; `#clear-data-dialog` now enforces explicit breakdown + `#confirm-clear-ack` gating.

9. **Production DNR Counter Blind Spot & `threatLog` Repeated `'warned'` Logging** *(Deduplication Resolved in Phase D — [PHASE_D_THREAT_LOG_DEDUPLICATION.md](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-d/PHASE_D_THREAT_LOG_DEDUPLICATION.md))*
   - **Resolved in Phase D:** `logThreat()` deduplicates repeated identical `'warned'` entries per normalized `(host, severity, reason)` across a 10-minute window while preserving severity/evidence escalations, user actions, and bounded `LIMITS.threatLogEntries` retention (`assessNavigation` & `checkLoginForms` also advance `stage` to `'warned'`).
   - **Note:** Native Chrome MV3 `onRuleMatchedDebug` remains dev-only per Chrome Web Store permissions policy.

10. **Chrome Built-in AI (`builtin-ai.ts`) Lacks `AbortController` Cancellation & Uses Unverified `host` in `GET_AI_EXPLANATION`** *(Resolved in Phases B & D — [PHASE_D_CHROME_AI_RELIABILITY.md](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-d/PHASE_D_CHROME_AI_RELIABILITY.md))*
    - **Resolved in Phase B:** `GET_AI_EXPLANATION` enforces `validateRiskResult(payload['risk'])`.
    - **Resolved in Phase D:** `promptGeminiNanoForThreat()` passes `AbortController` (`controller.signal`) into `LanguageModel.create` and `session.prompt` with configurable `timeoutMs`, single-flight concurrency deduplication, `session.destroy()` cleanup, and deterministic fallback.

### LOW

11. **Dead Code, Unused Symbols & Unlinted `.ts` Files** *(Partially Resolved in Phase A)*
    - **Resolved in Phase A:** Enabled `"noUnusedLocals": true` and `"noUnusedParameters": true` in `extension/tsconfig.json`; removed dead functions/imports (`syncDynamicRulesAtomically`, `createSitePauseSessionRule`, unused `quota.js` imports) from `rule-manager.ts`, `compiler.ts`, `parser.ts`, `guard.ts`, `lifecycle.ts`, `builtin-ai.ts`, `messages.ts`, and tests; eliminated stale `v0.3.0` flash in `popup.html` via build-time `manifest.json` version stamping.
    - **Remaining Scope:** `extension/eslint.config.js` still lints `.js`/`.mjs` only (`.ts` typechecking is handled via `tsc --noEmit`).

12. **DevTooling `npm audit` Vulnerabilities (`9` Dev-Only Advisories)** *(Triaged in [PHASE_A_DEPENDENCY_REVIEW.md](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-a/PHASE_A_DEPENDENCY_REVIEW.md))*
    - **File:** `extension/package-lock.json`
    - **Root Cause:** `vitest@2.1.x` pulls `vite`, `tinypool`, `@vitest/mocker`, `esbuild@0.24.0`, `cross-spawn`, `brace-expansion`, `source-map-js`. Zero runtime packages in `dist/` are affected (`prod: 1` / `dev: 206` audit metadata), making this a developer-workstation/CI tooling concern deferred to a dedicated upgrade PR.

13. **In-Place AudioBuffer Mutation in `fp-shields.js`**
    - **File:** `extension/content/fp-shields.js` (lines 158–165)
    - **Root Cause:** `AudioBuffer.prototype.getChannelData` mutates samples directly in the returned `Float32Array` view; repeated reads by Web Audio DSP libraries keep re-quantizing or altering live buffers.

---

## 4. Phased Implementation Roadmap (Chrome MV3 Focused)

### Phase A — Build & Packaging Hygiene + Dead Code Cleanup (**COMPLETED 2026-12-09**)
1. **Lean `dist/` Packaging (`esbuild.mjs`):** Implemented explicit `RUNTIME_ASSETS` and `RUNTIME_DATA` allowlists excluding `data/ml/` and `assets/banner.*` from `dist/`, reducing built package size from `48.66 MB` (`48,656,022` bytes) to **`1.12 MB` (`1,124,118` bytes)** while preserving all `26` source ML files. Hardened `validate-resources.mjs` & `validate-manifest.mjs`.
2. **Dead Code, Strict TS & Version Consistency:** Enabled `noUnusedLocals`/`noUnusedParameters` in `tsconfig.json`, cleaned all 35 unused items across runtime & tests, removed dead `rule-manager.ts` functions, and replaced stale `v0.3.0`/duplicate HTML versions with build-time `manifest.json` stamping (`v0.4.0`). Full report: [`PHASE_A_FINAL_SUMMARY.md`](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-a/PHASE_A_FINAL_SUMMARY.md).

### Phase B — Module 1 & Trust Boundary Hardening (**COMPLETED 2026-12-09**)
1. **Eliminated MAIN-World Nonce Broadcast Vulnerability:** Replaced DOM-event-carried `authNonce` / `auvyq-fp-config` across `manifest.json`, `scriptlet-dispatch.js`, `fp-shields.js`, and `cosmetic-injector.js` with `chrome.scripting.executeScript({ world: 'MAIN', injectImmediately: true, func, args })` in `platform-chrome/scripting/main-world-bridge.ts`.
2. **Complete Factory Reset & Privacy Schema Validation:** Hardened `CLEAR_AUVYQ_DATA` (clearing `customRules`, `cosmeticBypass`, user DNR IDs `10000..19999`, pack & AUVYQ session rules, IDB `'kv'`, `storage.session`, observer/bridge state, stats queue, ML cache), upgraded `#clear-data-dialog` with scope breakdown + `#confirm-clear-ack` gating, and enforced `validateRiskResult` in `GET_AI_EXPLANATION`. Verified with **`43/43` Vitest suites / `362/362` tests**, `133/133` ad audit, `1,229,051`-byte `dist/`, and Chromium E2E QA. Full report: [`PHASE_B_FINAL_SUMMARY.md`](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-b/PHASE_B_FINAL_SUMMARY.md).

### Phase C — Module 2 (Cookie Guard) & Module 4/5 (Filtering, `$important`, Cosmetic Perf, Popup UX) (**COMPLETED 2026-12-09**)
1. **Unified Cookie Classification & Scoped `cleanupForTab`:** Consolidated classification into [`core/cookie-classifier/classifier.ts`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/cookie-classifier/classifier.ts), removed `getAll({})` fallback sweeps from `cleanupForTab()`, enforced parent-domain + expiry pause checks, and added re-entrancy guards on `onChanged`.
2. **Propagated `$important` Across Parser, Dynamic Compiler, Custom Rules & Static Compiler:** Mapped disjoint 4-tier priorities without overflowing hotfix or session rules.
3. **Optimized `cosmetic-injector.js` & Fixed Popup Pause Countdown:** Pre-chunked combined selectors (`0` full-DOM scans on `MutationObserver`, `113.1ms` Chromium DOM benchmark) and exposed `pausedUntil` / `remainingSeconds` on `GET_SNAPSHOT` with clean live countdown teardown. Verified with **`47/47` Vitest suites / `379/379` tests**, `133/133` ad audit, `1,243,852`-byte `dist/`, and Chromium E2E QA. Full report: [`PHASE_C_FINAL_SUMMARY.md`](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-c/PHASE_C_FINAL_SUMMARY.md). *(Note: Non-destructive `AudioBuffer` readback protection moved to Phase D backlog alongside UI telemetry cleanup.)*

### Phase D — Module 3 & AI/ML (Threat Intel, AI Cancellation, Telemetry & Filter Hardening) (**COMPLETED 2026-12-09**)
1. **Wired Signed Threat-Feed Validation & Log Deduplication:** Connected `feed-validator.ts` (`APPROVED_FEED_SOURCES` + `EXECUTABLE_PAYLOAD_RE`) to `intel.ts`, `runUpdateCheck()` (`pkg.id === 'threat-feed'`), `STORAGE_KEYS.threatFeed` hydration, and reset cleanup; added 10-minute `'warned'` deduplication preserving escalations & user actions.
2. **Chrome AI Cancellation, Honest Telemetry & Filter Validation:** Passed `AbortController` signals into `LanguageModel.create`/`session.prompt` cleanly, replaced `memoryHeapEstimatedKb: 42` with actual `artifactBytes` & runtime `memoryTelemetry`, enriched `vendor/sources.json`, and enforced RE2 checks + DNR quota reporting in `compile-filters.mjs`. Verified with **`51/51` Vitest suites / `391/391` tests**, `133/133` ad audit, `1,258,327`-byte `dist/`, and Chromium E2E QA (`112.8ms` cosmetic benchmark). Full report: [`PHASE_D_FINAL_SUMMARY.md`](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/modernization/phase-d/PHASE_D_FINAL_SUMMARY.md).
3. **Remaining Separate Maintenance Items:** Upgrade `vitest` / `esbuild` devDependencies in a dedicated PR (9 non-shipping dev-only advisories), consider `AudioBuffer` non-destructive readback if audio fingerprinting shield DSP compatibility reports arise, and keep Part 11 (Firefox/Safari) `DEFERRED_BY_USER`.
