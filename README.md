<p align="center">
  <img src="extension/assets/banner.svg" alt="AUVYQ — Advanced User Visibility & Privacy Quotient" width="100%">
</p>

<div align="center">

# AUVYQ

### Advanced User Visibility & Privacy Quotient — Local-First Chrome Ad Blocker, Privacy Shield & Threat Defense (Manifest V3)

**High-speed Chrome Manifest V3 content filtering and privacy protection using Chromium's native `declarativeNetRequest` engine, extension-controlled `MAIN`-world scriptlet injection, unified Cookie Guardian protection, RFC 3492 IDN & typosquatting defense, signed runtime threat intelligence, and an audited Int8 Logistic Regression classifier — all running locally on-device with zero cloud telemetry.**

<p align="center">
  <a href="https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3"><img src="https://img.shields.io/badge/Manifest%20V3-Chrome%20120%2B-0891b2?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Chrome Manifest V3"></a>
  <a href="extension/manifest.json"><img src="https://img.shields.io/badge/Version-v0.4.0-0ea5e9?style=for-the-badge" alt="Version 0.4.0"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.6%20Strict-3178c6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript Strict"></a>
  <a href="#testing-and-quality"><img src="https://img.shields.io/badge/Vitest-51%20Suites%20%7C%20391%20Tests-10b981?style=for-the-badge&logo=vitest&logoColor=white" alt="Vitest 51 Suites 391 Tests Passing"></a>
  <a href="#ai-ml-architecture"><img src="https://img.shields.io/badge/On--Device%20ML-v2.1.0--int8--lr%20(4.8%20KB)-6366f1?style=for-the-badge" alt="On-Device Int8 Logistic Regression"></a>
  <a href="#privacy-and-security"><img src="https://img.shields.io/badge/Telemetry-Zero%20Cloud%20Uploads-059669?style=for-the-badge" alt="Zero Cloud Uploads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue?style=for-the-badge" alt="MIT License"></a>
</p>

</div>

---

## Table of Contents

