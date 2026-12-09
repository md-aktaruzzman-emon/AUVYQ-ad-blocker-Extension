# Skill Sources & Provenance Registry

All newly installed skills were fetched directly from raw upstream files after reading and inspecting their full Markdown contents and verifying license/dependency safety.

| Skill Folder | Upstream Repository | Source URL (`raw.githubusercontent.com`) | Additional Reference Files | External Runtime Prerequisites |
| :--- | :--- | :--- | :--- | :--- |
| `chrome-extensions` | `GoogleChrome/modern-web-guidance` | `https://raw.githubusercontent.com/GoogleChrome/modern-web-guidance/main/skills/chrome-extensions/SKILL.md` | `references/extensions/permissions.md`, `references/extensions/csp-sandbox.md` | None (pure guidance) |
| `typescript-engineering` | `0xzahed/antigravity-skills` | `https://raw.githubusercontent.com/0xzahed/antigravity-skills/main/skills/typescript-engineering/SKILL.md` | None | None |
| `vitest-engineering` | `0xzahed/antigravity-skills` | `https://raw.githubusercontent.com/0xzahed/antigravity-skills/main/skills/vitest-engineering/SKILL.md` | None | None (`vitest` already in `extension/`) |
| `frontend-security` | `0xzahed/antigravity-skills` | `https://raw.githubusercontent.com/0xzahed/antigravity-skills/main/skills/frontend-security/SKILL.md` | None | None |
| `performance-auditor` | `0xzahed/antigravity-skills` | `https://raw.githubusercontent.com/0xzahed/antigravity-skills/main/skills/performance-auditor/SKILL.md` | `references/audit-method.md` | None |
| `dead-code-scan` | `Quality-Max/free-qa-skills` | `https://raw.githubusercontent.com/Quality-Max/free-qa-skills/main/skills/dead-code-scan/SKILL.md` | None | None |
| `dependency-audit` | `Quality-Max/free-qa-skills` | `https://raw.githubusercontent.com/Quality-Max/free-qa-skills/main/skills/dependency-audit/SKILL.md` | None | None (`npm audit`) |
| `secret-scan` | `Quality-Max/free-qa-skills` | `https://raw.githubusercontent.com/Quality-Max/free-qa-skills/main/skills/secret-scan/SKILL.md` | None | None |
| `playwright-e2e-testing` | `JPeetz/agent-skills` | `https://raw.githubusercontent.com/JPeetz/agent-skills/main/skills/playwright-e2e-testing/SKILL.md` | None | `playwright-core` + `axe-core` (already installed in `extension/`) |
| `test-driven-development` | `JPeetz/agent-skills` | `https://raw.githubusercontent.com/JPeetz/agent-skills/main/skills/test-driven-development/SKILL.md` | None | None |
| `prompt-injection-defense` | `JPeetz/agent-skills` | `https://raw.githubusercontent.com/JPeetz/agent-skills/main/skills/prompt-injection-defense/SKILL.md` | None | Optional `python3` for offline prompt checks (core rules in Markdown) |
| `data-privacy-compliance` | `JPeetz/agent-skills` | `https://raw.githubusercontent.com/JPeetz/agent-skills/main/skills/data-privacy-compliance/SKILL.md` | None | None |
| `frontend-ui-engineering` | `JPeetz/agent-skills` | `https://raw.githubusercontent.com/JPeetz/agent-skills/main/skills/frontend-ui-engineering/SKILL.md` | None | None |

---

## Evaluated & Intentionally Skipped Candidates

| Candidate | Repository | Reason Skipped |
| :--- | :--- | :--- |
| `modern-web-guidance` meta-skill | `GoogleChrome/modern-web-guidance` | Workflow delegates via `npx -y modern-web-guidance@latest` external CLI; skipped to avoid remote npm execution. Extracted `chrome-extensions` + specific extension references directly instead. |
| `playwright-engineering` | `0xzahed/antigravity-skills` | Duplicate scope with the much deeper `playwright-e2e-testing` (`JPeetz/agent-skills`, 794 lines covering MV3 extension fixtures and axe-core). |
| Generic backend / cloud / framework skills (e.g., Kubernetes, Go, Rust, Next.js) | All 4 repositories | Irrelevant to Chrome Extension MV3 + Vanilla HTML/CSS/TS architecture. |
