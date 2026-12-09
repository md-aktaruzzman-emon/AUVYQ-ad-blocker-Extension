# Phase A — Production Build Optimization & Version Consistency Report

**Date:** 2026-12-09  
**Extension Version:** `0.4.0`  
**Build Pipeline:** [`extension/esbuild.mjs`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/esbuild.mjs)

---

## 1. Root Cause of Original Build Bloat

Previously, `copyStatic()` inside [`extension/esbuild.mjs`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/esbuild.mjs) copied the entire `extension/data/` and `extension/assets/` trees verbatim into `extension/dist/`. That bundled **45,338,589 bytes** of offline ML datasets and evaluation corpora (`dist/data/ml/`, including `top-1m.csv`, `phishing-domains-ACTIVE.txt`, `top-1m.csv.zip`, `dataset.local.json`, `candidates/`, and `baseline/`) alongside **2,110,076 bytes** of repository Markdown banners (`assets/banner.png` and `assets/banner.svg`) directly into the shipped extension artifact (`48,656,022` bytes total).

---

## 2. Production Asset Allowlist Implementation

Replaced unrestricted `assets/` and `data/` directory copies in [`extension/esbuild.mjs`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/esbuild.mjs) with explicit runtime allowlists:

| Category | Included in `dist/` | Purpose at Runtime | Excluded from `dist/` (Kept in Repo Source) |
| :--- | :--- | :--- | :--- |
| **Runtime Scripts & Pages** | `sw.js` (`424.6kb`), `offscreen.js` (`11.2kb`), `manifest.json`, `offscreen.html`, `content/`, `ui/` | Core MV3 service worker, offscreen crypto vault, content scripts, UI | None |
| **Filter & Rule Assets** | `rules/` (815 rules across 5 JSON files), `resources/` (`1x1.gif`, `noop.js`), `licenses/` | Native DNR blocking and GPL/CC license attributions | `vendor/` raw lists remain source-only (compiled into `rules/` & `data/`) |
| **Runtime `data/` Allowlist** | `data/cosmetic/`, `data/scriptlets/`, `cookie-classification.json`, `default-filters.txt`, `filter-metadata.json`, `malicious-domains.json`, `scriptlet-map.json`, `top-domains.json`, `tracking-params.json` | Default pack activation, domain normalization, cosmetic selectors, scriptlets, cookie & threat intelligence | **`data/ml/`** (`45.34 MB` offline training corpora, raw feeds, baseline & candidate evaluation archives, `*.local.json`) |
| **Runtime `assets/` Allowlist** | `icon16.png`, `icon32.png`, `icon48.png`, `icon128.png`, `logo.svg`, `logo-light.svg`, `logo-dark.svg`, `logo-mono.svg`, `wordmark.svg` | Extension toolbar/manifest icons & UI marks | **`assets/banner.png` (`2.09 MB`)**, **`assets/banner.svg` (`19.9 KB`)** (used only by `README.md`) |

Source ML directories (`extension/data/ml/`) and tooling (`extension/tools/train-ml-model.mjs`, `extension/tools/ml-data/*.mjs`) remain untouched on disk and continue reading directly from `extension/data/ml/`.

---

## 3. Package Size Comparison (Measured)

| Metric | Before Phase A | After Phase A | Change |
| :--- | ---: | ---: | :---: |
| **Total `extension/dist/` Size** | `48,656,022` bytes (~48.66 MB) | **`1,124,118` bytes (~1.12 MB / 1.07 MiB)** | **-97.69%** |
| **`dist/sw.js` Bundle Size** | `425.0 kb` (`435,160` bytes) | **`424.6 kb` (`434,799` bytes)** | `-0.4 kb` |
| **`dist/offscreen.js` Bundle Size** | `11.2 kb` | **`11.2 kb`** | `0.0 kb` |
| **Largest File in `dist/`** | `data/ml/real-world/raw/top-1m.csv` (`22,697,230` bytes) | `dist/sw.js` (`434,799` bytes) | `< 1 MiB` target satisfied |

**1.5 MB Target Status:** **Achieved** (`1.12 MB` decimal / `1.07 MiB` binary).

---

## 4. Single-Source Version Consistency & Validation Hardening

1. **Removed Stale `v0.3.0` Flash & Duplicate HTML Versions:** Replaced hardcoded version literals in [`extension/ui/popup/popup.html`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/ui/popup/popup.html) (`v0.3.0` on `#brand-version`) and [`extension/ui/dashboard/dashboard.html`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/ui/dashboard/dashboard.html) (`.brand-badge`, `#about-version-badge`, `#about-version`) with `data-version-template` attributes.
2. **Build-Time & Runtime Hydration:** `stampDistVersions()` in [`esbuild.mjs`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/esbuild.mjs) stamps `manifest.json` `.version` (`0.4.0`) directly into `dist/ui/` HTML at build time, while `popup.js` and `dashboard.js` continue reading `chrome.runtime.getManifest().version` dynamically.
3. **Validator Hardening:**
   - [`tools/validate-manifest.mjs`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tools/validate-manifest.mjs) asserts `package.json.version === manifest.json.version`, confirms stamped `v0.4.0` in `dist/ui/` HTML, and rejects any `v0.3.x` literals.
   - [`tools/validate-resources.mjs`](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tools/validate-resources.mjs) rejects `dist/data/ml`, `dist/assets/banner.*`, `*.local.json`, and any single `dist/` file exceeding `1 MiB` (`1,048,576` bytes).
