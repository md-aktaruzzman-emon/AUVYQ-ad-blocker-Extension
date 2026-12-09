<p align="center">
  <img src="extension/assets/banner.svg" alt="AUVYQ — Autonomous Local Privacy & Ad-Blocking Engine" width="100%">
</p>

<div align="center">

# AUVYQ

### The High-Assurance, Local-First Privacy Shield & Autonomous Ad-Blocking Engine for Chrome (Manifest V3)

**Fast, verifiable, and strictly local-first Chrome Manifest V3 protection — blocking ads and trackers at native C++ speed, hardening IDN and typosquatting defense, explaining risks transparently with an audited Int8 ML classifier, and operating with zero cloud telemetry.**

<p align="center">
  <a href="https://developer.chrome.com/docs/extensions/mv3/intro/"><img src="https://img.shields.io/badge/Manifest%20V3-Chrome%20120%2B-0891b2?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Manifest V3"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/Version-v0.4.0-0ea5e9?style=for-the-badge" alt="Version 0.4.0"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.x%20Strict-3178c6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript Strict"></a>
  <a href="https://vitest.dev/"><img src="https://img.shields.io/badge/Vitest-351%2F351%20Passing%20(40%20Suites)-10b981?style=for-the-badge&logo=vitest&logoColor=white" alt="351 Tests Passing"></a>
  <a href="#ai-ml-engine"><img src="https://img.shields.io/badge/On--Device%20ML-v2.1.0--int8--lr%20(4.8%20KB)-6366f1?style=for-the-badge" alt="On-Device Int8 ML"></a>
  <a href="#security-privacy"><img src="https://img.shields.io/badge/Telemetry-Strictly%20Zero-059669?style=for-the-badge" alt="Strictly Zero Telemetry"></a>
  <a href="#license"><img src="https://img.shields.io/badge/License-MIT-blue?style=for-the-badge" alt="License"></a>
</p>

<p align="center">
  <a href="#why-auvyq">Why AUVYQ?</a> •
  <a href="#quick-start">Quick Start</a> •
  <a href="#features">Features</a> •
  <a href="#ai-ml-engine">On-Device AI & Real-World Eval</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#security-privacy">Security & Privacy</a> •
  <a href="#developer-guide">Developer Guide</a> •
  <a href="#faq">FAQ</a>
</p>

</div>

---

<h2 id="why-auvyq">⚡ Why AUVYQ?</h2>

Most legacy blockers rely either on heavy JavaScript interception or ship browsing telemetry to external "cloud threat" APIs. **AUVYQ (`v0.4.0`)** is engineered specifically for Chrome Manifest V3 around three core principles:

1. **Zero-Telemetry On-Device Intelligence:** Native `declarativeNetRequest` filtering paired with deterministic heuristics and a `4,812`-byte SHA-256-verified Int8 Logistic Regression classifier — no `.onnx`/WASM bloat and zero outbound cloud requests.
2. **Evidence-Backed Calibration & Real-World Guardrails:** Evaluated against a zero-leakage **2,631 real-domain corpus** (`Tranco GQ5JK` benign + MIT `Phishing.Database` + local OpenPhish holdout), enforcing strict non-blocking rules on weak signals and protected OAuth/e-commerce/benign IDN slices.
3. **Explainable Security & Privacy Controls:** Every alert clearly distinguishes confirmed threat intel from deterministic heuristics and probabilistic ML estimates, paired with opt-out switches, URL PII scrubbing, and encrypted settings backups.

