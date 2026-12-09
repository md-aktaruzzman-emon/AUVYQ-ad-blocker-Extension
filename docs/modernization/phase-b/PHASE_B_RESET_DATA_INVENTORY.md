# AUVYQ Phase B — Complete Data & Reset Inventory

**Date:** 2026-12-09  
**Source of Truth:** `extension/core/storage/schema.ts`, `extension/core/storage/idb.ts`, `extension/platform-chrome/dnr-adapter/adapter.ts`, `extension/core/rule-manager/custom-rules.ts`, `extension/platform-chrome/rpc/handlers-system.ts`

---

## 1. Storage & State Classification Matrix

| Store / Surface | Identifier / Range | Category | Action on `CLEAR_AUVYQ_DATA` | Rationale |
| :--- | :--- | :--- | :--- | :--- |
| `chrome.storage.local` | `STORAGE_KEYS.settings` (`settings`) | User-configurable settings | Removed, then rewritten with `defaultSettings()` (`balanced` preset) | Restores factory defaults cleanly |
| `chrome.storage.local` | `STORAGE_KEYS.customRules` (`customRules`) | User custom rules | Deleted (`removed` key) | Prevents orphaned cosmetic/network custom filters |
| `chrome.storage.local` | `STORAGE_KEYS.cosmeticBypass` (`auvyq_cosmetic_bypass`) | Fast cosmetic pause cache | Deleted, then refreshed by `syncNetworkBlocking()` (`pausedHosts: []`) | Eliminates stale site pauses cleanly |
| `chrome.storage.local` | `STORAGE_KEYS.snapshots` (`snapshots`) | User activity statistics | Deleted (`removed` key) | Clears historical ad/tracker counts |
| `chrome.storage.local` | `STORAGE_KEYS.siteStats` (`siteStats`) | Per-site protection stats | Deleted (`removed` key) | Clears per-domain history |
| `chrome.storage.local` | `STORAGE_KEYS.threatLog` (`threatLog`) | Threat detection log | Deleted (`removed` key) | Clears site threat history |
| `chrome.storage.local` | `STORAGE_KEYS.pack` (`pack`), `packRuleIds`, `packRuleCategories` | Filter pack state | Deleted (`removed` key); rebuilt via `activateDefaultPackIfNeeded()` | Resets dynamically pulled rule packs safely |
| `chrome.storage.local` | `STORAGE_KEYS.telemetryQueue`, `onboardingDone`, `updateState`, `tabThreats` | Telemetry / onboarding / update / UI metadata | Deleted (`removed` key) | Ensures clean fresh-install state |
| `chrome.storage.session` | All keys (e.g., `tabThreats:<tabId>`) | Ephemeral tab state | `chrome.storage.session.clear()` | Purges temporary per-tab threat & allow choices |
| IndexedDB (`auvyq`) | Object store `'kv'` | Cached artifacts / stats snapshots | `clearDatabaseStores()` (`idb.clear('kv')`) | Clears persistent off-quota local cache |
| Dynamic DNR | `USER_RULE_ID_MIN..MAX` (`10000..19999`) | User-created DNR rules | Removed via `clearAllCustomNetworkRulesStrict()` | Purges user DNR filters without ignoring errors |
| Dynamic DNR | Active pack rule IDs | Pack DNR rules | Removed via `applyPackDiff([])` | Re-aligned with clean default pack state |
| Dynamic DNR | Unrelated IDs outside AUVYQ allocation | System / external rules | **Preserved untouched** | Respects isolation of non-AUVYQ extensions/policies |
| Session DNR | `isAuvyqSessionRuleId(id)` (`10000..10999`, `30000`) | Timed site pauses / temporary rules | Removed selectively | Ends active temporary site unpauses |
| Session DNR | IDs outside AUVYQ session ranges | Unrelated session rules | **Preserved untouched** | Prevents side effects on other rules |
| Static DNR Rulesets | `balanced` preset rulesets | Built-in static rules (`815` DNR rules) | Resynced via `syncNetworkBlocking(true, defaultSettings())` | Keeps baseline protection functional post-reset |
| In-Memory SW Singletons | Pending stats queue, `request-observer`, `main-world-bridge` `recentDocumentIds`, cosmetic caches, `defaultPackChecked`, ML LRU cache | Runtime transient state | Flushed / reset cleanly | Prevents delayed timers from re-writing pre-reset stats |
| Browser Profile Data | `chrome.cookies`, browser history, passwords, bookmarks | Browser-managed user data | **Strictly Untouched** | Never wipes user browsing sessions or logins |
| Local Encrypted Backups | User-exported `.auvyq` files | Portable backup artifacts | **Untouched** (remain decryptable by password) | Preserves user recovery capability |
