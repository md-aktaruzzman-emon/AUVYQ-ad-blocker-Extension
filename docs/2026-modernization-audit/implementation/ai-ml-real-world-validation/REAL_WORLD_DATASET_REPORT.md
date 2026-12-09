# AUVYQ Part 10.4 — Real-World Dataset Expansion Report

## 1. Summary & Reproducible Ingestion Pipeline
Built a dedicated, reproducible ingestion and hygiene pipeline in [ingest.mjs](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tools/ml-data/ingest.mjs) backed by canonicalization, deduplication, and domain-group audit primitives in [dataset-tools.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/eval/dataset-tools.ts).
All URLs are processed exclusively as strings — **no phishing or suspicious URL is ever requested over the network**.

## 2. Dataset Composition & Real vs. Synthetic Accounting
Recorded in [manifest.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/data/ml/real-world/manifest.json) (`datasetSha256: 5eb173742d0c9794e394dd9beb7a17067bb0eaa1792f034473d3b0491ebc4f1e`):

| Corpus Segment | Records | Unique Domain Groups | Usage Scope |
|---|---:|---:|---|
| **Real-World Websites (Benign + Phishing + External)** | — | **2,631** (`1,374` benign / `1,257` threat) | Real domain generalization & holdout validation (exceeds >= 1,000 target) |
| **Synthetic / Curated & Generated Mutations** | — | 1,036 | Structural edge cases, financial/redirect probes, typosquat/homoglyph unit evaluation |
| **Combined Corpus (Pre-Quarantine -> Final Splits)** | **3,719** | **3,667** | `train: 2,196`, `val: 481`, `test: 641`, `external: 362`, `quarantined: 39` (`33` groups) |

## 3. Category & Test-Slice Distribution
All 11 target categories are explicitly tracked in [manifest.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/data/ml/real-world/manifest.json) and [evaluate.mjs](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tools/ml-data/evaluate.mjs):

- **Popular Benign (`popular_benign` + `normal_benign`):** Tranco rank `<= 10,000` (`400`) + curated authoritative domains (`175`).
- **Non-Popular Benign (`nonpopular_benign` + `non_top_benign` + `external_benign`):** Tranco rank `> 100,000` (`600`), unseen indie sites (`111`), and isolated Tranco `10k–100k` external holdout (`300`).
- **OAuth / SaaS (`oauth_saas`):** `35` enterprise SSO/OAuth & developer SaaS login flows (`4` in `test`).
- **E-Commerce (`ecommerce`):** `25` payment/checkout/billing flows (`3` in `test`).
- **Financial (`financial`):** `24` curated legitimate banking portals (`15`) and banking lure patterns (`9`) (`8` in `test`).
- **IDN Benign & Mixed (`idn_benign` / `idn_all`):** `80` Tranco IDNs + `6` curated international IDNs (`17` benign in `test`).
- **Real Phishing (`phishing_real` + `external_phishing`):** `1,200` MIT-licensed active domains from Phishing.Database + `65` local-only OpenPhish Community apex domains (`external` holdout).
- **Curated Phishing Fixtures (`phishing_fixtures`):** `53` structural/DGA/subdomain/DOM lures (`7` in `test`).
- **Typosquatting (`typosquat` + `typosquat_examples` + `subdomain-manipulation`):** `510` deterministic brand mutations + `22` typosquat examples (`100` typosquats in `test`).
- **Homoglyph Domains (`homoglyph` + `homoglyph_examples`):** `62` Cyrillic lookalike brand mutations + `18` curated punycode/Cyrillic probes (`15` in `test`).
- **Redirect & Unusual URL Structures (`redirect_pattern`, `suspicious_patterns`):** `9` redirect fixtures (`4` in `test`) + `24` raw IP/`@`/percent-encoded fixtures (`4` in `test`).

## 4. Documented Corpus Limitations
1. **Bare Apex Domains:** `Phishing.Database` active-domain entries provide hostnames without deep malicious URL paths, limiting string-only classification on compromised benign-looking SMB hostnames.
2. **Small Curated Slice Counts in `test`:** `oauth_saas` (`n=4`), `ecommerce` (`n=3`), `financial` (`n=8`), `redirect_pattern` (`n=4`), and `unusual_structure` (`n=4`) inherit split discipline from Part 10.3 to avoid contaminating `v2.1.0` evaluation; Wilson bounds widen on small `n`.
3. **Single-Day Temporal Snapshot:** Feeds were retrieved on `2026-12-09`; longitudinal drift evaluation requires scheduled multi-day snapshots (`ingest.mjs` timestamps each fetch).