| Feature Dimension | Legacy Blockers | AUVYQ Modernized Standard (`v0.4.0`) |
| :--- | :---: | :---: |
| **Network Engine** | Slow JS interception | **Chromium Native `declarativeNetRequest`** (`815` static rules across 5 JSON bundles + dynamic custom quota) |
| **DOM Ad-Blocking Audit** | Unverified filter imports | **133 / 133 (100%)** local DOM coverage audit with **0 false positives** across 22 benign controls |
| **Anti-Adblock Stealth** | Detectable DOM IDs / `window` globals | **Zero DOM Signature:** Markerless `<style>` injection, closure-scoped tracking, style tamper recovery |
| **IDN & Typosquatting Defense** | Blanket `xn--` flags breaking non-English sites | **RFC 3492 + Confusable Skeletons (`idn.ts`):** Cuts unseen `test` IDN false positives from **100% (`17/17`) to 5.88% (`1/17`)** |
| **On-Device Machine Learning** | Cloud lookups or unverified "ONNX" claims | **`v2.1.0-int8-lr` (Int8 Logistic Regression, 20 Features):** `4.8 KB`, monotonic weights, `0.3842 ms` p95, `0.0073 ms` cached hit |
| **Local LLM & PII Protection** | Unsanitized URLs sent to cloud APIs | **Path/Query Secret Scrubbing (`privacy-minimizer.ts`) + Chrome `LanguageModel` (`builtin-ai.ts`)** with prompt-injection guards |
| **Threat-Feed Integrity** | Unvalidated HTTP lists | **ECDSA P-256 + SHA-256 Signed Feeds (`feed-validator.ts`)** with TTL checks, top-domain allowlist guard & atomic rollback |
| **UI & Accessibility** | Cramped popups, dead controls | **`tokens.css` Design System:** 365px popup, 9 dashboard panels, Site Privacy Report, **Axe WCAG 2.2 AA Certified (Dark/Light)** |
| **Automated Verification** | Ad-hoc manual checks | **40/40 Vitest Suites (351/351 Tests)** + Strict TS + ESLint + Chromium Playwright E2E + Ad Audit |

---

<h2 id="quick-start">🚀 Quick Start (Build & Load in 60 Seconds)</h2>

AUVYQ builds cleanly into `extension/dist/` using Node.js and `esbuild`:

```bash
# 1. Clone the repository
git clone https://github.com/md-aktaruzzman-emon/AUVYQ-ad-blocker-Extension.git
cd AUVYQ-ad-blocker-Extension/extension

# 2. Install dependencies and build dist/
npm install
npm run build
```

Then install it in **Google Chrome**, **Brave**, **Microsoft Edge**, or any Chromium browser (`120+`):

1. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
2. Toggle **Developer mode** ON in the top-right corner.
3. Click **Load unpacked** and select `extension/dist/`.

---

<h2 id="features">✨ Core Capabilities & Features</h2>

### 1. Wire-Speed Ad, Tracker & Annoyance Blocking
- **815 Compiled Static DNR Rules:** Built reproducibly via [`tools/filter-compiler.ts`](extension/tools/filter-compiler.ts) (`rules/easylist.json`: 634 rules from EasyList + Peter Lowe, `rules/easyprivacy.json`: 102 rules, `rules/annoyances.json`: 21 rules, `rules/main.json`: 48 rules, `rules/ads-trackers.json`: 10 rules), alongside 137 cosmetic selectors and 4 scriptlets.
- **29,185 Static Rule Headroom (97.3% Free):** Respects Chrome's 30,000 guaranteed static limit plus partitioned dynamic quotas (`10000..19999` reserved for user rules).
- **100% Local Ad-Coverage Audit:** Verified on **133 / 133** ad/tracker/sponsor test vectors with **0 false positives** across 22 legitimate UI elements.

### 2. Stealth Cosmetic Filtering & Video Stability
- **Markerless Stylesheets:** Zero extension IDs, custom classes, or `data-auvyq` DOM attributes exposed to page scripts.
- **MutationObserver Tamper Guard:** Re-attaches cosmetic styles cleanly when anti-adblock scripts strip `<style>` nodes without blocking legitimate video/media delivery (`video-reliability.test.ts`).

### 3. Autonomous Scam, IDN Homoglyph & Typosquatting Defense
- **RFC 3492 Punycode & UTS #39 Confusable Engine ([`core/heuristic/idn.ts`](extension/core/heuristic/idn.ts)):** Distinguishes legitimate international domains (`münchen.de`, `日本語.jp`, `русский-пример.рф`) from mixed-script spoofs (`аpple`), whole-script Cyrillic-on-ASCII confusables (`еріс` -> `epic`), and brand-skeleton lookalikes.
- **Enhanced Typosquatting ([`core/heuristic/tier1.ts`](extension/core/heuristic/tier1.ts)):** Combines Damerau-Levenshtein edit distance, leet-substitution folding (`paypa1` -> `paypal`), compound hyphen-token scanning (`instagrram-support-appeal.net`), decoded IDN skeleton comparison (`xn--netfli-0ya.click`), deceptive subdomain detection, raw IP / `@`-userinfo / foreign password-form checks, and closed Shadow DOM warning banners.

