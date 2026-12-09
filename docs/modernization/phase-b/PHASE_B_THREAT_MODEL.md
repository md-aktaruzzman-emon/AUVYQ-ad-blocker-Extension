# AUVYQ Phase B — Security Threat Model

**Date:** 2026-12-09  
**Target Platform:** Chrome Manifest V3 (`extension/`, Version `0.4.0`)  
**Scope:** Phase B Security Hardening (MAIN-World Scriptlet & FP Shield Trust Boundary, Complete Factory Reset, Destructive Reset UX, and `GET_AI_EXPLANATION` Schema Validation)

---

## 1. Security Boundaries & Trust Zones

```
[Web Page MAIN World] ── UNTRUSTED (full access to DOM, CustomEvent, window/globalThis, prototypes)
        ▲
        │ chrome.scripting.executeScript({ target: { tabId, frameIds }, world: 'MAIN', injectImmediately: true, func, args })
        │ (Structured-cloned arguments delivered directly by Chrome browser runtime)
        │
[ISOLATED Content Script: cosmetic-injector.js] ── SEMI-TRUSTED (shared DOM with page; NO scriptlet/FP authority)
        │
        │ chrome.runtime.sendMessage (RPC envelope v:1, strictly allowlisted for CONTENT_SCRIPT_ALLOWED_TYPES)
        ▼
[Service Worker: sw.ts + platform-chrome/*] ── TRUSTED EXTENSION BOUNDARY
        ▲
        │ chrome.runtime.sendMessage (extension-origin enforced by isPrivilegedSender)
        │
[Extension UI Surfaces: dashboard.js, popup.js, offscreen.ts] ── PRIVILEGED EXTENSION ORIGIN
```

---

## 2. Threats Identified & Mitigated in Phase B

| ID | Threat / Attack Vector | Pre-Phase-B Exposure | Mitigation Implemented | Residual Risk |
| :--- | :--- | :--- | :--- | :--- |
| **T-B1** | **Handshake Nonce Theft & One-Shot Scriptlet Denial-of-Service / Hijack** | `scriptlet-dispatch.js` generated `authNonce`, emitted `auvyq-scriptlet-ready` in `MAIN` world, and waited for a one-shot `auvyq-scriptlets` DOM `CustomEvent`. Hostile page JS could intercept `authNonce` synchronously, burn the one-shot listener, or trigger arbitrary allowlisted scriptlets. | Removed all static `MAIN`-world `content_scripts` entries and DOM event handshakes (`auvyq-scriptlet-ready`, `auvyq-scriptlets`, `authNonce`). Scriptlets now deploy exclusively from SW via `chrome.scripting.executeScript({ world: 'MAIN', injectImmediately: true, func: applyScriptletsMainWorld, args: [entries] })`. | Intrinsic MV3 race remains bounded by browser `webNavigation.onCommitted` / `GET_COSMETIC` timing (~few ms); hostile pages cannot forge or replay events at any time because no event listener exists. |
| **T-B2** | **Unauthenticated FP Shield Tampering in MAIN World** | `fp-shields.js` listened for page-visible `auvyq-fp-config` DOM events, allowing website scripts to re-configure or probe shield states. | Rewrote `fp-shields.js` as a pure ESM export `applyFpShieldsMainWorld(rawFlags)` injected solely via SW `chrome.scripting.executeScript({ world: 'MAIN' })`. Zero `CustomEvent` listeners or `auvyq-fp-ready` broadcasts remain. | None on control delivery; prototypes wrapped at injection time use non-enumerable `__shield_applied_flags__` guard. |
| **T-B3** | **Incomplete Factory Reset Leaving Orphaned User Rules & Stale Caches** | `CLEAR_AUVYQ_DATA` omitted `STORAGE_KEYS.customRules`, user DNR rules (`10000..19999`), AUVYQ session rules, IDB `'kv'` entries, in-memory observer/bridge state, ML LRU cache, and silently reported `{ cleared: true }` when DNR removal failed. | `CLEAR_AUVYQ_DATA` now executes inside `settingsMutex.run(...)`, removes all `Object.values(STORAGE_KEYS)`, clears `chrome.storage.session` and IndexedDB `'kv'`, purges user DNR IDs (`10000..19999`), pack rules, and AUVYQ-only session rules (`isAuvyqSessionRuleId`), resets stats/observer/cosmetic/ML caches cleanly, and throws honestly if any storage/DNR cleanup fails. | Encrypted external backups saved locally on the user's disk remain readable by design (preserving user data portability). |
| **T-B4** | **Accidental Destructive Wipe via Single-Click Modal** | `#clear-data-dialog` allowed immediate reset confirmation with a single click and showed only generic descriptive text. | Added explicit `.clear-reset-breakdown` scope summary and required `#confirm-clear-ack` checkbox gating `#confirm-clear-btn.disabled`. | Intentional confirmation still wipes local rules/settings (mitigated by backup reminder in modal). |
| **T-B5** | **Unsafe Caller Cast in `GET_AI_EXPLANATION`** | `handlers-security.ts` cast caller-supplied `payload['risk']` with `as unknown as RiskResult` without schema verification. | Enforced `validateRiskResult(payload['risk'])` before calling `generateLocalExplanation(...)`. | None for valid schema shapes; callers with malformed payloads fail with explicit validation error. |

---

## 3. Out-of-Scope Boundaries (Deferred / Preserved)

- **Browser-Wide Data Protection:** `chrome.cookies`, browser history, saved passwords, and bookmarks are strictly untouched during `CLEAR_AUVYQ_DATA` (`cookies.remove` is never invoked).
- **Non-AUVYQ DNR/Session Rules:** Only AUVYQ rule namespaces (`USER_RULE_ID_MIN..MAX`, pack rule IDs, and `isAuvyqSessionRuleId`) are deleted; unrelated dynamic/session rules (e.g., `55001`, `49999` in test harnesses) remain preserved.
- **Cross-Browser & Phase C Items:** Firefox compatibility remains `DEFERRED_BY_USER`; Phase C items (cookie sweep scoping, `$important`, cosmetic observer idle batching, popup countdown) were intentionally excluded to keep Phase B surgical.
