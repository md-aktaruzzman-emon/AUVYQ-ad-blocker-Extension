# AUVYQ — Phase E: Production-Grade Filtering, Update Reliability & Release Readiness Report

**Date:** `2026-12-09`
**Target Platform:** Chrome Manifest V3 (`minimum_chrome_version: "120"`, primary target; Firefox / Safari `DEFERRED_BY_USER`)
**Version:** `0.4.0`
**Repository Head Prior to Local Changes:** `c34af7f`

---

## 1. Initial Audit & Baseline State Verification

Prior to Phase E changes, all previously reported baseline metrics were verified directly in the working repository (`c34af7f` + local real-world ad-blocking updates):

- **Baseline External Benchmark (`https://adblock.turtlecute.org/`):** `129 / 130 (99.23%)`, `127` genuine `ERR_BLOCKED_BY_CLIENT` blocks, `0` non-AUVYQ failures, `1` intentionally unblocked bare console host (`metrika.yandex.ru`).
- **Baseline Tests & Build:** `53/53` Vitest files (`402/402` tests), `133/133` internal ad coverage (`0` FPs), `14,359` static DNR rules (`2.72% -> 47.86%` of 30k guaranteed minimum), `23,254` cosmetic selectors, `5,332` unsupported/dropped filter rules.
- **Skills Activated & Applied (`docs/skill-installation/INSTALLED-SKILLS.md`):** `chrome-extensions`, `typescript-engineering`, `frontend-security`, `security-audit`, `performance-auditor`, `vitest-engineering`, `playwright-e2e-testing`, `data-privacy-compliance`, `dependency-audit`, and `project-auditor`.

---

## 2. Classification of the 5,332 Unsupported / Dropped Filter Rules

Inspection of every rejected rule across `easylist.txt`, `easyprivacy.txt`, `peter-lowe.txt`, `annoyances.txt`, `hagezi-light.txt`, and curated lists yielded a complete 8-category classification (`A`–`H`):

| Category | Description | Baseline Count | Syntax & Sources | Rejection Cause | Impact & Action Taken | Post-Phase E Status |
| --- | --- | --- | --- | --- | --- | --- |
| **A** | Safe DNR Network Features | `1` | `$method=post` (`easyprivacy.txt`) | Compiler/parser dropped `method=` as unknown option | Zero FP risk, low complexity; mapped to native Chrome DNR `requestMethods` / `excludedRequestMethods` | **Supported (`0` skipped)** |
| **B** | Equivalent Native DNR / Host Rules | `167` | `@@\|\|domain^$generichide` (`easylist.txt`, `153` FQDN + `14` loopback/IP/`$elemhide`) | `$generichide` discarded unconditionally | Reduces unnecessary generic CSS on web apps (`accounts.google.com`, `github.com`); FQDN `$generichide` stored in [`generichide.json`](../../../extension/data/cosmetic/generichide.json) and enforced in `GET_COSMETIC` (IPv4/loopback preserved for local fixtures) | **153 Hosts Supported (`14` loopback/pattern skipped cleanly)** |
| **C1** | Valid CSS Attribute Selectors (`;` inside `[...]`) | `~236` (`255` combined w/ `:style`) | `###teaser1[style^="width:autopx;"]` (`easylist.txt`) | `isSafeCosmeticSelector()` & `packs.ts` forbade any `;` character even inside quoted attribute brackets | High cosmetic coverage gain, zero XSS/escape risk when `{`, `}` & outer `;` stay forbidden; implemented bracket-aware validator in [`compile-filters.mjs`](../../../extension/tools/compile-filters.mjs) & [`packs.ts`](../../../extension/core/cosmetic-engine/packs.ts) | **~210+ Valid Attribute Selectors Recovered** |
| **C2** | Native CSS `:has(...)` Cosmetic Rules | `719` (`718` in EasyList) | `site##.card:has(> .adsbygoogle)` (`easylist.txt`) | Treated identically to non-standard `:has-text()` procedural filters | Supported natively in Blink/Chromium since Chrome 105 (`minimum_chrome_version: 120`); separated standard `:has(...)` cleanly from `:has-text(`/`:-abp-has(`/`:xpath(` | **~718 Selectors Recovered Declaratively** |
| **C3** | Domain-Scoped `#@#` Cosmetic Exceptions | `340` | `ufoevidence.org#@#.ad-wrapper` (`easylist.txt`) | Previously counted unsupported AND stripped selector globally from `generic.css`! | Preserved generic blocking globally while isolating per-domain exemptions into [`exceptions.json`](../../../extension/data/cosmetic/exceptions.json) (`524` domain entries), filtered in [`handlers-filters.ts`](../../../extension/platform-chrome/rpc/handlers-filters.ts) & [`cosmetic-injector.js`](../../../extension/content/cosmetic-injector.js) | **Supported Declaratively Per Domain** |
| **D** | Non-Standard Procedural & AdGuard Extended Cosmetic | `293 + 1` | `#?#...:has-text(...)`, `##.x { style }`, `##^script`, `dom.*##...` | Uses `:has-text()`, `:-abp-has()`, `:style()`, wildcard TLDs (`amazon.*`), or Firefox/AdGuard HTML filtering | Cannot execute via pure CSS; deferred to preserve CPU/DOM smoothness and zero arbitrary JS risk | **Intentionally Unsupported (`454` `cosmetic-syntax` + `293` AdGuard + `1` HTML)** |
| **E** | Complex Scriptlet Injection Rules | `26` | `##+js(acs/aost/aeld/rmnt/json-edit/...)` | Exceeds fixed 15-scriptlet safe allowlist or uses regex/special syntax forbidden by [`validate.ts`](../../../extension/core/scriptlet-engine/validate.ts) | Never evaluate untrusted JS from filter lists under MV3 CSP; rejected cleanly | **Intentionally Rejected (`26`)** |
| **F** | Invalid Domain Scopes & Malformed Selectors | `1 + 6 + 6` | `empty-pattern`, `invalid-domain-scope`, unbalanced quotes (`["...`) | Malformed upstream tokens or non-hostname scopes | Reject safely to prevent broken rules or blanked pages | **Intentionally Rejected (`13`)** |
| **G** | Cross-Group Non-Batched Duplicates | `~12` (`2,083 -> 2,096` deduped) | Rules already active in always-on `rules/main.json` | Previously `seenConditions` only checked per-list-group | Loaded `rules/main.json` fingerprints into [`compile-filters.mjs`](../../../extension/tools/compile-filters.mjs); kept `ads` vs `trackers` modules isolated for preset independence | **Deduplicated Safely** |
| **H** | Intentionally Unsupported MV3 Risk Categories | `3,346` | `$popup` (`2,760`), `$document` block (`563`), `$redirect` surrogates (`16`), `$csp` (`5`), `$badfilter` (`1`), `$redirect-rule` (`1`) | Turning `$popup` or `$document` into hard MV3 main-frame blocks breaks user-initiated navigation & forms | Preserves browsing stability and prevents false-positive main-frame lockouts | **Intentionally Unsupported & Telemetry-Tracked** |