### 4. Interactive Visual Element Picker & Custom Rules
- **Closed Shadow DOM Picker ([`content/element-picker.js`](extension/content/element-picker.js)):** Point, preview, hide, and save permanent custom CSS selectors without exposing controls to page JavaScript (`Esc` to cancel).
- **Custom Rule Manager & Pause Timers:** Add, toggle, validate, import/export custom network & cosmetic rules, or apply temporary expiring site pauses backed by Chrome `alarms`.

### 5. Privacy Protection, Smart Cookie Guardian & Trackers
- **CMP Cookie Consent Assistant ([`content/consent-assistant.js`](extension/content/consent-assistant.js)):** Detects consent banners and clicks non-essential reject/decline actions without auto-accepting tracking.
- **24-Hour Tracking Cookie Decay & Tracking Parameter Stripping:** Preserves login/session cookies while pruning cross-site trackers and stripping `utm_*`, `fbclid`, `gclid`, `msclkid`, etc.
- **Explainable Tracker Classifier ([`core/ml/tracker-analyzer.ts`](extension/core/ml/tracker-analyzer.ts)):** Separates `confirmed_rule`, `heuristic_cname` (cloaked first-party collection endpoints), and `ml_statistical` labels while explicitly exempting functional CDNs, Stripe checkout, and CAPTCHA origins (`BENIGN_THIRD_PARTY_CDNS`).

### 6. Cryptographic Vault (Offscreen Document)
- **PBKDF2-SHA256 (600,000 iterations) + AES-GCM-256:** Encrypted configuration, custom rules, and exception backup/restore executed inside an isolated offscreen worker ([`offscreen.ts`](extension/offscreen.ts)) with schema validation (`v3`).

---

<h2 id="ai-ml-engine">🧠 On-Device AI/ML, Robustness & Real-World Evaluation</h2>

During Parts 10, 10.2, 10.3, and 10.4, AUVYQ's ML stack was independently audited, hardened, and benchmarked against **2,631 real registrable domains** (`3,719` total records including curated/synthetic slices) with **0% cross-split leakage**:

- **Production Model Artifact:** [`extension/core/ml/model-artifact.json`](extension/core/ml/model-artifact.json) (`v2.1.0-int8-lr`, **`4,812 bytes`**, `sha256: d780fa3c30cef19594aa10d14e9c240257a06b915f73af2717ac5931a7cd3b40`). Monotonic Int8-quantized Logistic Regression over 20 shared features ([`features.ts`](extension/core/ml/features.ts)) preventing URL-padding evasion, verified synchronously by `validateModelArtifact()` and lazily by SubtleCrypto SHA-256 (`Unknown` fail-closed fallback on corruption).
- **Real-World Holdout Results (`N = 641` `test` / `N = 362` `external` Tranco + OpenPhish):**
  - Fixing blanket IDN alerts & sub-threshold ML fusion cut unseen `test` IDN false positives from **100% (`17/17`) down to 5.88% (`1/17`)**, reduced active hybrid `test` FPR **4.5×** (**9.78% $\rightarrow$ 2.17%** at `95.97%` precision), and prevented uncorroborated ML predictions from triggering hard interstitial blocks (`<= 60` advisory cap).
  - Measured throughput on production `v2.1.0-int8-lr`: **`4,604 URLs/sec`**, sync `p95 = 0.3842 ms`, warm LRU cache hit `mean = 0.0073 ms` (`p50 = 0.0038 ms`).
- **Disciplined 15-Gate Promotion & Rollback ([`eval/promotion.ts`](extension/core/ml/eval/promotion.ts), [`promote.mjs`](extension/tools/ml-data/promote.mjs)):**
  - Candidate `cand-1` (`v2.2.0-candidate-cand-1-int8-lr`) improved aggregate `test` FPR (`0.72%`, Brier `0.2086`, typosquat recall `97%`) across 14 gates **but failed Gate 13 (`regression-guard`)** because dictionary-word host `https://chased.com/about` scored `91` (`limit <= 20`). Per strict zero-regression rules, **`cand-1` was formally rejected** and verified baseline **`v2.1.0-int8-lr`** was retained cleanly via `--rollback`.
