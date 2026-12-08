# Changelog

All notable changes to the AUVYQ extension project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.0] - 2026-12-08

### Fixed
- **Offscreen Backup Packaging & Eviction Recovery**: Included `offscreen.html` in `esbuild.mjs` and `validate-resources.mjs` so encrypted backup export/import works in unpacked `dist/`, and re-checked `chrome.offscreen.hasDocument()` on every `ensureOffscreen()` call.
- **DNR Request Observer Schema**: Fixed `MatchedRuleInfo` in `types/chrome.d.ts` and `observer.ts` to read Chrome MV3 `info.rule.ruleId`, `info.rule.rulesetId`, and `info.request.*`, indexed all 5 static rulesets by `${rulesetId}:${ruleId}`, and removed the unpermitted `webRequest` listener.
- **Compiled Generic Cosmetic Rules**: Generated `data/cosmetic/generic.json` (ads vs. annoyances buckets) and wired it into `GET_COSMETIC` so all 126 compiled generic rules apply at runtime; added local bypass cache (`auvyq_cosmetic_bypass`) to avoid first-paint flicker on paused/disabled sites.
- **Per-Site Cookie Assistant Gating**: Gated `consent-assistant.js` via `GET_CONSENT_CONFIG` respecting `autoDeclineCookies` and `perSite[host].disableCookieAssistant` (with `applyPatch` persistence).
- **Threat Action Privilege Flow**: Preserved strict deny-by-default privilege isolation on `THREAT_ACTION` while routing banner escalations safely to the new privileged `ui/threat-warning/warning.html` interstitial (`OPEN_THREAT_INTERSTITIAL`), and scoped threat badges per tab (`tabId`).
- **Dynamic Pack ID Capacity & Collision Fix**: Aligned `PACK_ID_MIN..MAX` (`20000..47999`) with `SAFE_DYNAMIC_CAPACITY = 28000` (disjoint from user custom rules `10000..19999`), and split pause vs. threat session rule IDs.
- **Site Privacy Report & Element Picker Targeting**: Passed `?host=` cleanly from Popup/Dashboard to `report.html` and routed Dashboard element picker triggers to open HTTP(S) website tabs.
- **Compiler Determinism & `$removeparam` Scoping**: Restricted compiled `$removeparam` rules to `main_frame` by default and preserved `compiledAt` timestamps in `data/filter-metadata.json` when sources and outputs are unchanged.

### UI/UX & Accessibility
- **Compact Zero-Scroll Popup**: Streamlined popup hero & 2×2 quick-shield layout to fit comfortably below Chrome's 600px vertical limit with footer always visible.
- **Single Design System & WCAG 2.2 AA Contrast**: Consolidated theme tokens exclusively in `ui/tokens.css`, remediated light/dark status contrast tokens (`>= 4.5:1`), fixed mobile `.privacy-card-gauge` overflow, fixed desktop `.hero-meta` pill stretching and `.threat-status-bar` grids, and synced Privacy Grade thresholds (`A+ >= 95`).
- **Whitelist Panel & Security Hardening**: Modularized `ui/dashboard/` (`shared.js`, `panels/*.js`), added a Site Exceptions/Whitelist manager, replaced all `.innerHTML` usages across the codebase with safe DOM builders, and enforced a global ESLint ban on `.innerHTML`.

### AI, Machine Learning & Intelligent Privacy (`v2.0.0-int8-lr`)
- **Int8-Quantized Calibrated Model (`v2.0.0-int8-lr`)**: Replaced hand-tuned static LR weights with a reproducibly trained, domain-grouped L2 logistic regression model compiled directly against canonical `core/ml/features.ts` (20 features), packaged as a SHA-256 verified Int8 artifact (`core/ml/model-artifact.json`) with WebCrypto verification, bounded 512-entry LRU caching, and `0.0` OAuth/SSO false positives.
- **Privacy-First AI Controls & Query Scrubbing**: Added `core/ml/privacy-minimizer.ts` and `settings.ai` (`enabled`, `localLlmEnabled`, `privacyStrictMode`) toggles in Dashboard Settings so users can opt out of local ML/Prompt API at any time while deterministic security and DNR blocking remain active.
- **Privacy Advisor, Tracker Insights & False-Positive Assistant**: Added `core/ml/privacy-advisor.ts`, `core/ml/false-positive-advisor.ts`, `GET_AI_INTELLIGENCE_OVERVIEW`, and integrated Website Risk Tiers, Evidence Provenance badges, Smart Recommendations (with manual Apply controls), Observed Tracker Classifications, and False-Positive Rule Diagnostics across Dashboard and Site Report UI.

## [0.3.1] - 2026-10-15

### Security
- **Threat Warning Banner Crash Fix**: Fixed `buildShieldSvg` crash on `ShadowRoot` which lacks `createElementNS`, restoring functional in-page threat alerts.
- **Fail-Closed RPC Privileges**: Changed fallthrough in `isPrivilegedSender` to return `false` by default when sender origin context is absent.
- **Privilege Separation**: Removed `THREAT_ACTION` from content-script-allowed RPC types to prevent malicious web pages from triggering domain blocks or forced tab navigation.
- **Scriptlet Nonce Authentication**: Added cryptographic one-time nonce handshake between ISOLATED and MAIN worlds with capture-phase event consumption and immediate listener teardown, preventing untrusted page scripts from injecting scriptlets.
- **Login Phishing Scanner Verification**: Validated `CHECK_LOGIN_FORMS` origin strictly against sender tab URL and removed active tab fallback to eliminate cross-tab threat misdirection.
- **Production Build Key Guard**: Added automated check in `esbuild.mjs` that aborts builds when `NODE_ENV=production` if `DEV_VERIFY_KEY_JWK` is present.
- **Crypto Error Categorization**: Strengthened `VaultError` kinds and verified deterministic SHA-256 digests.