Total unsupported/dropped rules fell cleanly from **5,332** to **4,144** (**-1,188** safely converted/classified rules), lifting compiled cosmetic coverage from **23,254** to **23,955** selectors without weakening any safety invariant or enabling dynamic code evaluation.

---

## 3. Filter-List Update Lifecycle & DNR Management Hardening

Auditing [`channel.ts`](../../../extension/core/update-channel/channel.ts), [`lifecycle.ts`](../../../extension/platform-chrome/lifecycle/lifecycle.ts), [`adapter.ts`](../../../extension/platform-chrome/dnr-adapter/adapter.ts), [`handlers-system.ts`](../../../extension/platform-chrome/rpc/handlers-system.ts), and [`fetch-filters.mjs`](../../../extension/tools/fetch-filters.mjs) identified five lifecycle vulnerabilities that have now been fixed and test-verified:

1. **Multi-Package Staging Before Activation (`channel.ts`):** `runUpdateCheck()` previously activated package 1 immediately inside the package loop before verifying package 2. Refactored into strict 2-phase execution: verify HTTPS endpoint, check ECDSA P-256 signature, enforce UTF-8 byte & `Content-Length` bounds (`256 KiB` metadata / `8 MiB` payload), reject empty/HTML/null-byte payloads via `validateListPayload()`, verify SHA-256 digests, and test-compile **all** packages before activating any package, invoking `rollback()` automatically if activation fails.
2. **Conditional Caching (`ETag` / `Last-Modified` / `304`) & Persistent Version Tracking (`handlers-system.ts`, `schemas.ts`):** `CHECK_UPDATES` previously passed static `manifest.version` (`0.4.0`) instead of `UpdateState.lastAppliedVersion` and never persisted the newly applied version. Wired `lastAppliedVersion`, `etag`, `lastModified`, `lastSuccessAt`, `lastRollbackAt`, `packagesUpdated`, and serialized `updateMutex` checks cleanly.
3. **Last-Known-Good Snapshot & Storage-Failure Rollback (`lifecycle.ts`, `schema.ts`):** Empty or comment-only lists previously passed `activatePackFromListText()` and erased dynamic DNR rules via `applyPackDiff([])`. Added upfront `validateListPayload()` & zero-rule guards, saved `STORAGE_KEYS.lastGoodPack` before DNR/storage commits, added `rollbackToLastGoodPack()`, and enforced DNR revert if `chrome.storage.local.set` fails after DNR mutation.
4. **DNR Partition Quota Enforcement & Atomic Operations (`lifecycle.ts`, `adapter.ts`):** Enforced partitioned MV3 regex (`900`) and unsafe-rule (`4,500`) budgets via `validateDynamicRuleQuota()` before calling Chrome APIs; changed `syncNetworkBlocking()` to combine `enableRulesetIds` + `disableRulesetIds` in a single atomic `updateEnabledRulesets()` call; made small/medium `applyPackDiff()` (`<= 1000` delta) atomic in one `updateDynamicRules()` call and chunked large rollbacks cleanly; eagerly rehydrated `packRuleCategories` during `ensureInitialized()`.
5. **Offline CLI Sync Hardening (`fetch-filters.mjs`):** Added `ETag`/`If-Modified-Since` conditional headers, `304 Not Modified` handling, `32 MiB` byte limit, null-byte/HTML guards, and snapshot preservation on upstream errors.