- **Signed Threat-Intel Update Validator ([`feed-validator.ts`](extension/core/threat-intelligence/feed-validator.ts)):** Enforces monotonic versioning, 90-day TTL, `top-domains.json` allowlist protection, `<= 30%` invalid-entry circuit-breaker, canonical SHA-256 + ECDSA P-256 signatures, and atomic rollback.
- **Privacy Minimization & Local LLM Safety ([`privacy-minimizer.ts`](extension/core/ml/privacy-minimizer.ts), [`builtin-ai.ts`](extension/core/ml/builtin-ai.ts)):** Scrubs credentials, hash fragments, path emails/JWTs/UUIDs/API keys/reset tokens before scoring or dashboard display; wraps Chrome Built-in AI (`LanguageModel`) inputs in `<untrusted_url_metadata>` fences with anti-override output validation and deterministic fallback; core blocking works cleanly with `aiEnabled: false`.

### Modernization Audit Progress
- **Parts 1–10 + 10.2 + 10.3 + 10.4 + 12:** **COMPLETED & VERIFIED** on Chrome MV3 (`v0.4.0`). Full reports live under [`docs/2026-modernization-audit/implementation/`](docs/2026-modernization-audit/implementation/).
- **Part 11 (Cross-Browser / Firefox & Safari):** Explicitly **`DEFERRED_BY_USER`** — zero incomplete cross-browser stubs in the Chrome package ([`PART_11_DEFERRED_NOTES.md`](docs/2026-modernization-audit/implementation/final-verification/PART_11_DEFERRED_NOTES.md)).

---

<h2 id="architecture">🏗️ System Architecture</h2>

```mermaid
flowchart TD
    subgraph UI["1. Extension UI Surfaces (WCAG 2.2 AA)"]
        POPUP["Toolbar Popup (365px)<br><code>ui/popup/popup.html</code>"]
        DASH["Dashboard (9 Panels + AI Intel)<br><code>ui/dashboard/dashboard.html</code>"]
        REPORT["Site Privacy Report<br><code>ui/site-report/report.html</code>"]
        ONBOARD["Onboarding & Threat Warning<br><code>ui/onboarding/</code> • <code>ui/threat-warning/</code>"]
    end

    subgraph SW["2. Service Worker Core (dist/sw.js)"]
        ORCH["<code>sw.ts</code> MV3 Orchestrator"]
        RPC["<code>platform-chrome/rpc/</code><br>Deny-by-Default Privilege Gate"]
        DNR_MGR["<code>core/rule-manager/</code> & <code>core/quota-manager/</code>"]
        THREAT["<code>core/heuristic/</code> (tier1.ts + idn.ts)<br>& <code>core/threat-intelligence/</code>"]
        ML["<code>core/ml/</code><br>v2.1.0-int8-lr + Privacy Minimizer + Advisors + Built-in AI"]
        COOKIES["<code>core/tracker-registry/</code> & Cookie Cleanup"]
    end

    subgraph OFFSCREEN["3. Sandboxed Offscreen Worker (dist/offscreen.js)"]
        CRYPTO["<code>core/crypto/</code> & <code>core/backup/</code><br>PBKDF2 (600k) + AES-GCM-256"]
    end

    subgraph CONTENT["4. Content Script Contexts"]
        ISOLATED["ISOLATED World:<br>cosmetic-injector.js • element-picker.js • consent-assistant.js • shadow-banner.js"]
        MAIN["MAIN World:<br>fp-shields.js • scriptlet-dispatch.js"]
    end

    DNR_NET["5. Chrome DeclarativeNetRequest C++ Engine (815 Static Rules)"]

    UI -->|"Privileged RPC"| RPC
    ORCH --> RPC
    RPC --> DNR_MGR
    RPC --> THREAT
    RPC --> ML
    RPC --> COOKIES
    ORCH <-->|"Offscreen Channel"| OFFSCREEN
    DNR_MGR --> DNR_NET
    ORCH --> CONTENT
```

---

<h2 id="security-privacy">🔒 Security & Privacy Guarantees</h2>

- **Strict MV3 CSP & Zero Dynamic Code Execution:** `script-src 'self'; object-src 'self'`; zero `eval()`, zero `new Function()`, zero remote scripts.
- **Deny-by-Default RPC Router:** Content scripts cannot invoke privileged settings, storage, backup export, or raw diagnostics RPCs.
- **Public Verification Keys Only:** Private signing keys are never shipped inside the extension bundle ([`esbuild.mjs`](extension/esbuild.mjs) enforces private-key checks during production builds).
- **Zero Cloud AI Uploads by Default:** All classification, privacy advice, URL redaction, and optional Gemini Nano inference run locally on-device.

