# AUVYQ — Phase F & F.1: Chrome Compatibility & Declarative Net Request (DNR) Engine Modernization Report

**Project:** AUVYQ Browser Extension (Manifest V3, v0.4.0)  
**Date:** 2026-12-09  
**Scope:** Chrome 120–128+ and Current Stable Compatibility, Runtime DNR Capability Detection, Dynamic/Session/Static Quota Management, Atomic Updates, Failure Recovery, Rule Priority Matrix, E2E Timeout Resolution, Turtlecute Benchmark, and Performance Engineering.

---

## 1. Official Chrome Documentation Research

Verified against official Chrome for Developers documentation (accessed `2026-12-09`):

| Reference | URL | Key Verified Facts |
|---|---|---|
| **Declarative Net Request API** | https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest/ | `MAX_NUMBER_OF_DYNAMIC_RULES` (30,000 in Chrome 121+), `MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES` (5,000 since Chrome 120, counts toward total dynamic quota), `MAX_NUMBER_OF_SESSION_RULES` (5,000), `MAX_NUMBER_OF_UNSAFE_SESSION_RULES` (5,000), `GUARANTEED_MINIMUM_STATIC_RULES` (30,000), `MAX_NUMBER_OF_STATIC_RULESETS` (100), `MAX_NUMBER_OF_ENABLED_STATIC_RULESETS` (50), `MAX_NUMBER_OF_REGEX_RULES` (1,000, <2 KB compiled size), `getAvailableStaticRuleCount()`, `isRegexSupported()`, `testMatchOutcome()` (unpacked dev only). |
| **Minimum Chrome Version** | https://developer.chrome.com/docs/extensions/reference/manifest/minimum-chrome-version | Declares minimum compatible Chrome (`"120"` in `manifest.json`), distinct from runtime browser version. |
| **Manifest V3** | https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3/ | Declarative filtering, no remote code execution, least-privilege permissions. |
| **Extension Service Workers** | https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle | Ephemeral worker lifecycle; top-level listener registration; session rules cleared on browser restart. |
| **Chrome Extension Testing** | https://developer.chrome.com/docs/extensions/how-to/test/end-to-end-testing/ | Unpacked extension loading via Playwright Chromium (`--load-extension`). |

### Newer Chrome DNR Features Evaluated
- `topDomains` / `excludedTopDomains` (Chrome 145+ for `excludedTopDomains`) and `responseHeaders` condition matching:
  - **Decision:** **Deferred** to preserve `minimum_chrome_version: "120"` compatibility without breaking Chrome 120–144 clients.

---

## 2. Phase F Audit & F.1 Hardening Fixes

Starting Git state: branch `main` at `7fd77022d6b92b6dcaeecd4d51034311f7a7eb73`.

### Original Phase F Findings & Fixes
1. Replaced hardcoded `SAFE_DYNAMIC_CAPACITY = 28000` with centralized runtime capability detection (`extension/platform-chrome/dnr-adapter/capabilities.ts`).
2. Added `validateDnrRulesBatch()`, `validateSessionRuleQuota()`, `allocateDynamicBudget()`, and `computeQuotaPressure()` in `extension/core/quota-manager/quota.ts` (protecting user custom rules `10000..19999` first).
3. Added `planStaticRulesetSwitch()` in `extension/platform-chrome/dnr-adapter/static-rulesets.ts` for single-call atomic `updateEnabledRulesets()` within `getAvailableStaticRuleCount()` and `MAX_NUMBER_OF_ENABLED_STATIC_RULESETS`.
4. Added structured error classification & URL/path redaction (`extension/platform-chrome/dnr-adapter/errors.ts`), preflight `isRegexSupported()` caching, single atomic `updateDynamicRules()` up to 5,000 diffs, and bounded transient retries (`extension/platform-chrome/dnr-adapter/adapter.ts`).
5. Replaced `MASTER_ALLOW_RULE_ID = 30000` `regexFilter: '^https?:'` with `urlFilter: '|http'` (saving 1 regex rule slot) and awaited startup `setSitePause()` rehydration (`extension/platform-chrome/lifecycle/lifecycle.ts`).
6. Added live `GET_DIAGNOSTICS.dnr` telemetry (`extension/platform-chrome/rpc/handlers-system.ts`).

