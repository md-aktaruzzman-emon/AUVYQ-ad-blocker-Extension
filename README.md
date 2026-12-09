<p align="center">
  <img src="extension/assets/banner.svg" alt="AUVYQ — Advanced User Visibility & Privacy Quotient" width="100%">
</p>

<div align="center">

# AUVYQ

### Advanced User Visibility & Privacy Quotient — Local-First Chrome Ad Blocker, Privacy Shield & Threat Defense (Manifest V3)

**Deterministic Chrome Manifest V3 network filtering, subtree-scoped cosmetic hiding, extension-controlled `MAIN`-world scriptlets, 8-category Cookie Guardian protection, RFC 3492 IDN & typosquatting defense, and an inspectable on-device Int8 Logistic Regression URL classifier — engineered with zero runtime npm dependencies and zero cloud browsing telemetry.**

<p align="center">
  <a href="https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3"><img src="https://img.shields.io/badge/Manifest%20V3-Chrome%20120%2B-0891b2?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Chrome Manifest V3"></a>
  <a href="extension/manifest.json"><img src="https://img.shields.io/badge/Version-v0.4.0-0ea5e9?style=for-the-badge" alt="Version 0.4.0"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.6%20Strict-3178c6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript Strict"></a>
  <a href="#testing-and-benchmarks"><img src="https://img.shields.io/badge/Vitest-55%20Suites%20%7C%20411%20Tests-10b981?style=for-the-badge&logo=vitest&logoColor=white" alt="Vitest 55 Suites 411 Tests"></a>
  <a href="#privacy-and-security"><img src="https://img.shields.io/badge/Runtime%20Deps-0%20Packages-059669?style=for-the-badge" alt="Zero Runtime Dependencies"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue?style=for-the-badge" alt="MIT License"></a>
</p>

</div>

---

## Table of Contents

