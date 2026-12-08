# AUVYQ Part 10.3 — Dataset Quality & Leakage Report

## 1. Corpus Composition (`extension/data/ml/url-dataset.json` v2.1.0)
Generated deterministically (`SEED = 20261209`) by [train-ml-model.mjs](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tools/train-ml-model.mjs):

| Metric | Value | Notes |
|---|---:|---|
| Total Curated URLs | **503** | Expanded from 309 in `v2.0.0` (+62.8%) |
| Benign Labels (`0`) | **354** | 70.38% benign share |
| Threat Labels (`1`) | **149** | 29.62% threat share |
| Unique Registrable Domains (`domainGroup`) | **490** | Deduplicated canonical `href` |
| Train / Val / Test Split | **348 / 76 / 79** | Stratified by `(label, category)` on `domainGroup` |
| Train / Val / Test Domain Overlap | **0 / 0 / 0** | Automated Vitest assertion verifies **0% leakage** |

## 2. Coverage Across All 8 Required Evaluation Categories
| Category | Total Samples | Label Composition | Data Sources & Attribution |
|---|---:|---|---|
| `normal_benign` | 175 | Benign (`0`) | Remaining unused subset + core from [top-domains.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/data/top-domains.json) |
| `non_top_benign` | 111 | Benign (`0`) | Non-top-list OSS docs, municipal portals, libraries, European UTF-8 IDNs, `.xyz`/`.top`/`.click`/`.info` indie sites (`trustedDomainAnchor === 0`) |
| `oauth_saas` | 35 | Benign (`0`) | Enterprise SSO/OAuth (`accounts.google.com`, `login.microsoftonline.com`, Okta, Auth0), loopback callbacks, indie SaaS logins |
| `ecommerce` | 25 | Benign (`0`) | Stripe/Shopify/PayPal checkouts, billing/invoice/ticket confirmation flows |
| `suspicious_patterns` | 24 | Mixed (`8` benign, `16` threat) | Hard negatives (CDN URLs, long dev slugs, webhooks) + raw IPs, `@` userinfo, percent-encoded evasion paths |
| `phishing_fixtures` | 93 | Threat (`1`) | All 40 entries from [malicious-domains.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/data/malicious-domains.json) (CC0/Abuse.ch) + DGA/subdomain/DOM credential forms |
| `homoglyph_examples` | 18 | Threat (`1`) | Punycode `xn--` lookalikes + Cyrillic mixed-script brand lures |
| `typosquat_examples` | 22 | Threat (`1`) | Leetspeak & 1-edit brand typosquats (`paypa1`, `coinbbase`, `oktaa`, `micros0ft`) |

## 3. Data Quality Rules & Explicit Limitations
- **Filter Lists Not Mislabeled:** `vendor/lists/*` (`easylist.txt`, `easyprivacy.txt`, `peter-lowe.txt`, `annoyances.txt`) remain strictly ad/tracker filter sources and are intentionally excluded from URL phishing labels.
- **Train-Serving Parity:** Vectorization compiles [features.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/features.ts) directly via `esbuild` during training.
- **Scale Limitation (`>= 1,000` Live Websites):** Live external Tranco 1M / OpenPhish ingestion requires network downloads excluded from reproducible offline builds and remains documented in [AI_REMAINING_WORK.md](file:///c:/z%20code%20emon/Extrention%20for%20crome/docs/2026-modernization-audit/implementation/ai-ml-next-generation/AI_REMAINING_WORK.md).
