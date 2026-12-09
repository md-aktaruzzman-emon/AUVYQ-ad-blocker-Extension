# Phase A — Verified Dead Code & Unused Symbol Removal Report

**Date:** 2026-12-09  
**Method:** Repository-wide static reference search + TypeScript `--noUnusedLocals --noUnusedParameters` verification (`tsc`).

---

## 1. Runtime Dead Code Removed (`core/rule-manager/rule-manager.ts`)

Verified across all source, tool, and test files that [`extension/core/rule-manager/rule-manager.ts`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/rule-manager/rule-manager.ts) retains active consumers (`custom-rules.ts`, `filtering-effectiveness.test.ts`, `phase1-p0-fixes.test.ts`) ONLY for `USER_RULE_ID_MIN`, `USER_RULE_ID_MAX`, `compileUserRule`, and `conditionFingerprint`.

Removed verified dead items superseded by [`platform-chrome/dnr-adapter/adapter.ts`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/platform-chrome/dnr-adapter/adapter.ts):
1. Unused import line 19: `classifyRuleSafety`, `protectUserRules`, `SAFE_DYNAMIC_CAPACITY`, `UNSAFE_DYNAMIC_CAPACITY` from `../quota-manager/quota.js`.
2. Unreferenced interface `RuleSyncOutcome` and unreferenced function `syncDynamicRulesAtomically` (0 callers anywhere in repository).
3. Unreferenced helper `createSitePauseSessionRule` (0 callers; live site pauses are managed by `setSitePause` in `adapter.ts`).

---

## 2. Other Runtime Unused Symbols & Dead Bindings Cleaned

| File | Symbol Removed / Cleaned | Rationale & Behavior Preservation |
| :--- | :--- | :--- |
| [`core/rule-compiler/compiler.ts`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/rule-compiler/compiler.ts) | `CATEGORY_ORDER`, `conditionKey` | Leftover internal helpers from prior compiler pass (`canonicalKey` performs deduplication and sorting). Zero references. |
| [`core/rule-parser/parser.ts`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/rule-parser/parser.ts) | Unused local `important` variable | Removed write-only local variable while keeping `option === 'important'` accepted in the parser branch so Phase C can add priority elevation cleanly without altering current rule counts. |
| [`platform-chrome/cookie-guard/guard.ts`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/platform-chrome/cookie-guard/guard.ts) | Parameter `tabId` -> `_tabId` | Preserved exported signature `cleanupForTab(settings, _tabId, observedTrackerHosts)` cleanly ahead of Phase C cookie guard scoping. |
| [`platform-chrome/lifecycle/lifecycle.ts`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/platform-chrome/lifecycle/lifecycle.ts) | Unused import `validateSettings` | Validation happens inside `loadSettings()` and `saveSettings()`. |
| [`core/ml/builtin-ai.ts`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/builtin-ai.ts) | Unused type import `ThreatSignal` | Not referenced inside `builtin-ai.ts`. |
| [`types/messages.ts`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/types/messages.ts) | Unused type imports `Snapshot`, `ThreatLogEntry` | Still exported from `types/schemas.ts`; unused inside `messages.ts`. |

---

## 3. Test File Cleanup (Zero Assertions Weakened or Removed)

Cleaned unused imports across 11 Vitest suites and prefixed two intentionally unused mock arguments (`_state`, `_title` in `tests/website-compatibility.test.ts`):
- `tests/advanced-features.test.ts`: `validateCustomRuleInput`, `computePayloadDigest`
- `tests/ai-ml-architecture.test.ts`: `FEATURE_WEIGHTS`, `MODEL_INTERCEPT`, `classify`, `generateDeterministicExplanation`, `DomFeatures`
- `tests/cookie-protection.test.ts`: `classifyCookieDomain`, `sweepTrackerCookies`, `cookieUrl`
- `tests/phase1-enhancements.test.ts`: `PRIVILEGED_MESSAGE_TYPES`
- `tests/phishing-detection.test.ts`: `detectHomoglyph`, `typosquatCheck`, `PROTECTED_BRANDS`
- `tests/privacy-score.test.ts`: `PRIVACY_LIMITATIONS`, `defaultSettings`
- `tests/quota.test.ts`: `UNSAFE_DYNAMIC_CAPACITY`, `REGEX_RULE_CAPACITY`
- `tests/service-worker-lifecycle.test.ts`: `setCachedSettings`, `Settings`
- `tests/storage-migration.test.ts`: `detectVersion`
- `tests/tracker-protection.test.ts`: `TRACKER_REGISTRY`
- `tests/update-channel.test.ts`: `importVerifyKey`
- `tests/website-compatibility.test.ts`: prefixed `_state`, `_title` in `mockHistory`.
