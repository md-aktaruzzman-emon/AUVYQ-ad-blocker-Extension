# AUVYQ Phase D — Approved Filter-List Source Verification & Conversion Validation

**Date:** 2026-12-09  
**Modified Files:**
- `extension/vendor/sources.json`
- `extension/tools/compile-filters.mjs` (+ `extension/tools/compile-filters.d.mts`)

---

## 1. Verified Source Registry (`extension/vendor/sources.json`)

| Source ID | Maintainer | Local Path | Actual Size & Lines | License & Attribution | Verified Date & Update Strategy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `easylist` | The EasyList Authors | `vendor/lists/easylist.txt` | `4,815` bytes (`231` lines) | GPLv3 / CC BY-SA 3.0 (`licenses/EASYLIST-LICENSE.txt`) | `2026-12-09` / `signed-offline-curated-snapshot` |
| `easyprivacy` | The EasyList / EasyPrivacy Authors | `vendor/lists/easyprivacy.txt` | `3,651` bytes (`111` lines) | GPLv3 / CC BY-SA 3.0 (`licenses/EASYPRIVACY-LICENSE.txt`) | `2026-12-09` / `signed-offline-curated-snapshot` |
| `peter-lowe` | Peter Lowe (`pgl@yoyo.org`) | `vendor/lists/peter-lowe.txt` | `11,000` bytes (`595` lines) | CC BY 3.0 (`licenses/PETER-LOWE-LICENSE.txt`) | `2026-12-09` / `signed-offline-curated-snapshot` |
| `annoyances` | Fanboy / EasyList Contributors | `vendor/lists/annoyances.txt` | `2,242` bytes (`79` lines) | GPLv3 / CC BY-SA 3.0 (`licenses/EASYLIST-LICENSE.txt`) | `2026-12-09` / `signed-offline-curated-snapshot` |

All upstream source URLs strictly enforce `https://`, maintain SHA-256 digests recorded in `data/filter-metadata.json`, and compile deterministically into static JSON DNR rulesets without remote code execution.

---

## 2. Hardened Static Compiler Conversion & RE2 Validation (`compile-filters.mjs`)

1. **RE2 Lookaround & Backreference Rejection (`regex:invalid-re2`):** Static regex patterns containing unsupported PCRE constructs (`(?=`, `(?!`, `(?<=`, `(?<!`, or `\1`–`\9` backreferences) are rejected before emitting Chrome DNR `regexFilter` rules.
2. **Explicit Unsupported Syntax Categorization (`unsupportedBreakdown`):**
   - `cosmetic:exception-unsupported` (`#@#`)
   - `cosmetic:adguard-syntax` (`#@%`, `#$%`, `#%#`, `#?#`, `#$?#`)
   - `procedural-cosmetic` (`:has()`, `:has-text()`, `:-abp-has()`, `:xpath()`)
   - `option:csp`, `directive:badfilter`, `directive:generichide`, `option:popup`, `option:inline`, `option:removeparam-blanket`
   - `regex:invalid-re2`, `regex:syntax-error`
3. **`$important` & Chrome DNR Quota Telemetry (`data/filter-metadata.json`):**
   - Tracks `importantRulesCount` across compiled rules and records explicit `dnrQuota`: `guaranteedStaticLimit: 30000`, `used: 815`, `remaining: 29185`, `utilizationPct: 2.72%`.