### Fixed
- **Filter Compiler Initiator Mapping**: Mapped ABP `$domain=` rules to DNR `initiatorDomains` instead of destination `requestDomains`, correcting inverted filter scoping.
- **Facebook Tracking Rules**: Fixed `^*` separator syntax in default filter rules to reliably block Facebook pixel and tracking script network requests.
- **CSS Selector Parsing**: Filtered out rule blocks lacking `{` to prevent CSS property declarations from being injected as invalid DOM selectors.
- **Combined Ruleset Logic**: Enabled `ads-trackers` ruleset when either `ads` or `trackers` modules are active.
- **DNR Dynamic Pack Rollback**: Removed all active pack rule IDs before re-applying previous pack rules, preventing duplicate ID collision crashes during rollbacks.
- **Site Pause Navigation**: Permitted direct `main_frame` navigations to paused sites without requiring an external initiator.
- **Settings Migration Data Retention**: Merged existing settings during v1→v2 migration instead of replacing them with defaults.
- **Offscreen Document Lifecycle**: Fixed stale resolved promise retention when Chrome evicts idle offscreen documents under memory pressure.
- **Per-Site Pause Storage Synchronization**: Applied DNR session allow rules prior to committing pause state in persistent storage.
- **Pack Rule Quota Guard**: Added defensive capacity checks in `assignPackIds` to prevent infinite collision loops.
- **GA4 Cookie Classification**: Updated analytics pattern regex to recognize Google Analytics 4 (`_ga_*`) container cookies.
- **Cookie Cleaning Metrics**: Verified return values of `chrome.cookies.remove` so non-existent cookies are not recorded as cleaned.
- **Expert Preset Preservation**: Checked `developerMode: true` in `matchPreset` so Expert users are not reclassified as Maximum.
- **Hostname Port Normalization**: Stripped arbitrary port suffixes (`localhost:3000`, `test.dev:8080`) during hostname normalization.
- **Public Suffix Emission**: Stopped `getDomainCandidates` from emitting public suffixes (e.g. `co.uk`), preventing overbroad domain matching.
- **DNR Session State Cleared**: Cleared session rules and properly awaited default pack activation in `CLEAR_AUVYQ_DATA`.

### Added
- **Localization Files**: Created `_locales/en/messages.json` with complete extension name, description, and UI keys.
- **Onboarding Completion RPC**: Implemented `SET_ONBOARDING_DONE` in RPC types and storage handlers.
- **Handshake Buffer for Fingerprint Shields**: Added `auvyq-fp-ready` event listener to ensure early configuration is not dropped.
- **Annoyances Cosmetic Module Support**: Filtered cookie and newsletter popups in `GET_COSMETIC` according to `settings.modules.annoyances`.

### Performance & Privacy
- **Eliminated Continuous Popup Polling**: Replaced 1.5s interval polling with reactive `chrome.storage.onChanged` event listeners.
- **Canvas Noise Multi-Channel Distribution**: Applied subtle host-deterministic PRNG noise to Red, Green, and Blue channels.
- **Preserved WebGL Canvas Exports**: Retained 3D canvas drawing buffers without blank exports in `toDataURL()`.
- **Randomized WebGL GPU Profiles**: Masked WebGL vendor and renderer across realistic profiles deterministically per origin.
- **Enumerable Navigator Properties**: Configured `hardwareConcurrency` and `deviceMemory` as enumerable properties.
- **Accessibility & Motion Tokens**: Added `prefers-reduced-motion` overrides in `popup.css` and replaced deprecated `unload` with `pagehide`.
### UI & UX Design System
- **Discord & Reddit Inspired Component Architecture**: Upgraded shared tokens, card elevations, badge pills, and dark/light mode contrast across all extension surfaces.
- **WAI-ARIA Radio Group Keyboard Navigation**: Implemented standard ArrowUp/ArrowDown/ArrowLeft/ArrowRight, Home, and End keyboard navigation in onboarding preset cards.
- **Optimized Popup Rendering**: Replaced duplicate 512×512 SVG brand vectors with `<use href="#auvyq-shield-mark" />`, reducing popup HTML size and parse latency.
- **Tokenized Popup Styling**: Replaced hardcoded color literals in `popup.css` and `report.css` with `--auvyq-*` CSS variables, ensuring 4.5:1 text contrast in light theme.
- **Site Pause Concurrency Lock**: Added `pausing` lock on the popup site toggle to prevent race conditions on rapid clicks.
- **Enhanced Empty States**: Added informative illustrations and descriptions for empty cookie tables and threat logs.

## [0.3.0] - 2026-10-05

### Added
- Initial Manifest V3 ad blocking and tracker protection engine.
- Declarative Net Request static rule integration (EasyList, EasyPrivacy, annoyances).
- Cookie Guard and storage partitioning tools.
- Threat heuristics (homoglyph, typosquatting, redirect chain scoring).
- Offscreen crypto vault for PBKDF2 + AES-256-GCM encrypted settings backups.
