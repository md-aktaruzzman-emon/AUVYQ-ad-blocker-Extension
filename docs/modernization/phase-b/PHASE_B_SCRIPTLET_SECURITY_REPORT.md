# AUVYQ Phase B — Scriptlet & FP Shield Security Report

**Date:** 2026-12-09  
**Components Audited & Hardened:**
- `extension/content/scriptlet-dispatch.js` & `extension/content/scriptlet-dispatch.d.ts`
- `extension/content/fp-shields.js` & `extension/content/fp-shields.d.ts`
- `extension/platform-chrome/scripting/main-world-bridge.ts`
- `extension/content/cosmetic-injector.js`
- `extension/manifest.json`
- `extension/sw.ts`

---

## 1. Root Cause Confirmed via TDD Red Phase

Before edits, running `extension/tests/phase-b-scriptlet-boundary.test.ts` inside an isolated `vm.runInContext` simulated page environment proved the exact exploit chain reported in `INITIAL-PROJECT-AUDIT.md`:

1. `manifest.json` loaded `content/scriptlet-dispatch.js` and `content/fp-shields.js` statically in `world: "MAIN"`.
2. `scriptlet-dispatch.js` broadcast an internal authorization token (`authNonce`, e.g., `'k1kea34emcjmxfqp40l'` in deterministic test run) on `window.dispatchEvent(new CustomEvent('auvyq-scriptlet-ready', ...))`.
3. Any synchronous or early page listener intercepted that nonce before `cosmetic-injector.js` finished its async `GET_DISPATCH` round-trip and dispatched a forged `auvyq-scriptlets` event—both hijacking scriptlet execution and exhausting the one-shot listener.
4. `fp-shields.js` likewise relied on `auvyq-fp-config` / `auvyq-fp-ready` DOM `CustomEvent` handshakes in `MAIN` world.

---

## 2. Hardened Implementation

### A. Pure Self-Contained ESM Runners (`scriptlet-dispatch.js` & `fp-shields.js`)
- Removed **all** `CustomEvent` listeners/emitters (`auvyq-scriptlet-ready`, `auvyq-scriptlets`, `auvyq-fp-config`, `auvyq-fp-ready`), `authNonce` generation, and `window.__auvyq*` globals.
- Exported `applyScriptletsMainWorld(rawEntries)` and `applyFpShieldsMainWorld(rawFlags)` as 100% self-contained functions with zero outer lexical dependencies so `chrome.scripting.executeScript({ func, args })` serializes cleanly via `func.toString()`.
- Added non-enumerable deduplication guards (`__dispatch_applied_keys__` and `__shield_applied_flags__`) on `globalThis` so repeated navigation or fallback triggers never double-wrap prototypes (`no-xhr-if`, `WebGLRenderingContext`, `navigator`, `screen`, `canvas`, `AudioBuffer`, `Performance.prototype.now`).
- Re-validated scriptlet names and argument shapes independently inside `applyScriptletsMainWorld` as defense-in-depth (`set-constant`, `no-fetch-if`, `no-xhr-if`, `json-prune`, `abort-on-property-read`, `abort-on-property-write`, `abort-current-inline-script`, `remove-attr`, `remove-class`, `no-setTimeout-if`, `no-setInterval-if`, `trusted-set-cookie` etc. within `validateScriptlet()`).

### B. Service-Worker Bridge (`platform-chrome/scripting/main-world-bridge.ts`)
- `deployMainWorldForFrame({ tabId, frameId, url, settings, documentId })` validates:
  - Non-negative integer `tabId` and `frameId`.
  - Strict `http:` / `https:` URL protocol check (rejects `chrome:`, `chrome-extension:`, `about:`, `file:`, malformed URLs).
  - Normalized host check, `settings.masterEnabled`, and `isSitePaused(settings, host)`.
  - Bounded 256-entry `documentId` deduplication (`recentDocumentIds`) preventing duplicate execution between `webNavigation.onCommitted` and `GET_COSMETIC` fallback.
- `resolveDispatchEntriesForHost(host, settings)` validates every pack/static scriptlet entry via `validateScriptlet(name, rawArgs)` and enforces `LIMITS.dispatchEntriesPerHost`.
- `resolveFpShieldsForHost(host, settings)` resolves per-module boolean flags safely from extension settings only (`canvas`, `webgl`, `navigator`, `screen`, `timing`).
- Executes both runners via `chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, world: 'MAIN', injectImmediately: true, func, args })`, treating transient frame-close/navigation errors cleanly without crashing SW listeners.

### C. Manifest, IPC & SW Cleanup
- Removed static `MAIN`-world `content_scripts` entries from `extension/manifest.json`.
- Removed `GET_DISPATCH` and `GET_FP_SHIELDS` from `CONTENT_SCRIPT_ALLOWED_TYPES`, `types/messages.ts`, `cosmetic-injector.js`, `handlers-privacy.ts`, and `handlers-filters.ts`.
- Triggered `deployMainWorldForFrame` on `chrome.webNavigation.onCommitted` (`sw.ts`, supporting main frames and subframes where `frameId >= 0`), plus a safe idempotent `GET_COSMETIC` fallback in `handlers-filters.ts`.

---

## 3. Verification Summary

- `tests/phase-b-scriptlet-boundary.test.ts` (`4/4` passing): proves zero DOM event leakage, zero `authNonce` / `CustomEvent` occurrences across content scripts and manifest, host pause/protocol enforcement, `documentId` deduplication, and non-duplication under forged `CustomEvent` spam.
- `tests/fp-shields.test.ts` (`5/5` passing) & `tests/fingerprinting-protection.test.ts` (`8/8` passing) & `tests/scriptlet-security.test.ts` (`7/7` passing).
- Real Chromium MV3 E2E (`tools/e2e-browser-qa.mjs` -> `verifyPhaseBHardening`): verified against `http://127.0.0.1` test server with early `addInitScript` DOM hooks confirming `0` captured handshake events and forged `auvyq-scriptlets` / `auvyq-fp-config` failing to mutate `window`.
