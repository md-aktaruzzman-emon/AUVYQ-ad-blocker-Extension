# AUVYQ Phase B — Regression Verification & Build Report

**Date:** 2026-12-09  
**Directory:** `extension/` (`auvyq-extension@0.4.0`, Git base `209e5c2` + uncommitted Phase A & B edits)

---

## 1. Full Verification Suite Summary (After Final Code & Test Edit)

| Command | Outcome | Observed Metrics |
| :--- | :--- | :--- |
| `npm run typecheck` (`tsc --noEmit`) | **PASS** | `0` errors across all runtime, bridge, and test modules with `noUnusedLocals` & `noUnusedParameters` active |
| `npm run lint` (`eslint .`) | **PASS** | `0` errors / `0` warnings across JS/MJS surfaces (including rewritten `scriptlet-dispatch.js`, `fp-shields.js`, `cosmetic-injector.js`, `dashboard.js`, `e2e-browser-qa.mjs`) |
| `npm test` (`vitest run`) | **PASS** | **`43/43` test files, `362/362` tests passed** (includes `4` new B1/B2 tests + `4` new B3/B4 tests) |
| `npm run build` (`node esbuild.mjs`) | **PASS** | `dist/sw.js` **`448.2kb`**, `dist/offscreen.js` **`11.2kb`**; total `dist/` package = **`1,229,051` bytes (~`1.23 MB` / `< 1.5 MB` target)** |
| `npm run validate` | **PASS** | `Manifest validation passed.` & `Resource validation passed.` (zero excluded offline ML corpora shipped; all `26` files in `extension/data/ml/` preserved intact) |
| `node tools/ad-coverage-audit.mjs` | **PASS** | **`133/133` (`100%`) blocked**, `0` missed, `32` iframe blocks, **`0` false positives** across all `22` legitimate control items |
| `npm run test:e2e` (`node tools/e2e-browser-qa.mjs`) | **PASS** | Passed with `0` console/page errors: Onboarding, Popup, all 9 Dashboard panels (light & dark desktop + `375x812` mobile WCAG 2.2 AA), Site Report, Threat Interstitial, Offscreen encrypted backup round-trip, Element Picker `Esc`, Cookie Consent opt-out, **Phase B scriptlet boundary forgery probe, and Phase B two-step Factory Reset confirmation & storage wipe** |

---

## 2. Size & Scope Notes

- **Production Bundle Delta (`Phase A` -> `Phase B`):** `dist/sw.js` increased slightly from `424.6kb` to `448.2kb` (`dist/` total from `1,124,118` bytes to `1,229,051` bytes) because `sw.js` now bundles `main-world-bridge.ts`, `applyScriptletsMainWorld`, `applyFpShieldsMainWorld`, and static `dispatch.json` lookups directly for `chrome.scripting.executeScript` delivery. Total extension footprint stays well below the `1.5 MB` target (`1.23 MB`).
- **E2E Note:** During an intermediate run, `verifyReportAndThreatInterstitial` hit a transient 30s wait timeout once before passing cleanly (`Duration: 25s`, `exit code 0`) on immediate full re-run without code edits.
- **No Unrelated Scope Added:** No Firefox/Safari changes were introduced; no Phase C items were started; no commits or GitHub pushes were made.
