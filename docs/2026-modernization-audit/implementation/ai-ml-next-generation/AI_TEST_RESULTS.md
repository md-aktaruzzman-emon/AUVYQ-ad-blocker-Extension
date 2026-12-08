# AUVYQ — AI & Extension Test Results

**Verification Run Date:** December 8, 2026  

---

## 1. Automated Command Results (100% Real Executed Outputs)

| Check Suite | Command | Outcome | Observed Scope & Summary |
| :--- | :--- | :---: | :--- |
| Reproducible ML Training | `node extension/tools/train-ml-model.mjs` | **PASS** | Trained `2.0.0-int8-lr` on `309` URLs (`299` domains); Test Acc `1.000`, Prec `1.000`, Rec `1.000`, F1 `1.000`, FPR `0.000`, p95 `0.2579 ms` |
| TypeScript Strict Check | `npm --prefix extension run typecheck` | **PASS** | `tsc --noEmit` — `0` errors |
| ESLint & Security Rules | `npm --prefix extension run lint` | **PASS** | `eslint .` — `0` warnings/errors (includes `innerHTML`/`eval` bans) |
| Full Unit & ML Suites | `npm --prefix extension test` | **PASS** | **38 / 38 test files passed, 337 / 337 tests passed** (includes 20 tests in `ai-ml-architecture.test.ts` & 7 tests in `ai-nextgen.test.ts`) |
| Production Build | `npm --prefix extension run build` | **PASS** | `dist/sw.js` `411.7 kb`, `dist/offscreen.js` `11.2 kb` |
| Manifest & Resource Check | `npm --prefix extension run validate` | **PASS** | Verified manifest permissions, CSP, and all required files including `ui/dashboard/panels/ai-intelligence.js` |
| Ad Coverage Benchmark | `node extension/tools/ad-coverage-audit.mjs` | **PASS** | **`133 / 133` (`100%`)** DOM blocks, **`0` false positives** across `22` legitimate controls |
| Chromium Extension E2E | `npm --prefix extension run test:e2e` | **PASS** | Loaded unpacked `extension/dist` in Chromium: Onboarding, Popup (dark/light + 200% zoom), Dashboard 9 panels + `2.0.0-int8-lr` telemetry + scrubbed URL Inspector + Activity Privacy Advisor + Custom Rules FP Assistant + AI opt-out toggle + `axe-core` WCAG 2.2 AA dark/light audit across all panels + Backup Export/Import + Threat Interstitial + Element Picker `Esc` + Cookie Consent Auto-Decline/Opt-Out |

## 2. Newly Verified Scenarios (`extension/tests/ai-nextgen.test.ts`)
- Model artifact schema validation & WebCrypto SHA-256 verification.
- Held-out `test` split (`n = 48`) evaluation & 12-sample OAuth/SaaS challenge URLs scoring `Low Risk` (`< 20`).
- Query-value & credential stripping in `sanitizeUrlForInference` and scrubbed `ANALYZE_URL_INTELLIGENCE` RPC responses.
- AI opt-out (`{ aiEnabled: false }`) bypassing ML while retaining Tier-1 homoglyph/phishing protection, and `{ localLlmEnabled: false }` enforcing deterministic explanations.
- Bounded LRU cache hits, tracker domain evidence attribution (`confirmed_rule`, `heuristic_cname`, `ml_statistical`), smart privacy/filter recommendations, and false-positive rule diagnostics.
