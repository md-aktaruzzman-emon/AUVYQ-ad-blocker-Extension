# Phase A — Dependency Security Review

**Date:** 2026-12-09  
**Source Evidence:** `npm --prefix extension audit --json` against [`extension/package.json`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/package.json) and `extension/package-lock.json`.  
**Policy Applied:** Per Phase A requirements, zero dependencies were upgraded blindly during build optimization so unrelated breaking changes do not mask MV3 functional behavior.

---

## 1. Runtime vs Development Dependency Scope

- **Shipped Extension Production Dependencies (`npm audit` metadata `prod: 1`, `dev: 206`):** `extension/package.json` declares **zero third-party runtime packages (`dependencies` is omitted)**; all runtime logic in `dist/sw.js` and `dist/offscreen.js` is first-party TypeScript/WebCrypto code compiled by esbuild, with **`devDependencies` only** (`@eslint/js`, `@types/node`, `axe-core`, `esbuild`, `eslint`, `globals`, `playwright-core`, `typescript`, `vitest`).
- **Exposure Verdict:** **Zero of the 9 audit advisories ship inside the Chrome extension (`extension/dist/`)** or execute in a user's browser. All 9 apply solely to local Node.js development/testing/bundling environments.

---

## 2. Inventory of Reported DevTooling Advisories (`9` Total)

| Package | Scope | Ships in `dist/`? | Audit Severity | Affected Range / Advisories | Notes & Recommended Future Remediation |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `vitest` (`2.1.x`) | Direct `devDependencies` (Test runner) | No | Critical | `<3.2.6` (`GHSA-5xrq-8626-4rwp` Vitest UI server arbitrary file read/exec), `GHSA-82fw-gwwq-j7x9` + transitive `vite`/`tinypool`/`@vitest/mocker` | Upgrade `vitest` to `5.1.2+` (semver major) in a dedicated tooling PR; never expose Vitest UI server on untrusted networks. |
| `tinypool` | Transitive under `vitest` | No | Critical | `<=2.1.1` (`GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr` worker option prototype pollution) | Resolved alongside `vitest` major upgrade (`5.1.2+`). |
| `cross-spawn` | Transitive dev CLI dependency | No | Critical | `7.0.0 - 7.1.0` (`GHSA-ghv9-86vm-4v8m`, `GHSA-m6qr-m48x-3xhh`, `GHSA-w3gc-668g-rf8f` Windows cmd arg injection) | `npm audit fix` (patch-compatible lockfile refresh in dedicated dependency update task). |
| `vite` | Transitive under `vitest` | No | High | `<=6.4.3` (`launch-editor` UNC/Windows issues & `fs.allow`/`fs.deny` dev server bypasses) | Resolved via `vitest` major upgrade. |
| `source-map-js` | Transitive dev dependency | No | High | `1.0.0 - 1.2.1` (`GHSA-68fv-2mgg-jv7q` source-map offset DoS) | `npm audit fix` in dedicated dependency update task. |
| `brace-expansion` | Transitive dev glob dependency | No | High | `<=1.1.20` (`GHSA-qhr7-859c-m2p7`, `GHSA-6j4f-fj2g-mc7p`, `GHSA-q2hr-2g5m-vwhr` ReDoS / recursion) | `npm audit fix` in dedicated dependency update task. |
| `esbuild` (`0.24.x`) | Direct `devDependencies` (Bundler & transitive under `vite`) | No | Moderate | `<=0.24.2` (`GHSA-67mh-4wv8-2f99` dev serve CORS request issue) | AUVYQ invokes `esbuild.build()` CLI/API locally rather than `serve()`, keeping immediate risk minimal; upgrade cleanly alongside `vitest` (`esbuild@0.28.2+`). |
| `@vitest/mocker` | Transitive under `vitest` | No | Moderate | `<=4.1.11` (`GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8`) | Resolved alongside `vitest` major upgrade. |
| `vite-node` | Transitive under `vitest` | No | Moderate | `<=2.2.0-beta.2` (inherits `vite`) | Resolved alongside `vitest` major upgrade. |

---

## 3. Conclusion

No dependency creates an immediate runtime exposure inside Chrome MV3 `dist/`. Scheduling a separate maintenance PR to run `npm audit fix` plus a deliberate `vitest` + `esbuild` major migration (re-verifying mocks and Playwright E2E) avoids conflating Phase A packaging cleanup with breaking test-runner changes.