- [Overview](#overview)
- [Feature Status Matrix](#feature-status-matrix)
- [System Architecture](#system-architecture)
- [Filtering Engine & Update Lifecycle](#filtering-engine)
- [AI & Machine Learning Architecture](#ai-ml-architecture)
- [Privacy, Permissions & Security](#privacy-and-security)
- [Technology Stack](#technology-stack)
- [Installation (Load Unpacked from Source)](#installation)
- [Development, Testing & Benchmarks](#testing-and-benchmarks)
- [Repository Structure](#repository-structure)
- [Roadmap & Known Limitations](#limitations)
- [Security Reporting & Contributing](#contributing)
- [Acknowledgements & License](#acknowledgements)

---

<h2 id="overview">Overview</h2>

**AUVYQ (`v0.4.0`)** is a local-first Chrome Manifest V3 extension built around Chromium's native C++ `declarativeNetRequest` (DNR) engine, strict privilege separation between page frames and the extension service worker, and verifiable open-source filter lists.

Core engineering properties verified in the current repository:

- **Native Network Filtering Within MV3 Quotas:** Compiles upstream EasyList, EasyPrivacy, Peter Lowe's List, HaGeZi's Multi LIGHT, and curated Annoyances rules into **14,347 static DNR rules** across **10 sharded static rulesets** (**47.82%** of Chrome's `30,000` guaranteed minimum static rule limit, with every shipped JSON shard under `1 MiB`).
- **Declarative Cosmetic Engine with Per-Domain Exceptions:** Compiles **23,955 cosmetic selectors** (including native CSS `:has(...)` and bracket-scoped `[style*="...;"]` rules), **524 per-domain `#@#` exception sets**, and **153 `$generichide` host rules**, lazy-loaded from extension assets so `dist/sw.js` stays at **367.7 KB**.
- **Hardened Trust Boundaries:** `MAIN`-world scriptlets and fingerprint shields deploy strictly from the service worker via `chrome.scripting.executeScript({ world: 'MAIN', injectImmediately: true })` with zero page-visible DOM `CustomEvent` handshakes or exposed authorization nonces.
- **Transactional Update & Rollback Architecture:** Runtime updates enforce `https://`, ECDSA P-256 signatures, SHA-256 digests, UTF-8/HTML/binary payload bounds, conditional `ETag`/`Last-Modified` (`304`) caching, multi-package staging prior to activation, and automatic rollback to `lastGoodPack` on DNR or storage failures.
- **Zero Cloud Browsing Telemetry:** Ad blocking, tracker protection, 8-category cookie classification, PBKDF2/AES-GCM encrypted backups, Tier-1 phishing heuristics, and on-device URL risk scoring execute locally without uploading browsing history.

---

<h2 id="feature-status-matrix">Feature Status Matrix</h2>

| Capability | Status | Implementation Notes |
| :--- | :---: | :--- |
| **Static & Dynamic MV3 DNR Engine** | **Implemented** | 10 sharded static rulesets (`14,347` rules), 4-tier `$important` priority, `$method=`, `$removeparam`, user custom rules (`10000..19999`), session pause/block rules |
| **Cosmetic Filtering & Element Picker** | **Implemented** | Markerless `document_start` CSS, subtree-scoped `MutationObserver`, native `:has()`, per-domain `#@#` exceptions, `$generichide`, closed Shadow DOM picker |
| **SW-Controlled `MAIN`-World Scriptlets & FP Shields** | **Implemented** | 15 allowlisted fixed scriptlets + canvas/WebGL/navigator/screen/timing shields via `chrome.scripting.executeScript({ world: 'MAIN' })` |
| **Smart Cookie Guardian (8 Categories)** | **Implemented** | Unified classifier protecting auth/essential/security/shopping cookies; scoped tab cleanup; 24h tracker truncation; `onChanged` re-entrancy guards |
| **Cookie Consent Assistant** | **Implemented** | Auto-declines optional consent banners across 7 major CMPs with strict anti-accept invariant and per-site opt-out |
| **IDN, Typosquatting & Signed Threat Intel** | **Implemented** | RFC 3492 + confusable-skeleton IDN checks, Damerau-Levenshtein typosquatting, cross-origin login form checks, deduplicated threat log, signed feed validator |
| **On-Device ML URL Risk Classifier (`v2.1.0-int8-lr`)** | **Implemented** | `4,812`-byte Int8-quantized Logistic Regression model (20 features, SHA-256 verified); advisory-only (`<= 60` cap when uncorroborated) |
| **Encrypted Backup Vault & Factory Reset** | **Implemented** | Offscreen PBKDF2-SHA256 (600,000 iterations) + AES-GCM-256 export/import; two-step confirmed `CLEAR_AUVYQ_DATA` |
| **Chrome Built-in AI (`LanguageModel` Prompt API)** | **Optional** | Progressive enhancement for plain-language explanations with `AbortController` timeout and instant deterministic fallback |
| **Remote Signed Filter/Threat Update CDN** | **Optional** | Full verification/staging/rollback pipeline implemented and tested; `UpdateState.endpoint` defaults to `""` (offline-first) until a signed HTTPS manifest URL is hosted |
| **Firefox & Safari Cross-Browser Packaging** | **Deferred** | Intentionally postponed (`Part 11 DEFERRED_BY_USER`) while targeting Chrome MV3 |

---

<h2 id="system-architecture">System Architecture</h2>

```mermaid
flowchart TD
    subgraph UI["Extension UI Surfaces (WCAG 2.2 AA)"]
        POPUP["Toolbar Popup (ui/popup/)<br>Site toggle, live pause countdown & quick stats"]
        DASH["Dashboard (ui/dashboard/)<br>9 panels: Overview, Protection, Activity, Custom Rules, Cookies, Threats, AI, Whitelist, Settings"]
        AUX["Site Report, Onboarding & Threat Warning<br>ui/site-report/ • ui/onboarding/ • ui/threat-warning/"]
    end

    subgraph SW["Background Service Worker (dist/sw.js — 367.7 KB)"]
        ORCH["sw.ts MV3 Entrypoint<br>Synchronous top-level listeners & alarms"]
        RPC["platform-chrome/rpc/<br>Deny-by-default sender privilege router"]
        LIFE["platform-chrome/lifecycle/ & dnr-adapter/<br>Single-flight init, atomic rulesets, lastGoodPack rollback"]
        UPD["core/update-channel/<br>HTTPS, ECDSA P-256, SHA-256, 2-phase staging"]
        BRIDGE["platform-chrome/scripting/main-world-bridge.ts<br>SW -> MAIN executeScript (zero DOM events)"]
        INTEL["core/heuristic/ & core/threat-intelligence/<br>RFC 3492 IDN, Tier-1 checks, signed feed overlay"]
        ML["core/ml/<br>v2.1.0-int8-lr Logistic Regression + Privacy Minimizer + optional LanguageModel"]
        COOKIE["core/cookie-classifier/ & cookie-guard/<br>8-category classifier & tab-scoped cleanup"]
    end

    subgraph OFFSCREEN["Offscreen Document (dist/offscreen.js — 11.2 KB)"]
        CRYPTO["core/crypto/ & core/backup/<br>PBKDF2 (600k) + AES-GCM-256"]
    end

    subgraph ASSETS["Lazy-Loaded Extension Assets (data/ & rules/)"]
        COS_DATA["data/cosmetic/: generic.json, specific.json,<br>exceptions.json (524 domains), generichide.json (153 hosts)"]
        RULES["10 Sharded Static DNR Rulesets<br>14,347 Rules (all shards < 1 MiB)"]
    end

    subgraph PAGE["Browser Tab Contexts"]
        ISOLATED["ISOLATED World:<br>cosmetic-injector.js • consent-assistant.js • warning-banner.js • element-picker.js"]
        MAIN["MAIN World (Injected on webNavigation.onCommitted):<br>applyScriptletsMainWorld • applyFpShieldsMainWorld"]
    end

    DNR_NET["Chromium C++ DeclarativeNetRequest Engine"]

    UI -->|"Privileged RPC"| RPC
    ORCH --> RPC
    RPC --> LIFE
    RPC --> UPD
    RPC --> INTEL
    RPC --> ML
    RPC --> COOKIE
    RPC -.->|"Lazy fetch(runtime.getURL)"| COS_DATA
    ORCH <-->|"Offscreen Messaging"| OFFSCREEN
    ORCH -->|"onCommitted"| BRIDGE
    BRIDGE -->|"Structured Args"| MAIN
    ISOLATED -->|"Allowlisted IPC"| RPC
    LIFE --> DNR_NET
    RULES --> DNR_NET
```

---

<h2 id="filtering-engine">Filtering Engine & Update Lifecycle</h2>

### 1. Build-Time Filter Compilation ([`extension/tools/compile-filters.mjs`](extension/tools/compile-filters.mjs))
AUVYQ compiles **231,415 lines** from pinned upstream filter snapshots and curated preservation rules into deterministic MV3 assets:

| Ruleset Group | Upstream Sources | License | Compiled DNR Rules | Shards |
| :--- | :--- | :--- | ---: | :--- |
| **Core Base** | Curated ad/beacon paths & tracking-param transforms | MIT (AUVYQ) | 48 | `rules/main.json` |
| **Ads** | EasyList + Peter Lowe's List + `easylist-curated.txt` | GPLv3 / CC BY-SA 3.0 / CC BY 3.0 | 4,194 | `easylist.json`, `easylist-extra.json` |
| **Trackers** | EasyPrivacy + `easyprivacy-curated.txt` | GPLv3 / CC BY-SA 3.0 | 9,649 | `easyprivacy.json`, `easyprivacy-extra.json`, `easyprivacy-extra2.json` |
| **Annoyances** | Curated Annoyances & CMP rules (`annoyances.txt`) | GPLv3 / CC BY-SA 3.0 | 21 | `rules/annoyances.json` |
| **Telemetry & Multi-Domain** | HaGeZi's Multi LIGHT + `ads-trackers-curated.txt` | GPLv3 | 435 | `ads-trackers.json`, `telemetry.json`, `telemetry-2.json` |
| **Total Static DNR** | **10 Manifest Rulesets** (`9` enabled in Balanced; `10` in Strong/Maximum/Expert) | Verified in `extension/licenses/` | **14,347** | **47.82%** of Chrome's `30,000` guaranteed minimum |

Key compiler and engine guarantees:
- **Strict Option Validation:** Unrecognized filter modifiers are explicitly rejected and logged in [`extension/data/filter-metadata.json`](extension/data/filter-metadata.json) rather than silently stripped into overbroad blocks.
- **MV3 Quota Safety:** Routes non-regex ABP patterns to Chrome's native `urlFilter` (`48` static regex rules out of the `1,000` cap; `44` unsafe redirect/transform rules out of the `5,000` cap), batches compatible pure-domain rules into `requestDomains` arrays (up to 200 hostnames/rule) with subdomain collapsing, and excludes `main_frame` by default on blocking rules.
- **4-Tier `$important` Priority & HTTP Method Matching:** Preserves `normal block < normal allow < $important block < @@$important allow` across static (`1..4`), dynamic pack (`1000..7999`), user custom (`9000..9900`), and session (`10050`/`10989`/`30000`) tiers, plus native `$method=` / `$~method=` support.
- **Transparent Unsupported Accounting:** `4,144` upstream lines requiring non-declarative or navigation-risk constructs (`$popup`: `2,760`, blocking `$document`: `563`, AdGuard `#?#`/`#%#`/`#$#`: `293`, non-standard procedural `:has-text()`/`:style()`: `454`, unallowlisted scriptlets: `26`, custom surrogates: `16`, `$csp`: `5`, `$badfilter`: `1`) are intentionally skipped and itemized in `filter-metadata.json`.

### 2. Runtime Filter Update & Rollback Lifecycle
Implemented in [`channel.ts`](extension/core/update-channel/channel.ts), [`lifecycle.ts`](extension/platform-chrome/lifecycle/lifecycle.ts), [`adapter.ts`](extension/platform-chrome/dnr-adapter/adapter.ts), and [`handlers-system.ts`](extension/platform-chrome/rpc/handlers-system.ts):
1. Enforces `https://` endpoints, sends conditional `If-None-Match` (`ETag`) / `If-Modified-Since` headers (`304 Not Modified`), and enforces UTF-8 byte ceilings (`256 KiB` metadata, `8 MiB` payload) plus empty/HTML/null-byte rejection.
2. Verifies ECDSA P-256 signatures, SHA-256 payload digests, monotonic version ordering (`lastAppliedVersion`), and full parse/compile validation across **all** packages before mutating active rules.
3. Enforces dynamic partition quotas (`28,000` safe / `4,500` unsafe / `900` regex), saves the previous valid pack to `STORAGE_KEYS.lastGoodPack`, applies single-call atomic DNR diffs (`<= 1000` delta), and rolls back automatically via `rollbackToLastGoodPack()` if DNR or storage persistence fails.
4. *Current Configuration:* `UpdateState.endpoint` defaults to `""` so AUVYQ makes **zero** background update requests out of the box until an operator configures a signed manifest endpoint.

---

<h2 id="ai-ml-architecture">AI & Machine Learning Architecture</h2>

AUVYQ does **not** ship an ONNX runtime, deep neural network, or external cloud inference API. Its URL risk scoring is an inspectable, deterministic-first hybrid pipeline:

- **Model Artifact ([`extension/core/ml/model-artifact.json`](extension/core/ml/model-artifact.json)):** `v2.1.0-int8-lr` — a **4,812-byte** L2-regularized, Int8-quantized **Logistic Regression** classifier over **20 shared features** ([`features.ts`](extension/core/ml/features.ts)) with monotonic weight constraints (`urlLength`/`pathLength` non-negative) to resist URL-padding evasion.
- **Integrity Verification:** Validated synchronously on load (`validateModelArtifact()`) and verified via SubtleCrypto SHA-256 (`d780fa3c30cef19594aa10d14e9c240257a06b915f73af2717ac5931a7cd3b40`). Integrity or schema failures fail closed to `'Unknown'` while deterministic Tier-1 heuristics remain active.
- **Advisory Boundary:** Uncorroborated ML predictions are capped at medium advisory severity (`score <= 60`) and never independently trigger hard navigation blocks.
- **Optional Chrome Built-in AI (`LanguageModel` Prompt API):** [`builtin-ai.ts`](extension/core/ml/builtin-ai.ts) checks `LanguageModel.availability()`, passes `AbortController` `AbortSignal` into session creation and prompting, single-flights duplicate prompts, releases sessions in `finally`, fences untrusted URL metadata in `<untrusted_url_metadata>`, and falls back to deterministic plain-language templates whenever unavailable, disabled, or timed out.
- **Privacy & Independence:** Core ad blocking, tracker protection, cosmetic hiding, and cookie cleanup work identically when `settings.ai.enabled` and `localLlmEnabled` are disabled. URL inputs pass through [`privacy-minimizer.ts`](extension/core/ml/privacy-minimizer.ts) to strip credentials, fragments, query secrets, emails, JWTs, UUIDs, and API-key patterns before inference caching or UI rendering.

---

<h2 id="privacy-and-security">Privacy, Permissions & Security</h2>

### Declared Manifest Permissions ([`extension/manifest.json`](extension/manifest.json))

| Permission | Purpose in Source Code |
| :--- | :--- |
| `declarativeNetRequest` | Native C++ network blocking and tracking-parameter stripping (`14,347` static rules + dynamic/session tiers). |
| `storage`, `unlimitedStorage` | Local persistence for settings, compiled rule packs, `lastGoodPack` rollback snapshot, custom rules, deduplicated threat log, and daily counters. |
| `scripting` | Service-worker `MAIN`-world injection (`scriptlet-dispatch.js`, `fp-shields.js`) and on-demand Visual Element Picker (`element-picker.js`). |
| `alarms` | Periodic background maintenance (`auvyq-stats-flush`, `auvyq-retention`, `auvyq-offscreen-idle`, `auvyq-update-check`, `auvyq-cookie-sweep`). |
| `offscreen` | Isolated PBKDF2-SHA256 (600,000 iterations) + AES-GCM-256 backup vault encryption/decryption (`offscreen.ts`). |
| `webNavigation` | Frame-commit hook (`onCommitted`) for `MAIN`-world deployment and main-frame URL threat inspection. |
| `cookies` | 8-category cookie classification, 24h tracker lifetime truncation, and tab-scoped tracker cookie cleanup. |
| `tabs` | Active tab host inspection for popup state, pause timers, and threat-interstitial tab navigation. |
| `<all_urls>` | Host access required for `declarativeNetRequest` filtering, `webNavigation` URL checks, and per-frame scriptlet injection. |

### Security & Supply-Chain Posture
- **Strict CSP:** `script-src 'self'; object-src 'self'` — zero `eval()`, `new Function()`, or remote code execution.
- **Deny-by-Default RPC (`platform-chrome/rpc/rpc.ts`):** Content scripts are restricted to explicit non-privileged IPC messages; settings changes, cookie sweeps, backup import/export, and `CLEAR_AUVYQ_DATA` fail closed for non-extension origins.
- **Signing Key Separation:** Only the public ECDSA P-256 verification JWK (`x`, `y`) is present in `channel.ts`; production builds fail if private `'d'` parameters or `'sign'` operations appear.
- **Zero Shipped Runtime Dependencies:** `extension/package.json` contains **0** runtime `"dependencies"` (`206` locked `devDependencies` with verified integrity hashes; `0` `.map` source maps in `dist/`).

---

<h2 id="technology-stack">Technology Stack</h2>

Verified from [`extension/package.json`](extension/package.json) and [`extension/tsconfig.json`](extension/tsconfig.json):

- **Extension Platform:** Chrome Extensions **Manifest V3** (`minimum_chrome_version: "120"`)
- **Language:** TypeScript `^5.6.3` (`strict`, `noUnusedLocals`, `noUnusedParameters`)
- **Bundler:** `esbuild` `^0.24.0` ([`extension/esbuild.mjs`](extension/esbuild.mjs))
- **Linter:** ESLint `^9.14.0` + `@eslint/js` `^9.14.0`
- **Unit & Integration Testing:** Vitest `^2.1.4`
- **Browser E2E, Performance & Accessibility:** `playwright-core` `^1.65.2` + `axe-core` `^4.14.1`

---

<h2 id="installation">Installation (Load Unpacked from Source)</h2>

> AUVYQ is distributed as an open-source unpacked Chrome Extension built locally from source. Generated `extension/dist/` artifacts are excluded from Git tracking via `.gitignore` and must be built locally.

### Prerequisites
- [Node.js](https://nodejs.org/) `>= 20` and `npm >= 10`
- Chromium-based browser (`Google Chrome`, `Brave`, or `Microsoft Edge`, version `120+`)

### Build & Load Steps

```bash
# 1. Clone the repository
git clone https://github.com/md-aktaruzzman-emon/AUVYQ-ad-blocker-Extension.git
cd AUVYQ-ad-blocker-Extension/extension

# 2. Install development dependencies and compile extension/dist/
npm install
npm run build
```

1. Open `chrome://extensions/` in Chrome.
2. Toggle **Developer mode** on (top-right).
3. Click **Load unpacked** and select **`AUVYQ-ad-blocker-Extension/extension/dist/`**.

*(Always load the built `extension/dist/` directory, not the repository root or unbuilt `extension/` folder.)*

---

<h2 id="testing-and-benchmarks">Development, Testing & Benchmarks</h2>

Run all commands from inside `extension/`:

```bash
cd extension

# Compile filters, bundle sw.ts/offscreen.ts, stamp versions, and validate -> dist/
npm run build
npm run dev                  # Watch mode

# Verification commands
npm run typecheck            # tsc --noEmit (strict + unused checks)
npm run lint                 # eslint .
npm test                     # vitest run
npm run validate             # validate-manifest.mjs && validate-resources.mjs
npm run check                # typecheck + lint + test + build + validate

# Browser & coverage benchmarks
node tools/ad-coverage-audit.mjs        # Local 133-element DOM/iframe + 22-control FP fixture
npm run test:e2e                        # Chromium MV3 E2E + dark/light axe-core WCAG 2.2 AA
node tools/perf-benchmark.mjs           # Chromium SW boot, RPC, DNR quota, heap & 6 compat flows
node tools/benchmark-turtlecute.mjs     # Repeatable live Chromium benchmark vs adblock.turtlecute.org
```

### Verified Verification & Benchmark Results (`v0.4.0`, Commit `1cf9849`, Chromium `158`)

| Verification Suite | Verified Result |
| :--- | :--- |
| **TypeScript (`npm run typecheck`)** | **0 errors** (`strict`, `noUnusedLocals`, `noUnusedParameters`) |
| **ESLint (`npm run lint`)** | **0 errors, 0 warnings** |
| **Unit & Integration (`npm test`)** | **55 / 55 suites, 411 / 411 tests passed** |
| **Production Build & Validation (`npm run build && npm run validate`)** | Passed — `dist/sw.js` **`367.7 KB`**, `dist/offscreen.js` **`11.2 KB`**, total shipped `dist/` **`8.96 MiB` (`75` files, largest `940,946` B `< 1 MiB`)**, `0` source maps |
| **Internal DOM Ad Coverage (`ad-coverage-audit.mjs`)** | **133 / 133 (100%) blocked**, **0 false positives** across 22 legitimate controls |
| **Chromium E2E & Accessibility (`npm run test:e2e`)** | Passed — Onboarding, Popup, 9 Dashboard panels (light/dark WCAG 2.2 AA), offscreen backup round-trip, consent opt-out, threat interstitial, element picker, scriptlet boundary, factory reset, **`114.2 ms`** dynamic cosmetic burst (`25/25` hidden) |
| **Performance & Website Compatibility (`perf-benchmark.mjs`)** | Filter compile **`1,376.3 ms`**, SW boot **`601.5 ms`**, `GET_DIAGNOSTICS` **`2.3 ms`**, `GET_COSMETIC` **`26.0 ms` cold / `5.0 ms` warm LRU**, preset switch **`0.4–0.6 ms`**, dashboard CDP heap **`4.10 MiB`**, **6/6** controlled Chromium workflows passed (`article`, `login`, `cart` param stripping, `video` shell + 3p block, `search`, `SPA`) |
| **External Benchmark (`benchmark-turtlecute.mjs`)** | **129 / 130 (99.23%)** (`2/2` cosmetic, `2/2` ad scripts, `125/126` hosts — `127` genuine `ERR_BLOCKED_BY_CLIENT`, `0` non-AUVYQ failures; `metrika.yandex.ru` intentionally preserved) |

> **Benchmark Methodology & Scope Note:** The `adblock.turtlecute.org` run executed in an isolated Playwright Chromium `158` profile loading `extension/dist/` with default `Balanced` protection enabled and no external VPN or DNS filter. A single synthetic third-party benchmark reflects coverage against that site's test matrix and **does not** guarantee universal ad blocking across every live website.

---

<h2 id="repository-structure">Repository Structure</h2>

```text
├── README.md                                  # Project documentation
├── CHANGELOG.md                               # Release history
├── LICENSE                                    # MIT License
├── docs/
│   ├── 2026-modernization-audit/              # Implementation progress & DR-001..DR-092 decision log
│   ├── modernization/
│   │   ├── INITIAL-PROJECT-AUDIT.md           # Baseline audit findings
│   │   ├── phase-a/ .. phase-e/               # Phased engineering & release-readiness reports
│   │   └── real-world-ad-blocking/            # Baseline failure classification, list research & results
│   ├── security/
│   │   └── PRE_PUSH_SECURITY_AND_PRIVACY_AUDIT.md
│   └── skill-installation/                    # Engineering skill inventory
└── extension/
    ├── manifest.json                          # Chrome MV3 manifest (v0.4.0, 10 static rulesets)
    ├── package.json & tsconfig.json           # Scripts, devDependencies (0 runtime deps) & strict TS
    ├── esbuild.mjs                            # Build pipeline (filter compile, bundle, allowlist copy, validate)
    ├── sw.ts & offscreen.ts                   # Service worker & offscreen PBKDF2/AES-GCM worker
    ├── core/                                  # Framework-agnostic modules (cookie-classifier, cosmetic-engine,
    │                                          # crypto, heuristic, ml, quota-manager, rule-compiler, rule-parser,
    │                                          # rule-manager, scriptlet-engine, storage, threat-intelligence, update-channel)
    ├── platform-chrome/                       # Chrome MV3 adapters (badge, cookie-guard, dnr-adapter, lifecycle,
    │                                          # offscreen-client, request-observer, rpc, scripting, threat-manager)
    ├── content/                               # cosmetic-injector, consent-assistant, element-picker,
    │                                          # fp-shields, scriptlet-dispatch, warning-banner
    ├── ui/                                    # tokens.css design system, popup/, dashboard/, onboarding/, site-report/, threat-warning/
    ├── rules/                                 # 10 compiled static DNR JSON shards (14,347 rules)
    ├── data/                                  # Runtime cosmetic JSON/CSS, exceptions, generichide, scriptlet dispatch, metadata
    ├── vendor/                                # sources.json & pinned upstream filter lists
    ├── licenses/                              # Third-party license notices (EasyList, EasyPrivacy, Peter Lowe, uBlock, HaGeZi)
    ├── tools/                                 # compile-filters, fetch-filters, validators, ad-coverage-audit, E2E, perf & Turtlecute benchmarks
    └── tests/                                 # 55 Vitest unit/integration suites (411 tests)
```

---

<h2 id="limitations">Roadmap & Known Limitations</h2>

### Honest Current Limitations
1. **Intentional Apex Console Preservation (`metrika.yandex.ru`):** Left unblocked as a bare domain (matching upstream EasyPrivacy and HaGeZi Multi LIGHT) so Yandex Metrica's first-party web console remains accessible while third-party tracking endpoints (`mc.yandex.ru`, `appmetrica.yandex.ru`, `adfstat.yandex.ru`, `adfox.yandex.ru`) stay blocked.
2. **Non-Declarative / Extended Filter Syntax (`4,144` skipped upstream rules):** `$popup`, blocking `$document`, AdGuard `#?#`/`#%#`/`#$#`, procedural `:has-text()`/`:style()`, unallowlisted scriptlets, custom media surrogates, `$csp`, and `$badfilter` are intentionally excluded to respect MV3 CSP and prevent main-frame navigation breakage.
3. **Offline-First Update Endpoint:** Signed runtime update verification and `lastGoodPack` rollback are implemented and test-verified, while `UpdateState.endpoint` defaults to `""` until a signed HTTPS manifest server is configured.
4. **Live Web Generalization:** Controlled Chromium compatibility fixtures validate common workflows (`article`, `login`, `cart`, `video`, `search`, `SPA`), but site-specific third-party script variations across the open web may occasionally require per-site pause or custom rules.
5. **Browser Scope & Dev Tooling:** Firefox/Safari support is deferred (`Part 11 DEFERRED_BY_USER`). Previously documented dev-only `npm audit` advisories reside solely in `devDependencies` (`vitest`/`vite`/`esbuild`, zero impact on `dist/`) and are tracked for a separate tooling upgrade PR.

### Planned Next Steps
- **Cross-Browser Architecture (Part 11):** Evaluate Firefox WebExtensions and Safari packaging cleanly once Chrome MV3 stabilization completes.
- **Dev Tooling Maintenance:** Upgrade major `vitest`/`vite`/`esbuild` dev dependencies in an isolated maintenance PR.
- **Optional Shield Refinements:** Evaluate non-destructive `AudioBuffer` readback handling for Web Audio DSP compatibility.

---

<h2 id="contributing">Security Reporting & Contributing</h2>

### Security Vulnerability Reporting
Please do **not** open public GitHub issues for sensitive security vulnerabilities (such as CSP bypasses, RPC privilege escalation, or scriptlet injection bugs). Contact the maintainer privately via GitHub (`@md-aktaruzzman-emon`) or use GitHub's private vulnerability reporting if enabled, with reproduction steps, affected paths, and Chrome version.

### Contributing
1. Fork the repository and create a branch from `main`.
2. Keep changes focused inside `extension/` without adding runtime npm dependencies or remote telemetry.
3. Add or update Vitest coverage under `extension/tests/`.
4. Run the full verification pipeline before opening a Pull Request:
   ```bash
   cd extension
   npm run check && node tools/ad-coverage-audit.mjs && npm run test:e2e
   ```

---

<h2 id="acknowledgements">Acknowledgements & License</h2>

### Official Platform References
- [Chrome Extensions Manifest V3](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
- [Chrome `declarativeNetRequest` API Reference](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest)
- [Chrome `scripting` API (`MAIN` World Injection)](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- [Chrome Built-in AI — Prompt API (`LanguageModel`)](https://developer.chrome.com/docs/ai/prompt-api)

### Upstream Filter Lists & Research Data
- **EasyList & EasyPrivacy Authors** — `GPLv3` / `CC BY-SA 3.0` ([`EASYLIST-LICENSE.txt`](extension/licenses/EASYLIST-LICENSE.txt), [`EASYPRIVACY-LICENSE.txt`](extension/licenses/EASYPRIVACY-LICENSE.txt))
- **Peter Lowe's Ad and Tracking Server List** — `CC BY 3.0` ([`PETER-LOWE-LICENSE.txt`](extension/licenses/PETER-LOWE-LICENSE.txt))
- **HaGeZi's DNS Blocklists (Multi LIGHT)** — `GPLv3` ([`HAGEZI-LICENSE.txt`](extension/licenses/HAGEZI-LICENSE.txt))
- **Fanboy's Annoyances / uBlock Origin Patterns** — `GPLv3` ([`UBLOCK-LICENSE.txt`](extension/licenses/UBLOCK-LICENSE.txt))
- **Phishing.Database** (`MIT`) & **Tranco Research Rankings** (`GQ5JK`) — Offline evaluation references documented in [`DATA_SOURCE_AND_LICENSE_REPORT.md`](docs/2026-modernization-audit/implementation/ai-ml-real-world-validation/DATA_SOURCE_AND_LICENSE_REPORT.md)

### License
Licensed under the **[MIT License](LICENSE)**. Copyright (c) 2026 **Md. Aktaruzzman Emon** ([@md-aktaruzzman-emon](https://github.com/md-aktaruzzman-emon)).
