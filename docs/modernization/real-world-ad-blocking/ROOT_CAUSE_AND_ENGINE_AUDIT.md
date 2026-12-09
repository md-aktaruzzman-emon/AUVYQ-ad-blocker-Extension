# Root-Cause Analysis & Filtering Engine Audit

## 1. Primary Cause of Low Real-World Coverage (45.4% -> 99.2%)

Inspection of [`extension/vendor/lists/`](../../../extension/vendor/lists/easylist.txt) and [`extension/data/filter-metadata.json`](../../../extension/data/filter-metadata.json) revealed that AUVYQ previously bundled tiny hand-generated snapshot excerpts (`easylist.txt`: 4.8 KB, `easyprivacy.txt`: 3.6 KB, `peter-lowe.txt`: 11.0 KB, `annoyances.txt`: 2.2 KB) totaling only **989 lines / 815 static DNR rules** (2.72% of Chrome's 30,000 guaranteed static rule capacity).

## 2. Verified Engine, Parser, Compiler & Architecture Defects Fixed

During stress-testing AUVYQ against real upstream EasyList (82,310 lines), EasyPrivacy (57,789 lines), Peter Lowe (3,600 lines), and HaGeZi Multi LIGHT (88,444 lines), six real defects were discovered, reproduced via failing TDD tests ([`engine-hardening.test.ts`](../../../extension/tests/engine-hardening.test.ts)), and fixed:

1. **Silent Option-Stripping Vulnerability ([`compile-filters.mjs`](../../../extension/tools/compile-filters.mjs)):**
   - **Defect:** `parseNetworkRule()` looped over `$options` and silently ignored unrecognized modifiers (`$method=`, `$mp4`, `$unknownopt`, `$document`), converting scoped rules into overbroad global domain/pattern blocks.
   - **Fix:** Added explicit support for valid DNR options (`1p`/`3p`, `object`, `match-case`, `from=`, `denyallow=`, `~resourceType` -> `excludedResourceTypes`, `rewrite=`/`redirect=` safe local resources, `@@$document` -> `allowAllRequests`) and strictly rejected unrecognized options with explicit `option:<name>` accounting.
2. **Regex `$/` Option-Split Corruption ([`parser.ts`](../../../extension/core/rule-parser/parser.ts) & [`compile-filters.mjs`](../../../extension/tools/compile-filters.mjs)):**
   - **Defect:** `lastIndexOf('$')` and `line.split('$')` corrupted regex rules ending in `$/` (e.g. `/^https:\/\/ads\.example\.com\/$/`) by splitting inside the regex anchor.
   - **Fix:** Added regex-aware option splitting (`/^(\/(?:\\.|[^/])+\/)(?:\$(.*))?$/`) distinguishing `/regex/` from path filters like `/ads.js$script`.
3. **Scarce Chrome Regex Quota Exhaustion ([`parser.ts`](../../../extension/core/rule-parser/parser.ts)):**
   - **Defect:** `parseNetwork()` compiled ordinary wildcard/path rules (`/ads.js`, `||host/path*`) into `regexFilter`, needlessly consuming Chrome's strict `1,000`-rule regex budget (`REGEX_RULE_CAPACITY = 900`).
   - **Fix:** Route non-regex ABP rules cleanly to Chrome DNR's native `urlFilter` (`||`, `|`, `*`, `^`) and reserve `regexFilter` strictly for `/regex/` rules.
4. **DNR Hostname Validation & Overly Broad `main_frame` Defaults ([`compile-filters.mjs`](../../../extension/tools/compile-filters.mjs)):**
   - **Defect:** Pure-domain rules accepted ports/IPs into `requestDomains` (rejected by Chromium's DNR validator) and left `resourceTypes` undefined (blocking `main_frame` navigation).
   - **Fix:** Added `isValidDnrHostname()`, fell back non-hostname anchors to `urlFilter`, defaulted pure-domain blocks to the non-`main_frame` 11-type set (`DEFAULT_RESOURCE_TYPES`), defaulted non-domain pattern blocks to `excludedResourceTypes: ['main_frame']`, batched identical pure-domain buckets (up to 200 domains/rule), and collapsed redundant subdomains within identical buckets.
5. **Cosmetic Child-Combinator Rejection & Negated Domain Leaks ([`packs.ts`](../../../extension/core/cosmetic-engine/packs.ts), [`compile-filters.mjs`](../../../extension/tools/compile-filters.mjs)):**
   - **Defect:** `packs.ts` `FORBIDDEN_SELECTOR_TOKENS` contained `'>'`, rejecting valid CSS child combinators (`.feed > .sponsored-card`) even though its character allowlist regex permitted `>`; `compile-filters.mjs` also wrote `~trusted.com` into `specific.json` keys and leaked `#@#`-exempted generic selectors (like `.video-ads`) into `generic.css`.
   - **Fix:** Removed `'>'` from `FORBIDDEN_SELECTOR_TOKENS`, excluded `~domain` entries cleanly, filtered root/extended syntax (`:style(`, `:remove(`, etc.), and stripped `#@#`-exempted generic selectors from `generic.css`/`generic.json`.
6. **Service Worker Bundle Bloat Prevention ([`observer.ts`](../../../extension/platform-chrome/request-observer/observer.ts), [`handlers-filters.ts`](../../../extension/platform-chrome/rpc/handlers-filters.ts)):**
   - **Defect:** Static `import` statements pulled all static ruleset JSONs and cosmetic JSONs directly into `dist/sw.js`, which would violate the `1 MiB` per-file ceiling and inflate SW startup latency once full community lists were compiled.
   - **Fix:** Switched `observer.ts` to ruleset-ID category lookup (keeping only `main.json` `9.4 KB`), and made `handlers-filters.ts` lazy-load `data/cosmetic/generic.json` and `specific.json` via `fetch(chrome.runtime.getURL(...))` — shrinking `dist/sw.js` from `469.2 kb` down to **`350.8 kb`**.
7. **Deterministic Static Ruleset Sharding ([`manifest.json`](../../../extension/manifest.json), [`lifecycle.ts`](../../../extension/platform-chrome/lifecycle/lifecycle.ts)):**
   - Partitioned compiled rulesets across **10 static rulesets** (`<= MAX_ENABLED_STATIC_RULESETS` = `10` in `quota.ts` and well below Chrome's 50-ruleset ceiling), keeping every shipped JSON file under `922 KB` (`< 1 MiB` limit in [`validate-resources.mjs`](../../../extension/tools/validate-resources.mjs)) and using **14,359** static DNR rules (`47.86%` of Chrome's `30,000` guaranteed static limit).