- [Introduction](#introduction)
- [Implemented Capabilities](#implemented-capabilities)
- [System Architecture](#system-architecture)
- [AI & Machine Learning Architecture](#ai-ml-architecture)
- [Privacy, Permissions & Security](#privacy-and-security)
- [Technology Stack](#technology-stack)
- [Installation (Load Unpacked from Source)](#installation)
- [Development, Building & Testing](#testing-and-quality)
- [Repository Layout](#repository-layout)
- [Modernization Status & Roadmap](#roadmap)
- [Security Vulnerability Reporting](#security-reporting)
- [Contributing](#contributing)
- [Official References & Acknowledgements](#acknowledgements)
- [License](#license)

---

<h2 id="introduction">Introduction</h2>

Many traditional ad blockers either inject heavy JavaScript hooks into every page frame or stream visited URLs to remote reputation APIs. **AUVYQ (`v0.4.0`)** is engineered specifically for Chromium's **Manifest V3** model so core filtering runs natively inside the browser's C++ network stack while heuristics, privacy classification, and UI intelligence execute locally inside strict privilege boundaries.

Key design guarantees verified across the current codebase:

- **Native Network Performance with `$important` Precedence:** Compiles curated EasyList, EasyPrivacy, Peter Lowe, and Annoyances snapshots into **`815` static DNR rules** across 5 manifest rulesets using deterministic 4-tier priority mapping (`normal block < normal allow < $important block < @@$important allow`), leaving `29,185` static rules (`97.28%`) free inside Chrome's `30,000` guaranteed static limit.
- **Lean Production Package (`1.26 MB`):** Explicit `esbuild.mjs` allowlists bundle only runtime extension assets (`dist/` = `1,258,327` bytes) and exclude offline ML training corpora (`data/ml/`, `26` files) and repository banners (`banner.*`) enforced by `tools/validate-resources.mjs`.
- **Hardened Trust Boundaries:** `MAIN`-world scriptlets and fingerprint shields deploy strictly from the service worker via `chrome.scripting.executeScript({ world: 'MAIN', injectImmediately: true })` with zero page-visible DOM `CustomEvent` handshakes or nonce broadcasts.
- **Local-First & Inspectable:** Threat lookups, cookie categorization, encrypted vault backups (`offscreen.ts`), URL PII redaction, Int8 Logistic Regression scoring, and optional Chrome `LanguageModel` summaries run locally on-device with no remote telemetry server.

---

<h2 id="implemented-capabilities">Implemented Capabilities</h2>

### 1. Declarative Network & Scriptlet Filtering
- **4-Tier `$important` DNR Engine ([`parser.ts`](extension/core/rule-parser/parser.ts), [`compiler.ts`](extension/core/rule-compiler/compiler.ts), [`compile-filters.mjs`](extension/tools/compile-filters.mjs)):** Preserves `$important` in `FilterIR` and `canonicalKey()` and assigns strictly disjoint priority bands across dynamic rule packs (`1000..7999`), user custom rules (`9000..9900`), and bundled static rules (`1..4`), alongside explicit RE2 lookaround/backreference checks (`regex:invalid-re2`) and unsupported syntax reporting (`data/filter-metadata.json`).
- **Stealth Subtree-Scoped Cosmetic Injector ([`cosmetic-injector.js`](extension/content/cosmetic-injector.js)):** Injects markerless `<style>` blocks at `document_start` with anti-tamper re-attachment, pre-validated selector chunks (`<= 25` selectors per group), lazy `requestIdleCallback` initial counting, **`0` full-document `document.querySelectorAll()` scans during `MutationObserver` bursts**, deduplicated added-subtree collapsing, and full observer/timer cleanup on disable or `pagehide`.
- **SW-Driven Anti-Circumvention Bridge ([`main-world-bridge.ts`](extension/platform-chrome/scripting/main-world-bridge.ts)):** Injects allowlisted, self-contained `MAIN`-world wrappers (`scriptlet-dispatch.js`, `fp-shields.js`) directly from `chrome.webNavigation.onCommitted` and `GET_COSMETIC` fallback, deduplicated by bounded `documentId` tracking and guarded by protocol (`http:`/`https:`), `masterEnabled`, and per-site pause checks.

### 2. Smart Cookie Guardian & Unified Classification
- **Single Source of Truth Classifier ([`core/cookie-classifier/classifier.ts`](extension/core/cookie-classifier/classifier.ts)):** Classifies cookies across 8 granular categories (`authentication`, `essential`, `security`, `shopping`, `advertising`, `analytics`, `tracker`, `unknown`) shared consistently by [`guard.ts`](extension/platform-chrome/cookie-guard/guard.ts), RPC handlers, and the Dashboard UI. Protects login, CSRF, bot-management (`__cf_bm`, `cf_clearance`), CMS (`wordpress_logged_in_*`), and cart/checkout (`cart`, `checkout_token`) cookies ahead of tracker heuristics.
- **Scoped Tab Cleanup & Re-Entrancy Safety:** `cleanupForTab()` queries only verified tracker hosts observed in that tab's context—never invoking an unrestricted `chrome.cookies.getAll({})` sweep when closing tabs with empty tracker lists—enforces parent-domain and expiration-aware pause checks (`isSitePausedForCookie`), truncates long-lived tracker cookies to 24 hours under the `Balanced` preset, and prevents `chrome.cookies.onChanged` self-trigger loops via in-flight locks + 2-second TTL guards.
- **Consent Banner & Query Parameter Protection:** Auto-declines optional consent banners ([`consent-assistant.js`](extension/content/consent-assistant.js)) with per-site opt-out (`disableCookieAssistant`) and strips known tracking parameters (`utm_*`, `fbclid`, `gclid`, etc.).

### 3. Scam, IDN Homoglyph, Typosquatting & Threat Intelligence Defense
- **RFC 3492 + UTS #39 Confusable Defense ([`idn.ts`](extension/core/heuristic/idn.ts), [`tier1.ts`](extension/core/heuristic/tier1.ts)):** Distinguishes legitimate non-ASCII internationalized domains from mixed-script attacks, whole-script Cyrillic-on-Latin lookalikes, Damerau-Levenshtein typosquats, leet substitutions, suspicious subdomains, raw IP / `@`-userinfo URLs, and cross-origin password forms; renders closed Shadow DOM banners ([`warning-banner.js`](extension/content/warning-banner.js)) and an interstitial warning page.
- **Signed Threat-Intelligence Runtime Pipeline ([`intel.ts`](extension/core/threat-intelligence/intel.ts), [`feed-validator.ts`](extension/core/threat-intelligence/feed-validator.ts), [`channel.ts`](extension/core/update-channel/channel.ts)):** Validates untrusted JSON `'threat-feed'` packages against `APPROVED_FEED_SOURCES`, executable-content filters, `top-domains.json` protected-domain exclusions, `90`-day entry freshness, canonical SHA-256 digests, and ECDSA P-256 signatures before activating in memory and persisting cleanly in `STORAGE_KEYS.threatFeed`, preserving the last-known-good feed via atomic rollback on any failure.
- **Deduplicated Threat Logging ([`manager.ts`](extension/platform-chrome/threat-manager/manager.ts)):** Suppresses duplicate `'warned'` rows and inflated threat counters for identical `(host, severity, reason)` within a 10-minute persisted window while preserving severity escalations, changed evidence, user actions, and bounded `LIMITS.threatLogEntries` retention.

### 4. Popup UX, Interactive Tools, Backup Vault & Factory Reset
- **Live Pause Countdown & Popup Controls ([`popup.js`](extension/ui/popup/popup.js), [`handlers-privacy.ts`](extension/platform-chrome/rpc/handlers-privacy.ts)):** `GET_SNAPSHOT` exposes authoritative `pausedUntil` and `remainingSeconds` timestamps; the popup displays live minute/second remaining times, triggers a single refresh on expiration, and cleans up intervals on resume or `pagehide` with zero background polling.
- **9-Panel Dashboard, Site Report & Element Picker:** Built on `ui/tokens.css` (dark/light themes verified with `axe-core` WCAG 2.2 AA), offering activity analytics, custom filter rules with Visual Element Picker (`Esc` cancelable), AI URL Inspector, Privacy Advisor, and False-Positive diagnostics.
- **Offscreen Cryptographic Vault & Complete Factory Reset:** PBKDF2-SHA256 (600,000 iterations) + AES-GCM-256 encrypted export/import runs in an isolated offscreen worker ([`offscreen.ts`](extension/offscreen.ts)); `CLEAR_AUVYQ_DATA` performs a two-step confirmed reset of all extension storage, `storage.session`, IndexedDB `'kv'`, user DNR rules (`10000..19999`), pack rules, AUVYQ session rules, observer maps, and ML caches without touching browser cookies, history, passwords, or non-AUVYQ DNR rules.

---

<h2 id="system-architecture">System Architecture</h2>

```mermaid
flowchart TD
    subgraph UI["Extension UI Surfaces (WCAG 2.2 AA)"]
        POPUP["Toolbar Popup (365px)<br>ui/popup/popup.html + live pause countdown"]
        DASH["Dashboard (9 Panels + AI Inspector)<br>ui/dashboard/dashboard.html"]
        REPORT["Site Report, Onboarding & Threat Warning<br>ui/site-report/ • ui/onboarding/ • ui/threat-warning/"]
    end

    subgraph SW["Service Worker Core (dist/sw.js)"]
        ORCH["sw.ts MV3 Orchestrator"]
        RPC["platform-chrome/rpc/<br>Deny-by-Default Privilege Gate"]
        BRIDGE["platform-chrome/scripting/main-world-bridge.ts<br>chrome.scripting.executeScript (world: MAIN)"]
        DNR_MGR["core/rule-manager/ & core/quota-manager/<br>4-Tier $important Priority + Quota Manager"]
        INTEL["core/heuristic/ (tier1.ts + idn.ts)<br>core/threat-intelligence/ (Signed Feed + Deduped Log)"]
        ML["core/ml/<br>v2.1.0-int8-lr + Privacy Minimizer + Built-in AI"]
        COOKIE["core/cookie-classifier/ + cookie-guard/<br>8-Category Scoped Guardian"]
    end

    subgraph OFFSCREEN["Sandboxed Offscreen Document (dist/offscreen.js)"]
        CRYPTO["core/crypto/ & core/backup/<br>PBKDF2 (600k) + AES-GCM-256"]
    end

    subgraph PAGE["Browser Tab Contexts"]
        ISOLATED["ISOLATED World:<br>cosmetic-injector.js • element-picker.js • consent-assistant.js • warning-banner.js"]
        MAIN["MAIN World (Injected on Commit):<br>applyScriptletsMainWorld • applyFpShieldsMainWorld"]
    end

    DNR_NET["Chrome C++ DeclarativeNetRequest Engine (815 Static Rules + Dynamic/User Tiers)"]

    UI -->|"Privileged RPC"| RPC
    ORCH --> RPC
    RPC --> DNR_MGR
    RPC --> INTEL
    RPC --> ML
    RPC --> COOKIE
    ORCH <-->|"Offscreen Channel"| OFFSCREEN
    ORCH -->|"webNavigation.onCommitted"| BRIDGE
    BRIDGE -->|"Structured Args (No DOM Events)"| MAIN
    ISOLATED -->|"Allowlisted IPC"| RPC
    DNR_MGR --> DNR_NET
```

---

<h2 id="ai-ml-architecture">AI & Machine Learning Architecture</h2>

AUVYQ does **not** load `.onnx` neural networks or external cloud inference endpoints. Its URL risk scoring is an inspectable, deterministic-first hybrid pipeline:

- **Model Type & Artifact:** [`extension/core/ml/model-artifact.json`](extension/core/ml/model-artifact.json) — **`v2.1.0-int8-lr`**, an Int8-quantized **Logistic Regression** classifier over **20 shared lexical, domain, IDN, and page-form features** ([`features.ts`](extension/core/ml/features.ts)) with monotonic weight constraints (`urlLength`/`pathLength` non-negative) preventing URL-padding evasion.
- **Artifact Size & Integrity Verification:** The compact serialized artifact footprint reported by `LocalUrlRiskClassifier` is verified synchronously via schema/weight bounds (`validateModelArtifact()`) and lazily via SubtleCrypto SHA-256 (`sha256: d780fa3c30cef19594aa10d14e9c240257a06b915f73af2717ac5931a7cd3b40`). Integrity failures fail closed to `'Unknown'` risk tiers and deterministic Tier-1 heuristics.
- **Honest Runtime Telemetry (`GET_AI_STATUS`):** Reports `modelHealth.artifactBytes`, active verification status, feature count, and `memoryTelemetry` (reading `performance.memory.usedJSHeapSize` when available or reporting `jsHeapUsedBytes: null` and `method: 'unavailable-in-runtime'` cleanly without fabricated constants).
- **Offline Dataset & Promotion Governance (Parts 10.2–10.4):**
  - Evaluated across a domain-grouped corpus spanning `2,631` real registrable domains (`Tranco GQ5JK` benign + MIT `Phishing.Database` + local OpenPhish `external` holdout; `0` cross-split domain overlap). Raw third-party datasets remain excluded from `dist/` and Git via `.gitignore`.
  - Under the 15-gate promotion evaluator ([`eval/promotion.ts`](extension/core/ml/eval/promotion.ts)), candidate `cand-1` improved aggregate metrics (`0.72%` FPR) **but failed Gate 13 (`regression-guard`)** because dictionary domain `chased.com/about` scored `91`; `cand-1` was formally rejected and `v2.1.0-int8-lr` was retained.
  - Because benchmark splits reflect curated research fixtures and offline domain corpora rather than live zero-day web traffic, **uncorroborated ML predictions are capped as medium advisories (`<= 60`) and never trigger automatic hard blocks.**
- **Chrome Built-in AI (`LanguageModel` Prompt API, Optional):** [`builtin-ai.ts`](extension/core/ml/builtin-ai.ts) checks Chrome's official `LanguageModel.availability()` API (with legacy fallbacks), passes `AbortController` `AbortSignal` into both `LanguageModel.create()` and `session.prompt()`, single-flights concurrent identical requests, releases resources with `session.destroy()` in `finally`, fences untrusted inputs in `<untrusted_url_metadata>`, rejects LLM outputs attempting to override confirmed high-risk warnings, and falls back deterministically whenever Gemini Nano is disabled, downloading, timed out, or unsupported.
- **Privacy Guarantee:** Core ad blocking, cookie cleanup, and Tier-1 threat protection continue working seamlessly when both local ML (`ai.enabled: false`) and Built-in AI (`localLlmEnabled: false`) are turned off. URL inputs undergo credential, fragment, query-secret, path-email, JWT, UUID, and API-key redaction in [`privacy-minimizer.ts`](extension/core/ml/privacy-minimizer.ts) before inference caching or UI display.

---

<h2 id="privacy-and-security">Privacy, Permissions & Security</h2>

### Manifest Permissions ([`extension/manifest.json`](extension/manifest.json))

| Permission | Declared Use in Source Code |
| :--- | :--- |
| `declarativeNetRequest` | Native C++ network ad/tracker blocking (`815` static rules + user/pack dynamic + pause/threat session rules). |
| `storage` & `unlimitedStorage` | Stores validated local settings, compiled rule pack, custom rules, deduplicated threat log (`<= 200`), and cached stats locally. |
| `scripting` | Injects self-contained `MAIN`-world scriptlets/FP shields from SW (`chrome.scripting.executeScript`) and interactive overlays. |
| `alarms` | Schedules `auvyq-stats-flush`, `auvyq-retention`, `auvyq-offscreen-idle`, `auvyq-update-check`, and `auvyq-cookie-sweep`. |
| `offscreen` | Runs PBKDF2-SHA256 + AES-GCM-256 backup encryption/decryption off the service worker main path. |
| `webNavigation` | Triggers immediate frame-level scriptlet/FP injection on `onCommitted` and main-frame URL threat assessments. |
| `cookies` | Enables 8-category cookie inspection, 24h tracking cookie truncation, and tab-scoped tracker cleanup. |
| `tabs` | Reads active tab URL/host for popup pause state, telemetry counters, and closing/updating warned tabs on user choice. |
| `<all_urls>` | Host permission required for MV3 `declarativeNetRequest` filtering, `webNavigation` URL checks, and per-frame `scripting` injection. |

### Security Hardening Summary
- **Strict CSP:** `script-src 'self'; object-src 'self'`; zero `eval()`, `new Function()`, or remotely hosted code execution.
- **Privilege Gate (`rpc.ts`):** Content scripts (`chrome-extension` tab origins) can invoke only explicit non-privileged IPC types (`CONTENT_SCRIPT_ALLOWED_TYPES`); settings mutations, cookie sweeps, backup exports, and `CLEAR_AUVYQ_DATA` fail closed for non-extension origins.
- **Private Key Separation:** Only the public ECDSA P-256 JWK (`x`, `y`) is bundled for signature verification; private keys are never committed or shipped (`esbuild.mjs` verifies zero private `'d'` fields at build time).

---

<h2 id="technology-stack">Technology Stack</h2>

Verified directly from [`extension/package.json`](extension/package.json) and configuration files:

- **Platform:** Chrome Extensions **Manifest V3** (`minimum_chrome_version: "120"`)
- **Language & Compiler:** TypeScript `^5.6.3` (`strict`, `noUnusedLocals`, `noUnusedParameters` in [`extension/tsconfig.json`](extension/tsconfig.json))
- **Bundler:** `esbuild` `^0.24.0` ([`extension/esbuild.mjs`](extension/esbuild.mjs))
- **Linting:** ESLint `^9.14.0` (`@eslint/js` `^9.14.0`)
- **Unit & Integration Testing:** Vitest `^2.1.4`
- **Browser E2E & Accessibility:** `playwright-core` `^1.65.2` + `axe-core` `^4.14.1` (WCAG 2.2 AA verification)

---

<h2 id="installation">Installation (Load Unpacked from Source)</h2>

> AUVYQ is currently distributed as an open-source unpacked Chrome Extension built from source. It is not currently published on the Chrome Web Store.

### Prerequisites
- [Node.js](https://nodejs.org/) `>= 20`
- [npm](https://www.npmjs.com/) `>= 10`
- Chromium-based browser (`Google Chrome`, `Brave`, or `Microsoft Edge`, version `120+`)

### Build & Install Steps

```bash
# 1. Clone the repository
git clone https://github.com/md-aktaruzzman-emon/AUVYQ-ad-blocker-Extension.git
cd AUVYQ-ad-blocker-Extension/extension

# 2. Install dev dependencies and compile production dist/
npm install
npm run build
```

1. Open `chrome://extensions` in your Chromium browser.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the generated **`extension/dist/`** folder.

*(Always load `extension/dist/`, not the root repository or raw `extension/` directory.)*

---

<h2 id="testing-and-quality">Development, Building & Testing</h2>

Run all scripts from inside `extension/`:

```bash
cd AUVYQ-ad-blocker-Extension/extension

# Build (runs filter compiler + esbuild bundler + manifest version stamping -> dist/)
npm run build

# Watch mode for active development
npm run dev

# Individual verification checks
npm run typecheck    # tsc --noEmit (strict + noUnusedLocals + noUnusedParameters)
npm run lint         # eslint .
npm test             # vitest run
npm run validate     # node tools/validate-manifest.mjs && node tools/validate-resources.mjs

# Complete combined quality gate
npm run check

# Ad-blocking DOM & iframe fixture audit
node tools/ad-coverage-audit.mjs

# Headless Chromium MV3 End-to-End & axe-core WCAG 2.2 AA QA suite
npm run test:e2e
```

### Verified Baseline Metrics (2026-12-09, Chrome MV3 `v0.4.0`)

| Check / Benchmark | Verified Result | Source Command |
| :--- | :--- | :--- |
| TypeScript (`tsc --noEmit`) | **0 errors** (`noUnusedLocals` / `noUnusedParameters` enabled) | `npm run typecheck` |
| ESLint (`eslint .`) | **0 errors, 0 warnings** | `npm run lint` |
| Unit & Integration Tests | **51 / 51 suites passed (`391 / 391` tests)** | `npm test` |
| Production Bundle Size | **`1,258,327` bytes (~`1.26 MB`)** (`sw.js` `469.2 kb`, `offscreen.js` `11.2 kb`) | `npm run build` |
| Manifest & Resource Validation | **Passed** (`26` offline ML files excluded from `dist/`, preserved in `extension/data/ml/`) | `npm run validate` |
| Local DOM Ad-Coverage Audit | **`133 / 133` (`100%`) blocked**, **`0` false positives** across 22 control items | `node tools/ad-coverage-audit.mjs` |
| Chromium MV3 E2E + Accessibility | **Passed (`0` runtime errors)** across Onboarding, Popup, 9 Dashboard Panels (Light/Dark WCAG 2.2 AA), Backup Round-Trip, Consent Opt-Out, Interstitial, Element Picker, Forgery Probe, Factory Reset, Pause Countdown & **`112.8 ms`** Cosmetic DOM Stress (`25/25` dynamic nested ads hidden across `1,500` articles) | `npm run test:e2e` |

*(Note on `npm audit`: All 9 reported advisories reside strictly inside development tooling packages — `vitest`, `vite`, `tinypool`, `esbuild`, `@vitest/mocker`, `cross-spawn`, `brace-expansion`, `source-map-js` — with `0` production dependencies shipped in `dist/`. Dev-dependency major upgrades are tracked separately in [`PHASE_A_DEPENDENCY_REVIEW.md`](docs/modernization/phase-a/PHASE_A_DEPENDENCY_REVIEW.md).)*

---

<h2 id="repository-layout">Repository Layout</h2>

```text
├── README.md                                  # Project documentation
├── CHANGELOG.md                               # Release history
├── LICENSE                                    # MIT License
├── docs/
│   ├── 2026-modernization-audit/              # Audit HTML report, progress tracker & DR-001..DR-084 decision log
│   ├── skill-installation/                    # Audited engineering skill inventory
│   └── modernization/
│       ├── INITIAL-PROJECT-AUDIT.md           # Prioritized findings tracker
│       ├── phase-a/                           # Build optimization, dead code, TS hygiene (6 reports)
│       ├── phase-b/                           # MAIN-world trust boundary & factory reset (8 reports)
│       ├── phase-c/                           # Cookie Guardian, $important, cosmetic perf & popup timer (9 reports)
│       └── phase-d/                           # Threat feed wiring, deduped log, AI AbortSignal & telemetry (10 reports)
└── extension/
    ├── manifest.json                          # Chrome MV3 manifest (v0.4.0)
    ├── package.json & tsconfig.json           # Build scripts & strict TS settings
    ├── esbuild.mjs                            # Static compiler trigger, asset allowlist & dist/ bundler
    ├── sw.ts & offscreen.ts                   # Service worker & PBKDF2/AES-GCM offscreen worker
    ├── core/                                  # Framework-agnostic business logic:
    │   ├── backup/, crypto/, domain/, logging/, quota-manager/
    │   ├── cookie-classifier/                 # Unified 8-category cookie classifier
    │   ├── cosmetic-engine/, scriptlet-engine/
    │   ├── heuristic/                         # tier1.ts phishing rules + idn.ts RFC 3492 & confusables
    │   ├── ml/                                # v2.1.0-int8-lr classifier, features, privacy minimizer, builtin-ai
    │   ├── privacy-score/, tracker-registry/, storage/, update-channel/, validation/
    │   ├── rule-compiler/, rule-manager/, rule-parser/
    │   └── threat-intelligence/               # Runtime intel.ts + ECDSA/SHA-256 feed-validator.ts
    ├── platform-chrome/                       # Chrome API adapters (badge, cookie-guard, dnr-adapter,
    │                                          # lifecycle, offscreen-client, observer, rpc, scripting, threat-manager)
    ├── content/                               # cosmetic-injector, consent-assistant, element-picker,
    │                                          # fp-shields, scriptlet-dispatch, shadow-banner, warning-banner
    ├── ui/                                    # tokens.css design system, popup/, dashboard/, onboarding/, report, warning
    ├── rules/                                 # Compiled static DNR rulesets (815 rules across 5 JSON files)
    ├── vendor/                                # sources.json & curated pinned EasyList/EasyPrivacy/Peter Lowe/Annoyances
    ├── licenses/                              # Third-party attribution texts
    ├── tools/                                 # compile-filters, ad audit, E2E QA, validators, ml-data CLI tools
    └── tests/                                 # 51 Vitest test suites (391 tests)
```

---

<h2 id="roadmap">Modernization Status & Roadmap</h2>

### Completed (Chrome Manifest V3 — `v0.4.0`)
- **Modernization Parts 1–10.4 & 12:** Modularized service worker architecture, PBKDF2/AES-GCM backup vault, deterministic filter compiler, real-world ML evaluation & promotion governance (`v2.1.0-int8-lr`), and WCAG 2.2 AA design system.
- **Phase A (Lean Build & Code Quality):** Reduced `dist/` from `48.66 MB` to `1.26 MB`, excluded offline ML datasets from shipping packages, enforced `noUnusedLocals`/`noUnusedParameters`, removed stale version flashes.
- **Phase B (Security Hardening & Factory Reset):** Eliminated page-visible `CustomEvent`/`authNonce` handshakes in favor of SW `chrome.scripting.executeScript({ world: 'MAIN' })`, completed `CLEAR_AUVYQ_DATA` with two-step modal confirmation, added `GET_AI_EXPLANATION` schema checks.
- **Phase C (Cookie Guardian, `$important` & Performance):** Unified 8-category cookie classifier, scoped `cleanupForTab`, added `onChanged` re-entrancy guards, implemented 4-tier `$important` DNR priority, optimized cosmetic subtree scanning (`0` full-DOM mutation scans), and fixed live popup pause countdowns.
- **Phase D (Threat Feeds, AI Lifecycle & Filter Validation):** Connected signed runtime threat-feed updates with rollback protection, added 10-minute `'warned'` log deduplication, wired `AbortSignal` into Chrome `LanguageModel` prompts, replaced hardcoded AI memory literals with real artifact telemetry, and enforced RE2 regex + DNR quota checks.

### Deferred / Planned Backlog
- **Part 11 — Cross-Browser Support (`DEFERRED_BY_USER`):** Firefox WebExtensions and Safari packaging remain intentionally postponed until after Chrome stabilization ([`PART_11_DEFERRED_NOTES.md`](docs/2026-modernization-audit/implementation/final-verification/PART_11_DEFERRED_NOTES.md)).
- **Tooling Maintenance PR:** Evaluate major `vitest` / `vite` / `esbuild` upgrades separately to address the 9 dev-only `npm audit` advisories without introducing test-harness churn.
- **Optional Shield & Telemetry Refinements:** Consider non-destructive `AudioBuffer` readback protection for Web Audio DSP compatibility and evaluate expanding curated offline static filter coverage carefully within Chrome DNR quotas.

---

<h2 id="security-reporting">Security Vulnerability Reporting</h2>

Please do **not** open public GitHub issues for sensitive security bugs (such as bypasses of the extension CSP, RPC privilege escalation, or scriptlet injection flaws). Instead, contact the repository maintainer privately via GitHub (`@md-aktaruzzman-emon`) or use GitHub's private vulnerability reporting feature if enabled on the repository, including reproduction steps, affected component paths, and browser version.

---

<h2 id="contributing">Contributing</h2>

Contributions targeting Chrome Manifest V3 reliability, privacy engineering, filter accuracy, and automated tests are welcome:

1. Fork the repository and create a topic branch from `main`.
2. Make focused changes inside `extension/` without adding unnecessary dependencies or external network telemetry.
3. Add or update unit/integration tests under `extension/tests/` covering your change.
4. Ensure all checks pass before opening a Pull Request:
   ```bash
   cd extension
   npm run check && node tools/ad-coverage-audit.mjs && npm run test:e2e
   ```

---

<h2 id="acknowledgements">Official References & Upstream Acknowledgements</h2>

### Platform Documentation
- [Chrome Extensions Manifest V3 Overview](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
- [Chrome `declarativeNetRequest` API Reference](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest)
- [Chrome `scripting` API (`MAIN` World Injection)](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- [Chrome Built-in AI — Prompt API (`LanguageModel`)](https://developer.chrome.com/docs/ai/prompt-api)

### Filter Lists & Research Datasets
- **EasyList & EasyPrivacy Authors** — Dual-licensed `GPLv3` / `CC BY-SA 3.0` (`extension/licenses/EASYLIST-LICENSE.txt`, `EASYPRIVACY-LICENSE.txt`)
- **Peter Lowe's Ad and Tracking Server List** — `CC BY 3.0` (`extension/licenses/PETER-LOWE-LICENSE.txt`)
- **Fanboy's Annoyances / uBlock Origin Patterns** — `GPLv3` (`extension/licenses/UBLOCK-LICENSE.txt`)
- **Phishing.Database** (`MIT`) & **Tranco Research Rankings** (`GQ5JK`) — Offline evaluation datasets documented in [`DATA_SOURCE_AND_LICENSE_REPORT.md`](docs/2026-modernization-audit/implementation/ai-ml-real-world-validation/DATA_SOURCE_AND_LICENSE_REPORT.md)

---

<h2 id="license">License</h2>

This project is licensed under the **[MIT License](LICENSE)**. Copyright (c) 2026 **Md. Aktaruzzman Emon** ([@md-aktaruzzman-emon](https://github.com/md-aktaruzzman-emon)).