---

<h2 id="developer-guide">💻 Developer Guide & Verification Commands</h2>

### Prerequisites
- [Node.js](https://nodejs.org/) `>= 20` (`v24.19.0` tested)
- [npm](https://www.npmjs.com/) `>= 10`
- Chromium `120+` (Playwright Chromium for automated E2E QA)

### Build, ML Pipeline & Test Commands

```bash
cd AUVYQ-ad-blocker-Extension/extension
npm install

# Full verification gate: tsc --noEmit + eslint + 40 Vitest files (351 tests) + build + manifest/resource validation
npm run check

# Local DOM ad-blocking audit (133/133 blocked, 0 false positives)
node tools/ad-coverage-audit.mjs

# Chromium E2E & WCAG 2.2 AA accessibility suite (Popup, Dashboard, Backup round-trip, Element Picker, Consent)
npm run test:e2e

# Reproducible ML real-world pipeline (ingestion -> candidate train -> holdout eval -> 15-gate check -> benchmark)
node tools/ml-data/ingest.mjs
node tools/ml-data/train-candidate.mjs --id cand-1
node tools/ml-data/evaluate.mjs --candidate cand-1 --splits test,external --tier1-ref HEAD
node tools/ml-data/promote.mjs --id cand-1
node tools/ml-data/benchmark.mjs
```

---

<h2 id="directory-layout">📂 Repository Directory Layout</h2>

```
├── README.md                                    # Project documentation
├── CHANGELOG.md                                 # Version history
├── LICENSE                                      # MIT license
├── docs/2026-modernization-audit/
│   ├── AUVYQ_2026_MODERNIZATION_REPORT.html     # Interactive modernization audit summary
│   └── implementation/
│       ├── IMPLEMENTATION_PROGRESS.md           # Phase checklist (Parts 1–10.4, 12; Part 11 deferred)
│       ├── IMPLEMENTATION_DECISION_LOG.md       # Decision records (DR-001..DR-067)
│       ├── final-verification/                  # Part 12 Chrome release verification suite (12 docs)
│       ├── ai-ml-next-generation/               # Part 10.2 next-gen AI/ML & privacy suite (12 docs)
│       ├── ai-ml-robustness/                    # Part 10.3 robustness & hardening suite (13 docs)
│       └── ai-ml-real-world-validation/         # Part 10.4 real-world eval & promotion suite (13 docs)
└── extension/
    ├── manifest.json                            # Chrome MV3 manifest (v0.4.0)
    ├── esbuild.mjs                              # Bundler & filter compiler orchestrator
    ├── sw.ts & offscreen.ts                     # MV3 service worker & offscreen crypto worker
    ├── core/
    │   ├── backup/                              # Encrypted configuration export/import
    │   ├── cosmetic-engine/ & scriptlet-engine/ # Stealth CSS hiding & anti-circumvention scriptlets
    │   ├── crypto/                              # PBKDF2 + AES-GCM-256 vault helpers
    │   ├── domain/                              # Hostname normalization & registrableDomain
    │   ├── heuristic/                           # tier1.ts (phishing heuristics) + idn.ts (RFC 3492 & skeletons)
    │   ├── ml/                                  # classify.ts, features.ts, url-classifier.ts, builtin-ai.ts,
    │   │                                        # privacy-minimizer.ts, tracker-analyzer.ts, advisors, eval/
    │   ├── rule-compiler/, rule-manager/, rule-parser/, quota-manager/
    │   ├── threat-intelligence/                 # intel.ts + signed feed-validator.ts (atomic rollback)
    │   └── privacy-score/, tracker-registry/, storage/, update-channel/, validation/
    ├── content/                                 # cosmetic-injector, element-picker, consent-assistant, fp-shields, shadow-banner
    ├── ui/                                      # tokens.css, popup/, dashboard/ (9 panels), onboarding/, site-report/, threat-warning/
    ├── rules/                                   # Compiled static DNR rulesets (815 rules across 5 JSON files)
    ├── data/                                    # Filter metadata, malicious/top domains, ML baseline/candidates/manifest
    ├── tools/                                   # Filter compiler, E2E QA, ad audit, validators, and ml-data/ CLI tools
    └── tests/                                   # 40 Vitest test suites (351 unit & integration tests)
```

---

<h2 id="faq">❓ Frequently Asked Questions (FAQ)</h2>

<details>
<summary><strong>Does AUVYQ use AI to block regular ads?</strong></summary>
<p>
<strong>No.</strong> Standard ad and tracker blocking runs through Chromium's native C++ <code>declarativeNetRequest</code> engine (815 static rules + user custom rules) and markerless CSS hiding. All ad blocking and Tier-1 security rules continue working cleanly even when ML and local LLM features are disabled in Settings.
</p>
</details>

<details>
<summary><strong>Does AUVYQ send my browsing history to any server or cloud AI?</strong></summary>
<p>
<strong>No.</strong> Telemetry is disabled (`Zero Telemetry`). URL feature extraction, `v2.1.0-int8-lr` scoring, threat heuristics, and encrypted backups run 100% locally on your machine, and URLs are scrubbed of credentials, path tokens/emails/JWTs, and query secrets prior to inspection UI display or inference caching.
</p>
</details>

<details>
<summary><strong>Why is Firefox not supported yet?</strong></summary>
<p>
Cross-browser / Firefox support (Part 11) is intentionally deferred (`DEFERRED_BY_USER`) so the Chrome MV3 release stays focused and free of untested polyfill shims. Technical migration notes are documented in <a href="docs/2026-modernization-audit/implementation/final-verification/PART_11_DEFERRED_NOTES.md">PART_11_DEFERRED_NOTES.md</a>.
</p>
</details>

<details>
<summary><strong>How are external threat-intelligence feeds validated safely?</strong></summary>
<p>
External feeds are treated strictly as untrusted data domains (never executable code), checked by <a href="extension/core/threat-intelligence/feed-validator.ts">feed-validator.ts</a> against monotonic versions, expiry/age windows, top-domain allowlist protections, SHA-256 digests, and ECDSA P-256 signatures, rolling back atomically on any failure.
</p>
</details>

---

<h2 id="permissions">🛡️ Permissions & Technical Justifications</h2>

| Permission | Technical Justification |
| :--- | :--- |
| `declarativeNetRequest` | Wire-speed network blocking of ads and trackers in Chrome's C++ stack. |
| `storage` & `unlimitedStorage` | Persists local preferences, custom rules, allowlists, and aggregated counters on-device. |
| `scripting` | Injects stealth cosmetic hiding stylesheets, element picker overlay, and Shadow DOM banners. |
| `alarms` | Schedules periodic cookie cleanup, expiring site pause timers, and MV3 maintenance. |
| `offscreen` | Isolates heavy PBKDF2-SHA256 key derivation and AES-GCM encryption off the UI thread. |
| `webNavigation` | Evaluates navigation commitments locally for phishing, IDN, and typosquatting heuristics. |
| `cookies` | Identifies and cleans third-party tracking cookies while safeguarding essential session tokens. |
| `tabs` | Reads active tab URL/host for per-site popup toggles, pauses, and site privacy reports. |
| `<all_urls>` | Enables uniform protection across websites visited by the user. |

---

<h2 id="acknowledgements">👥 Upstream Acknowledgements & Datasets</h2>

- **EasyList & EasyPrivacy** — Open-source ad and tracking filter lists (`licenses/`).
- **Peter Lowe's Blocklist** — Ad and tracking server host list.
- **uBlock Origin Community** — Declarative rule and stealth scriptlet engineering patterns.
- **Phishing.Database** (MIT License) — Offline verified phishing domain evaluation benchmarks.
- **Tranco** (Research top-sites list `GQ5JK`) — Benign domain ranking benchmarks (locally referenced by list ID/rank, non-redistributable upstream subsets respected).

---

<h2 id="author">👤 Author</h2>

**Md. Aktaruzzman Emon**  
- **GitHub Profile:** [@md-aktaruzzman-emon](https://github.com/md-aktaruzzman-emon)  
- **Project Repository:** [AUVYQ-ad-blocker-Extension](https://github.com/md-aktaruzzman-emon/AUVYQ-ad-blocker-Extension)

---

<h2 id="license">📄 License</h2>

This project is open-source under the **[MIT License](LICENSE)**. Third-party filter lists and datasets retain their respective upstream licenses as documented in [`extension/licenses/`](extension/licenses/) and [`DATA_SOURCE_AND_LICENSE_REPORT.md`](docs/2026-modernization-audit/implementation/ai-ml-real-world-validation/DATA_SOURCE_AND_LICENSE_REPORT.md).
