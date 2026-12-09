# AUVYQ Phase B — Complete Factory Reset Engineering Report

**Date:** 2026-12-09  
**Components Modified:**
- `extension/platform-chrome/rpc/handlers-system.ts`
- `extension/platform-chrome/rpc/handlers.ts`
- `extension/core/rule-manager/custom-rules.ts`
- `extension/platform-chrome/dnr-adapter/adapter.ts`
- `extension/core/stats/snapshot.ts`
- `extension/platform-chrome/request-observer/observer.ts`
- `extension/core/storage/idb.ts`
- `extension/sw.ts`
- `extension/ui/dashboard/dashboard.html`, `dashboard.css`, `dashboard.js`

---

## 1. Defects Identified & Fixed

Before Phase B, `CLEAR_AUVYQ_DATA`:
- Omitted `STORAGE_KEYS.customRules` and `STORAGE_KEYS.cosmeticBypass` when clearing `chrome.storage.local`.
- Left user-created dynamic DNR rules (`USER_RULE_ID_MIN..MAX`, `10000..19999`) active in `chrome.declarativeNetRequest`.
- Left AUVYQ-owned session pause rules (`10000..10999`, `30000`) active.
- Did not clear `chrome.storage.session`, IndexedDB `'kv'`, `request-observer` maps, `main-world-bridge` document IDs, cosmetic caches, pack rule categories, `defaultPackChecked`, pending `stats` queue, or the ML inference LRU cache.
- Swallowed DNR errors inside `applyPackDiff` and resolved `{ cleared: true }` even on partial failure.
- Confirmed destructive action in UI with a single click and no explicit breakdown or acknowledgement gate.

---

## 2. Hardened Reset Pipeline (`CLEAR_AUVYQ_DATA`)

`CLEAR_AUVYQ_DATA` now runs serialized inside `settingsMutex.run(...)`:

1. **Storage Removal:** Removes every key in `Object.values(STORAGE_KEYS)` from `chrome.storage.local`.
2. **Session & IndexedDB Purge:** Calls `chrome.storage.session.clear()` (propagating errors) and `clearDatabaseStores()` to wipe `'kv'` in IndexedDB.
3. **Strict User & Pack DNR Purge:** Calls `clearAllCustomNetworkRulesStrict()` (removes IDs `10000..19999`, never swallowing failures) and checks `applyPackDiff([])` strictly (`if (packRes.rolledBack || packRes.error) throw`).
4. **Scoped Session Rule Purge:** Filters `chrome.declarativeNetRequest.getSessionRules()` through `isAuvyqSessionRuleId(id)` (`10000..10999` or `30000`), leaving non-AUVYQ session rules untouched.
5. **In-Memory Caches & Observer State:** Resets `stats.reset()`, `options?.onReset?.()` (`observer.reset()` + `resetMainWorldBridgeForTesting()` + `clearMlInferenceCache()`), `registerPackRuleCategories(new Map())`, `invalidateCosmeticCaches()`, and `resetDefaultPackChecked()`.
6. **Clean Default Restoration:** Writes `defaultSettings()` to `STORAGE_KEYS.settings`, reconfigures logging (`'warn', false`), re-applies `syncNetworkBlocking(true, settings)` (restoring balanced default rulesets and clean `auvyq_cosmetic_bypass`), runs `activateDefaultPackIfNeeded()`, `ensureAlarms()`, and `updateBadge(settings)`.

---

## 3. Destructive Reset UX & Dashboard State Sync

- `#clear-data-dialog` (`dashboard.html`) now enumerates explicit **Will be deleted**, **Will be restored**, and **Untouched** scopes plus an encrypted backup reminder.
- Added `#confirm-clear-ack` checkbox gating `#confirm-clear-btn.disabled` until checked, with full keyboard/Focus-trap support and WCAG 2.2 AA contrast/labels verified via `axe-core` in Chromium E2E.
- On completion, `dashboard.js` refreshes all loaded sections (`loadSettings`, `loadOverview`, `loadActivityPanel`, `loadCustomRulesPanel`, `loadCookies`, `loadThreats`, `loadDiagnostics`, `loadAiIntelligenceOverview`) so stale rules or settings never linger on screen.

---

## 4. Verification Summary

- `tests/phase-b-factory-reset.test.ts` (`4/4` passing): verifies complete wipe across storage/IDB/DNR/session rules/ML cache/pending stats, preservation of unrelated DNR (`55001`), unrelated session rule (`49999`), and `chrome.cookies`, consecutive idempotent resets, honest failure propagation on DNR & `session.clear()` failures, and RPC rejection (`isPrivilegedSender`) for untrusted content-script callers.
- `tools/e2e-browser-qa.mjs` (`verifyPhaseBHardening`): verified live in Chromium MV3 from UI modal gate -> `axe-core` audit -> confirmed reset -> `customRules` removal & `settings.preset === 'balanced'` restoration.