### Additional Phase F.1 Hardening Fixes
- **`capabilities.ts`:** Added an explicit contradiction guard when `browserMajorVersion === 120` and `MAX_NUMBER_OF_DYNAMIC_RULES >= 30000` — verified on live Chrome `120.0.6099.109` in CI, which exposes `MAX_NUMBER_OF_DYNAMIC_RULES = 30000` while `updateDynamicRules()` still enforces the 5,000 cap (`"Dynamic rule count exceeded."`). `capabilities.ts` now enforces the conservative 5,000 Chrome 120 fallback and `chrome-120` mode whenever `browserMajorVersion === 120`.
- **`custom-rules.ts`:** Wrapped `clearAllCustomNetworkRulesStrict()` in `dnrMutex.run(...)` so factory-reset custom rule clearing cannot race with `applyPackDiff()` or `syncCustomNetworkRules()`.
- **`adapter.ts`:** Included `requireCapturing` alongside `isCaseSensitive` and `regex` in `checkRegexRulesSupported()` cache keys and `isRegexSupported()` calls.
- **`e2e-browser-qa.mjs`:** Fixed the `verifyReportAndThreatInterstitial` race condition (detailed in Section 5).

---

## 3. Browser Compatibility Matrix (Live Real-Browser & CI Verified)

**GitHub Actions Matrix Run:** https://github.com/md-aktaruzzman-emon/AUVYQ-ad-blocker-Extension/actions/runs/48339023693 (Run `#4`, commit `dffb2690b5293cdd8607a74529c66cf87a2980a6`, **4 / 4 jobs PASSED** in `53s`).

| Browser | Dynamic Total | Unsafe Dynamic | Session Total | Static Guaranteed / Max Enabled | Validation Method & Outcome |
|---|---|---|---|---|---|
| **Chrome `120.0.6099.109`** (`HeadlessChrome/120.0.0.0`) | 5,000 (enforced; runtime constant reports `30000`) | 5,000 | 5,000 | 30,000 / 50 | **Live CI Verified** (`38s`): `installed5100: false` (`"Dynamic rule count exceeded."`), `capabilityMode: chrome-120`, `dynamicRulesMax: 5000`, `17/17` priority checks, `adBlockedInBrowser: true`. |
| **Chrome `121.0.6167.184`** (`HeadlessChrome/121.0.0.0`) | 30,000 | 5,000 (subset) | 5,000 | 30,000 / 50 | **Live CI Verified** (`41s`): `installed5100: true`, `17/17` priority checks, `adBlockedInBrowser: true`. |
| **Chrome `128.0.6613.137`** (`HeadlessChrome/128.0.0.0`) | 30,000 | 5,000 (subset) | 5,000 | 30,000 / 50 | **Live CI Verified** (`49s`): `installed5100: true`, `17/17` priority checks, `adBlockedInBrowser: true`. |
| **Chrome `159.0.8154.59` (Stable)** (`HeadlessChrome/159.0.0.0`) | 30,000 | 5,000 (subset) | 5,000 | 30,000 / 50 | **Live CI Verified** (`47s`): `installed5100: true`, `17/17` priority checks, `adBlockedInBrowser: true`. |
| **HeadlessChrome `151.0.0.0`** (Playwright `chromium-1234`) | 30,000 | 5,000 | 5,000 | 30,000 / 50 (`315,689` avail) | **Local Real-Browser Verified** (`verify-dnr-chrome.mjs`: 17/17 priority checks, `MASTER_ALLOW_RULE_ID`, `5,100`-rule quota probe, atomic failure preservation, pause/resume, custom rules, HTTP blocking). |
| **HeadlessChrome `158.0.0.0`** (Playwright `chromium-1254`) | 30,000 | 5,000 | 5,000 | 30,000 / 50 (`315,689` avail) | **Local Real-Browser Verified** (`verify-dnr-chrome.mjs`, `perf-benchmark.mjs`, `benchmark-turtlecute.mjs`, `test:e2e`). |

