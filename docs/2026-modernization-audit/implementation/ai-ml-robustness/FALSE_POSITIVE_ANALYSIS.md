# AUVYQ Part 10.3 — False-Positive Analysis & Reduction Report

## 1. False-Positive Comparison (`v1.0.0` vs `v2.1.0-int8-lr`)
| Evaluation Slice | `v1.0.0` FP Count (`FPR`) | `v2.1.0-int8-lr` FP Count (`FPR`) | Reduction Factor |
|---|---:|---:|---|
| Held-Out Test Split (`55` Benign) | `9` (`16.36%`) | **`0`** (`0.00%`) | Eliminated in test split |
| Full `non_top_benign` (`111` URLs) | `42` (`37.84%`) | **`6`** (`5.41%`) | **7.0x reduction** |
| Full `ecommerce` (`25` URLs) | `9` (`36.00%`) | **`2`** (`8.00%`) | **4.5x reduction** |
| Full `oauth_saas` (`35` URLs) | `2` (`5.71%`) | **`0`** (`0.00%`) | Eliminated |
| Full `normal_benign` (`175` URLs) | `0` (`0.00%`) | **`0`** (`0.00%`) | Maintained at 0% |

## 2. Residual Full-Corpus False Positives (`8 / 354` Benign URLs)
Every residual ML false positive observed across the entire 503-URL dataset came from `train` split non-top domains combining secondary signals:
1. `https://indie-podcast-network.xyz/creators/login` (`prob: 0.8364`) — `.xyz` + `/login`
2. `https://nordic-photo-journal.click/archives/login` (`prob: 0.8088`) — `.click` + `/login`
3. `https://orders.mountain-gear-supply.net/account/tracking` (`prob: 0.6053`) — 2 hyphens + `/account` + subdomain
4. `https://neighborhood-tools-swap.info/members/signin` (`prob: 0.5762`) — `.info` + hyphens + `/signin`
5. `https://pay.local-community-theater.org/tickets/confirm` (`prob: 0.5550`) — hyphens + `/confirm`
6. `https://w3.org/TR/WCAG22/` (`prob: 0.5371`) — `digitRatio` (`22`) + not in `top-domains.json` (`w3.org`) -> Wait: `w3.org` triggered `digitRatio` on `w3` without top-domain anchor!
7. `https://mountain-coop-grocery.org/account/billing` (`prob: 0.5209`) — hyphens + `/account` + `/billing`
8. `https://municipal-water-utility.org/account/login` (`prob: 0.5166`) — hyphens + `/account/login`

## 3. Production Guardrails Preventing User-Facing Breakage
- **No Uncorroborated Hard Blocks:** In [url-classifier.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/url-classifier.ts), standalone ML outputs without deterministic Tier-1 corroboration are capped below `high`/`malicious` interstitial severity (`score < 65`, verified in [ai-robustness.test.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tests/ai-robustness.test.ts) Test 2 on `pay.local-community-theater.org`).
- **Dictionary Words & IDNs:** `https://chased.com/about`, `https://pineapple.com/recipes/tropical-tart`, `https://grapple.org/products`, `https://café-des-arts.fr/programme`, and `https://zürich-tourismus.ch/veranstaltungen` all score `Low Risk` with 0 false blocks.
- **Enterprise Auth & Developer Sites:** Google, Microsoft, Apple, Okta, GitHub, GitLab, npm, PyPI, Stripe, Shopify, PayPal, AWS, Azure, and GCP all verified at `'none'`/`'low'` severity (`score < 35`).
