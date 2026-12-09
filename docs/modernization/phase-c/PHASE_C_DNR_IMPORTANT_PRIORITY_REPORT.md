# AUVYQ Phase C — `$important` Filter Priority & DNR Semantics Report

**Date:** 2026-12-09  
**Modified Files:**
- `extension/types/schemas.ts`
- `extension/core/validation/schemas.ts`
- `extension/core/rule-parser/parser.ts`
- `extension/core/rule-compiler/compiler.ts`
- `extension/core/rule-manager/rule-manager.ts`
- `extension/tools/compile-filters.mjs` (+ `compile-filters.d.mts`)

---

## 1. Defect Fixed

Previously, `parseNetwork` in `parser.ts` accepted `$important` with an empty comment block and discarded it, `canonicalKey()` omitted `$important` (deduplicating `||ad.example^` and `||ad.example^$important` together), `compileRulesDetailed` ignored `$important` in priority assignment, and `compileUserRule` + `compile-filters.mjs` did not strip or honor `$important`.

---

## 2. Deterministic 4-Tier DNR Priority Mapping

Chrome `declarativeNetRequest` resolves conflicting matching rules strictly by highest numeric `priority` across active rules. Within each existing `PRIORITY_RANGES` allocation, Phase C maps 4 disjoint tiers without overflowing or colliding with hotfix (`8000..8999`) or session overrides (`10000..10999`):

| Tier | Filter Rule Semantics | Dynamic Pack (`1000..7999`) | User Custom (`9000..9999`) | Bundled Static (`1..999`) |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Normal `block` / `redirect` / `modifyQuery` | `1000..6999` | `9000` | `1` |
| 2 | Normal `@@` exception (`allow`) | `7000..7499` | `9500` | `2` |
| 3 | `$important` `block` / `redirect` / `modifyQuery` | `7500..7749` | `9700` | `3` |
| 4 | `@@...$important` (`allow` + `$important`) | `7750..7999` | `9900` | `4` |

Site-pause session allow rules (`10050` in `platform-chrome/dnr-adapter/adapter.ts`) remain strictly above all static, pack, and custom `$important` tiers so explicit user site pauses continue to function reliably.

---

## 3. Unsupported Syntax Diagnostics & Documented DNR Limitations

- Added `diagnoseUnsupportedRule(rawLine)` in `parser.ts` to report exact rejection reasons (`unsupported-option:<opt>`, `cosmetic-exception-unsupported`, `adguard-extended-syntax-unsupported`, `forbidden-control-char`, `invalid-pattern-or-syntax`).
- **DNR Platform Limitation Documented:** Chrome DNR does not natively distinguish Adblock-specific modifier weights beyond integer `priority` and action precedence (`allowAllRequests` vs `allow` vs `redirect` vs `block`), and CSS `!important` in cosmetic rules remains orthogonal to network `$important` (preserved strictly separate).