---

## 4. Real-Browser Priority Matrix & `MASTER_ALLOW_RULE_ID` Verification

Verified directly in Chromium `151.0.0.0` and `158.0.0.0` using `chrome.declarativeNetRequest.testMatchOutcome()` and local HTTP requests:

- **`MASTER_ALLOW_RULE_ID = 30000` (`urlFilter: '|http'`):**
  - `http://doubleclick.net/ads.js` → matched rule `30000` (`true`)
  - `https://doubleclick.net/ads.js` → matched rule `30000` (`true`)
  - `ftp://files.example/ads.js` → not matched (`false`)
  - `ws://socket.example/ads` → not matched (`false`)
  - `data:text/plain,http://doubleclick.net/ads.js` → not matched (`false`)
- **All 16 Priority Conflict Scenarios (17 `testMatchOutcome()` checks):**
  1. Normal block (1000) vs normal allow (7000) → `45002` (allow)
  2. Important block (7500) vs normal allow (7000) → `45003` (block)
  3. Important allow (7750) vs normal block (1000) → `45006` (allow)
  4. Important allow (7750) vs important block (7500) → `45008` (allow)
  5. User allow (9500) vs filter block (1000) → `15001` (allow)
  6. User block (9000) vs user allow (9500) → `15003` (allow)
  7. Site pause (10050) vs important ad block (7500) → `10400` (allow)
  8. Site pause (10050) vs threat block (10989) → `10901` (block)
  9. Master allow (30000) vs user custom block (9700) → `29999` (allow)
  10. Static block (1) vs dynamic allow (7000) → `45011` (allow)
  11. Dynamic block (7500) vs session allow (10050) → `10402` (allow)
  12. Session block (10989) vs user allow (9900) → `10902` (block)
  13. `allowAllRequests` (10050) vs block (1500) → `10403` (`allowAllRequests`)
  14. Equal-priority action precedence: `allow` > `block` (`45015`) and `block` > `redirect` (`45017`)
  15. Equal-priority cross-ruleset (static `main.json` #13 priority 1 vs dynamic `45018` priority 1) → `45018` (allow)
  16. `modifyHeaders` (1000) suppressed by higher `allow` (10050) → `10404` (allow)

---

## 5. E2E Threat-Interstitial Timeout Root Cause & Resolution

- **Root Cause (Test Harness Synchronization Race in `extension/tools/e2e-browser-qa.mjs`):**
  1. `verifyReportAndThreatInterstitial` navigated `threatTab` to `http://127.0.0.1:${port}/?safe=1` before seeding `tabThreats:${tabId}` in `chrome.storage.session`.
  2. That HTTP navigation fired `chrome.webNavigation.onCommitted` in `sw.ts`, triggering async `assessNavigation(tabId, url)` -> `classifyWithModel(...)` (`127.0.0.1` is not skipped by `matchSuffix(host, 'localhost')`).
  3. While `classifyWithModel(...)` was in flight, `dash.evaluate` wrote the synthetic `tabThreats:${tabId}` warning state.
  4. When `assessNavigation` completed with `isThreat = false`, `manager.ts` saw `previous !== null` and cleared `tabThreats:${tabId}`, causing `warning.html` to display `"No active warning for this tab."` and `waitForFunction` on `#tw-host === '127.0.0.1'` to time out after 30s.
- **Fix:** Seed `threatTab` on a non-HTTP(S) URL (`about:blank?auvyq-threat-seed=1`, which `assessNavigation` skips synchronously) with `state.url = returnUrl`, then navigate to `warning.html`, run `axe-core` WCAG 2.2 AA audit, click `#tw-continue`, and assert navigation to `returnUrl`.
- **Verification:** Two consecutive full `npm run test:e2e` runs in clean Chromium profiles passed (`CHROMIUM_COSMETIC_BENCHMARK_MS=114.6` and `114.8`, `HIDDEN=25/25`).

---

## 6. Turtlecute Ad-Blocking Benchmark & Internal Coverage

- **Live Turtlecute Benchmark (`node tools/benchmark-turtlecute.mjs` on `HeadlessChrome/158.0.0.0`):**
  - Score: **`129/130` (`99.23%`)** — matches baseline (`129/130`)
  - Network `ERR_BLOCKED_BY_CLIENT`: `127`, Non-AUVYQ failures: `0`
  - Cosmetic: `static=true`, `dynamic=true`; Scripts: `ads.js=true`, `pagead.js=true`
  - Single unblocked item: `metrika.yandex.ru` (intentional first-party compatibility per EasyPrivacy/HaGeZi LIGHT).
- **Internal Ad Coverage (`node tools/ad-coverage-audit.mjs`):** **`133/133` (`100%`)**, `0` false positives across 22 legitimate items.

---

## 7. Performance & Bundle Analysis (3-Trial Median)

`dist/sw.js` increased from `367.7 kb` to **`400.5 kb` (`410,103` bytes, +32.8 KB)** due to the centralized capability resolver, structured error classifier, static ruleset planner, batch quota validator/allocator, and `GET_DIAGNOSTICS.dnr` telemetry. All large filter/cosmetic JSONs remain lazy-loaded.

| Metric | Baseline | Phase F.1 (3-Trial Median) |
|---|---|---|
| `dist/sw.js` size | `367.7 kb` | `400.5 kb` (`410,103` bytes) |
| `swBootMs` (`HeadlessChrome/158.0.0.0`) | `3930.9 ms` (cold outlier) | **`571.6 ms`** (trials: `622.3`, `566.3`, `571.6 ms`) |
| `GET_DIAGNOSTICS` RPC | `2.6 ms` | **`3.5 ms`** (trials: `3.5`, `2.8`, `7.1 ms`) |
| `cosmeticColdMs` | `24.7 ms` | **`23.9 ms`** (trials: `24.0`, `23.9`, `23.1 ms`) |
| `cosmeticWarmMs` | `4.5 ms` | **`4.5 ms`** (trials: `4.3`, `4.5`, `4.6 ms`) |
| Preset switch (`toBasic`) | `0.5 ms` | **`0.5 ms`** (trials: `0.5`, `0.4`, `0.7 ms`) |
| `dashboardJsHeapBytes` | `4,167,712` | **`4,301,320`** (`4.10 MiB`) |
| `resolveDnrCapabilities()` avg | — | `0.0014 ms` |
| `validateDnrRulesBatch(10k)` | — | `1.63 ms` |
| `allocateDynamicBudget(10k)` | — | `10.77 ms` |
| `classifyDnrError()` avg | — | `0.0044 ms` |

---

## 8. Complete Validation Summary & Acceptance Criteria

- `npm run typecheck` (`tsc --noEmit`): **PASS**
- `npm run lint` (`eslint .`): **PASS**
- `npm test` (`vitest run`): **58 / 58 test files passed, 448 / 448 tests passed, 0 failed, 0 skipped**
- `npm run build` & `npm run validate`: **PASS** (`dist/sw.js 400.7 kb`)
- `node tools/ad-coverage-audit.mjs`: **133 / 133 (100%)**, `0` false positives
- `npm run test:e2e`: **PASS** (`CHROMIUM_COSMETIC_BENCHMARK_MS=114`, `HIDDEN=25/25`, plus 2 consecutive clean-profile runs passing)
- `node tools/verify-dnr-chrome.mjs`: **PASS** on `HeadlessChrome/151.0.0.0`, `HeadlessChrome/158.0.0.0`, and via GitHub Actions Run `#4` on Chrome `120.0.6099.109`, `121.0.6167.184`, `128.0.6613.137`, and `159.0.8154.59` (Stable)
- `node tools/benchmark-turtlecute.mjs`: **129 / 130 (99.23%)**

### Remaining Limitations
1. Local Windows execution of unsigned Chrome for Testing binaries (`120.0.6099.109`) is blocked by Windows Application Control (`0x11C7`); all 4 target Chrome versions (`120`, `121`, `128`, `159` Stable) are verified live on Linux runners in GitHub Actions Run `#4`.
2. GitHub Actions workflow uses `actions/checkout@v4` and `actions/setup-node@v4` (Node 20 deprecation warnings on runners; non-blocking).