---

## 4. DNR Architecture & Quota Posture

- **Static Rulesets Enabled:** **9 / 10** active in Balanced preset (`annoyances` added on Strong/Maximum/Expert -> **10 / 10**, well under Chrome's 50-ruleset declaration cap and within `quota.ts`'s `MAX_ENABLED_STATIC_RULESETS = 10` policy).
- **Compiled Static Rules:** **14,347 / 30,000** Chrome guaranteed minimum (**47.82%** utilization, **15,653** guaranteed static headroom + **`315,689` live reported `getAvailableStaticRuleCount()`** in Chromium `158`).
- **Partitioned Static Caps:** **48** regex rules (`< 1,000` cap) and **44** unsafe redirect/transform rules (`< 5,000` cap).
- **Priority Tiers Preserved End-to-End:** Static (`1` normal block < `2` normal allow < `3` `$important` block < `4` `@@$important` allow) < Dynamic Pack (`1000..7999`) < User Custom (`9000..9900`) < Session Site Pause (`10050`) < Site Threat Block (`10989`) < Master Disable (`30000`).

---

## 5. Performance & Resource Measurements

All metrics below were directly measured via [`perf-benchmark.mjs`](../../../extension/tools/perf-benchmark.mjs) and `npm run check` / `npm run test:e2e` on Windows Chromium (`158.0.0.0`):

