# AUVYQ Phase B — MAIN-World & ISOLATED-World Boundary Report

**Date:** 2026-12-09  
**Architecture Verification Scope:** Content Scripts, Service Worker RPC Router, Chrome Manifest V3 `scripting` Bridge

---

## 1. Architectural Shift: From Shared DOM Channel to Extension-Controlled Injection

| Dimension | Legacy Pre-Phase-B Design | Phase B Hardened Architecture |
| :--- | :--- | :--- |
| **Manifest Registration** | Static `world: "MAIN"` `content_scripts` in `manifest.json` | Static entries removed; injected dynamically by SW via `chrome.scripting.executeScript` |
| **Configuration Transport** | ISOLATED `cosmetic-injector.js` queried SW (`GET_DISPATCH` / `GET_FP_SHIELDS`) and sent `CustomEvent` across DOM | SW resolves & validates config directly, then passes structured-cloned `args` straight into `world: 'MAIN'` |
| **Authorization Mechanism** | Nonce string (`authNonce`) emitted in page-visible `CustomEvent` | Zero shared secrets; trust is enforced natively by Chrome's browser-process `scripting` API |
| **Website Forgery Surface** | Website JS could hook `auvyq-scriptlet-ready` / dispatch `auvyq-fp-config` | Website JS has zero callable listeners, zero shared tokens, and zero RPC access |
| **Frame & SPA Timing** | Relied on `cosmetic-injector.js` document polling and async handshake race | Triggered immediately on `webNavigation.onCommitted` (`injectImmediately: true`) for every `http:`/`https:` frame, with `documentId`-deduplicated `GET_COSMETIC` fallback |

---

## 2. Boundary Enforcement Rules Verified

1. **Unidirectional Trust:** Website JS -> Extension control flow for scriptlets or FP shields is strictly impossible (`CONTENT_SCRIPT_ALLOWED_TYPES` excludes `GET_DISPATCH`, `GET_FP_SHIELDS`, and all privileged state/reset actions like `CLEAR_AUVYQ_DATA`).
2. **Protocol & Target Guardrails (`deployMainWorldForFrame`):** Rejects non-integer `tabId`/`frameId`, `chrome:`, `chrome-extension:`, `about:`, `data:`, and `file:` URLs (`skipped: 'non-http'`).
3. **Host Paused / Disabled Semantics:** When `settings.masterEnabled === false` or `isSitePaused(settings, host) === true`, no MAIN-world scriptlet or FP shield injection executes (`skipped: 'inactive-or-paused'`).
4. **TypeScript Interop Without Code Duplication:** Added `extension/content/scriptlet-dispatch.d.ts` and `extension/content/fp-shields.d.ts` so `platform-chrome/scripting/main-world-bridge.ts` imports `applyScriptletsMainWorld` and `applyFpShieldsMainWorld` directly without duplicating runtime logic across `sw.js` and content bundles.
5. **Dual-World Test & Build Verification:** Verified via `tests/mv3-hygiene.test.ts` (`6/6`), `tests/rpc-security.test.ts` (`6/6`), `tests/phase-b-scriptlet-boundary.test.ts` (`4/4`), `tests/security-hardening.test.ts` (`10/10`), and production bundle check (`dist/sw.js` `448.2kb`, `dist/` total `1,229,051` bytes / `1.23 MB`).
