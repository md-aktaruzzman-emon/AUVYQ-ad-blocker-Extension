# Installed Skills Inventory — AUVYQ

This document lists all verified Antigravity skills installed on the local development machine (`%USERPROFILE%\.gemini\config\skills\`) and explains how each contributes to AUVYQ modernization.

> All skills were inspected prior to installation. No external installer scripts were executed. Existing user and built-in skills were preserved untouched.

---

## 1. Pre-Existing Skills Relevant to AUVYQ

| Skill | Location | Status | Contribution to AUVYQ |
| :--- | :--- | :--- | :--- |
| `project-auditor` | `.gemini/config/skills/project-auditor/SKILL.md` | Pre-existing (preserved) | Evidence-based repository audit across docs, code health, tests/CI, and legacy drift |
| `mle-workflow` | `.gemini/config/skills/mle-workflow/SKILL.md` | Pre-existing (preserved) | Production ML lifecycle, dataset quality, leakage prevention, calibration, promotion/rollback |
| `security-audit-skill` | `.gemini/config/skills/security-audit-skill/SKILL.md` | Pre-existing (preserved) | Vulnerability research and codebase security review |
| `brainstorming` | `.gemini/config/skills/brainstorming/SKILL.md` | Pre-existing (preserved) | Architecture trade-off analysis and validation before edits |
| `product-lens` | `.gemini/config/skills/product-lens/SKILL.md` | Pre-existing (preserved) | User-facing product value validation and ICE prioritization |
| `ai-clean-suite` + `antislop-*` | `.gemini/config/plugins/ai-clean-suite/skills/` | Pre-existing plugin | Code comment hygiene, accessibility/UI anti-slop checks |

*(Note: `/chrome-extension-developer` and `/design-system` referenced in earlier prompts were not present on disk prior to this audit; `chrome-extensions` and `frontend-ui-engineering` were installed to close those capability gaps.)*

---

## 2. Newly Installed Skills (13 Verified Skills)

### A. Chrome Extension & Web Platform (`GoogleChrome/modern-web-guidance`)
1. **`chrome-extensions`** (`.gemini/config/skills/chrome-extensions/SKILL.md` + `references/extensions/permissions.md`, `csp-sandbox.md`)
   - **Focus:** Manifest V3 architecture, service worker lifecycle, DNR rule limits, CSP enforcement, least-privilege permissions (`tabs` vs `activeTab`), `scripting.executeScript`, `chrome.storage` quotas, isolated vs main world execution, and `requestAnimationFrame` DOM batching.

### B. TypeScript, Testing, Security & Performance (`0xzahed/antigravity-skills`)
2. **`typescript-engineering`** (`.gemini/config/skills/typescript-engineering/SKILL.md`)
   - **Focus:** Strict typing across extension boundaries, discriminated unions for RPC messages, elimination of unsafe `any` casts, and clean ESM module exports.
3. **`vitest-engineering`** (`.gemini/config/skills/vitest-engineering/SKILL.md`)
   - **Focus:** Deterministic unit and integration test suites, MV3 Chrome API mocking patterns, edge-case coverage, and isolation of async/timer state.
4. **`frontend-security`** (`.gemini/config/skills/frontend-security/SKILL.md`)
   - **Focus:** DOM XSS prevention across popup, dashboard, site-report, threat-warning, and content scripts (`innerHTML` audits, sanitization, safe CSP compliance).
5. **`performance-auditor`** (`.gemini/config/skills/performance-auditor/SKILL.md` + `references/audit-method.md`)
   - **Focus:** CPU/memory efficiency, MutationObserver throttling, service worker wake latency, bundle size control, and cache behavior.

### C. Automated Quality & Hygiene (`Quality-Max/free-qa-skills`)
6. **`dead-code-scan`** (`.gemini/config/skills/dead-code-scan/SKILL.md`)
   - **Focus:** Detecting unused exports, unreferenced modules, orphaned content/UI scripts, and stale code without deleting dynamically loaded extension assets.
7. **`dependency-audit`** (`.gemini/config/skills/dependency-audit/SKILL.md`)
   - **Focus:** Inspecting `extension/package.json` and `package-lock.json` via `npm audit` for CVEs, supply-chain risks, and unnecessary dependencies.
8. **`secret-scan`** (`.gemini/config/skills/secret-scan/SKILL.md`)
   - **Focus:** Scanning tracked source, configs, build scripts, and docs for private keys, signing material, hardcoded credentials, or leaked tokens.

### D. Browser QA, TDD, Privacy, AI Defense & UI Engineering (`JPeetz/agent-skills`)
9. **`playwright-e2e-testing`** (`.gemini/config/skills/playwright-e2e-testing/SKILL.md`)
   - **Focus:** Loading the unpacked Chrome extension in Chromium via Playwright, verifying popup/dashboard/content-script flows, `axe-core` WCAG 2.2 AA accessibility audits, and real DOM filtering verification.
10. **`test-driven-development`** (`.gemini/config/skills/test-driven-development/SKILL.md`)
    - **Focus:** Red-Green-Refactor discipline when fixing bugs across filtering, privacy shields, scam/typosquatting defense, and ML inference.
11. **`prompt-injection-defense`** (`.gemini/config/skills/prompt-injection-defense/SKILL.md`)
    - **Focus:** Defending Chrome Built-in AI (`builtin-ai.ts`) and local NLP prompts against untrusted webpage metadata, URL strings, and DOM injection payloads.
12. **`data-privacy-compliance`** (`.gemini/config/skills/data-privacy-compliance/SKILL.md`)
    - **Focus:** Data minimization, local-first processing guarantees, zero external telemetry/browsing-history leakage, cookie classification safety, and GDPR/privacy transparency.
13. **`frontend-ui-engineering`** (`.gemini/config/skills/frontend-ui-engineering/SKILL.md`)
    - **Focus:** Design token discipline, responsive layout geometry, dark/light theme contrast, keyboard navigation, ARIA states, and eliminating dead/placeholder UI controls.