| Metric | Measured Result |
| --- | --- |
| Full Filter Compilation (`231,415` lines -> 10 shards + cosmetic + exceptions + generichide) | **1,376.3 ms** (`1.38 s`) |
| Production `esbuild` Bundling (`sw.ts`, `offscreen.ts`) | **25 ms** |
| Service Worker Bundle (`dist/sw.js`) | **376,574 bytes (`367.7 kb`)** (lazy cosmetic/DNR fetch architecture preserved; down from `469.2 kb`) |
| Offscreen Bundle (`dist/offscreen.js`) | **11,463 bytes (`11.2 kb`)** |
| Shipped `dist/` Footprint (excluding Chrome's runtime `_metadata` cache) | **9,394,032 bytes (`8.96 MiB`)** across **75** files |
| Largest Shipped File (`validate-resources.mjs` limit `1,048,576` B) | `data/cosmetic/specific.json` (**940,946 bytes**, `< 1 MiB`) |
| Source Maps in `dist/` | **0** (`sourcemap: false`) |
| Cold Chromium Startup -> SW Ready (`swBootMs`) | **601.5 ms** |
| `GET_DIAGNOSTICS` RPC Latency | **2.3 ms** |
| `GET_COSMETIC` Latency (Cold Lazy Fetch vs. Warm LRU Hit) | **26.0 ms** -> **5.0 ms** |
| Preset Switch (`SET_PRESET`: `basic` / `strong` / `balanced`, atomic `updateEnabledRulesets`) | **0.4 – 0.6 ms** |
| Dashboard CDP `JSHeapUsedSize` | **4,297,864 bytes (~4.10 MiB)** |
| `50`-Node Dynamic DOM Burst (`25` ads hidden, `25` story cards untouched) | **129.3 ms** (E2E cosmetic benchmark: **128.3 ms**, `25/25` hidden) |

---

## 6. Security, Privacy & Dependency Hygiene Audit

- **Runtime npm Dependencies:** **`0`** (`extension/package.json` declares `"dependencies": none`; `206` locked dev-only packages in `package-lock.json` with `0` missing SHA integrity hashes). External `npm audit` was skipped per `dependency-audit` privacy policy to avoid uploading dependency manifests externally.
- **Filter-List Untrusted Input Boundary:** All downloaded lists are parsed purely as text/JSON DATA (`eval`/`new Function`/`#%#`/unverified scriptlets strictly rejected; strict bracket/brace/token guards on CSS selectors; HTTPS-only metadata & payloads; SHA-256 + ECDSA P-256 verification before activation).
- **Secret & Source-Map Scan:** `0` `.map` files in `dist/`; `0` private key parameters or live credentials in `core/`, `platform-chrome/`, `dist/sw.js`, or `dist/offscreen.js`.
- **Privacy Guarantee:** Zero browsing history or URLs uploaded during ad blocking or filter updates (`UpdateState` diagnostics expose status/version/timestamps only).

---

## 7. Website Compatibility & External Benchmark Validation

- **Controlled Chromium Workflows (`perf-benchmark.mjs`):** `6/6` passed (`article` news layout + image intact while `.adsbygoogle` hidden; `login` email/password inputs & submit operational; `cart` `session_id=abc123&qty=2` & checkout button preserved while `fbclid` stripped; `video` `<video>` shell & controls preserved while 3p `doubleclick.net` preroll blocked; `search` organic results preserved while `[data-sponsored]` hidden; `spa` `pushState` navigation hides dynamic ads while rendering new feed content).
- **Vitest Test Suite:** **55 / 55 files, 411 / 411 tests passing** (including new [`phase-e-update-lifecycle.test.ts`](../../../extension/tests/phase-e-update-lifecycle.test.ts) & [`phase-e-syntax-and-compatibility.test.ts`](../../../extension/tests/phase-e-syntax-and-compatibility.test.ts)). Note: legacy tests [`engine-hardening.test.ts`](../../../extension/tests/engine-hardening.test.ts) and [`phase-d-filter-validation.test.ts`](../../../extension/tests/phase-d-filter-validation.test.ts) were updated solely on rules whose status legitimately changed from unsupported to supported (`$method=post` and domain-scoped `#@#` exceptions), replacing them with genuinely unsupported controls (`$redirect=noop.mp4` and `:has-text(...)`).
- **Internal Ad Coverage Audit:** **133 / 133 (100%) blocked**, `0` false positives across 22 safe controls.
- **Chromium E2E + Accessibility (`npm run test:e2e`):** Passed (dark/light `axe-core` WCAG 2.2 AA, offscreen crypto backup, consent opt-out, threat interstitial, element picker, scriptlet boundary, factory reset).
- **Live Turtlecute Benchmark (`benchmark-turtlecute.mjs`):** **129 / 130 (99.23%)** preserved (`127` `ERR_BLOCKED_BY_CLIENT`, `0` non-AUVYQ failures, `metrika.yandex.ru` intentionally unblocked).

---

## 8. Remaining Limitations (Documented Honestly)

1. **`metrika.yandex.ru` (`1 / 130`):** Remains intentionally unblocked at apex console host parity with EasyPrivacy / HaGeZi Multi LIGHT (third-party Yandex tracking endpoints stay blocked).
2. **Unsupported Extended / JS Filtering Constructs (`4,144` rules):** `$popup` (`2,760`), `$document` block (`563`), AdGuard `#?#`/`#%#`/`#$#` (`293`), procedural `:has-text()`/`:style()` (`454` combined `cosmetic-syntax`), unsupported scriptlets (`26`), custom surrogates (`16`), `$csp` (`5`), and `$badfilter` (`1`) remain unsupported by design under MV3 declarative rules without dynamic code evaluation.
3. **Runtime Signed Update Hosting:** AUVYQ's signed manifest verification (`channel.ts`) + atomic DNR rollback (`lifecycle.ts`) are fully implemented and test-verified, while live scheduled remote updates await configuration of a hosted signed CDN `UpdateState.endpoint` (currently empty `''` by default for offline/local-first operation).
4. **Live Web Coverage:** Controlled fixture tests verify representative workflows cleanly; compatibility with every live third-party site on the open web cannot be universally guaranteed due to site-specific script variations.
5. **Cross-Browser Support:** Firefox / Safari remain `DEFERRED_BY_USER` (Part 11).
