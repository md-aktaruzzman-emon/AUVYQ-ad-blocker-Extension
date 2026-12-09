# AUVYQ Part 10.4 — Data Source Availability, Terms & Licensing Report

All source licensing pages were inspected directly via the read-only browser subagent on **2026-12-09 (UTC)** (never accessing listed malicious targets or creating user accounts).

## 1. Verified Source Registry
| Source | URL & Snapshot | Licence / Terms | Redistribution Policy | Status in AUVYQ |
|---|---|---|---|---|
| **Phishing.Database (`phishing-domains-ACTIVE.txt`)** | `github.com/mitchellkrogza/Phishing.Database` (raw SHA-256 `4c6a6bb05e40...684d5`, `393,244` entries) | **MIT License** | Permitted (including commercial use & distribution) with notice | **ACTIVE:** 1,200 clean apex domains sampled in [phishing-database-sample.txt](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/data/ml/real-world/phishing-database-sample.txt) |
| **Tranco Top-1M** | `tranco-list.eu/top-1m.csv.zip` (List ID **`GQ5JK`**, `2026-12-08 22:31:17 GMT`, raw SHA-256 `eb0595ebcc8a...efe56`) | **Mixed Upstream** (CrUX CC BY-SA 4.0, Majestic CC BY 3.0, **Cloudflare Radar CC BY-NC 4.0**) | Domain list **not redistributed** due to non-commercial upstream terms | **LOCAL RAW (git-ignored) + Rank-only commit** ([tranco-sample-ranks.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/data/ml/real-world/tranco-sample-ranks.json) + hashed `domainGroup` in `manifest.json`) |
| **OpenPhish Community Feed** | `openphish.com/feed.txt` (`300` URLs, 12-hour cadence, raw SHA-256 `de710a72e739...6abe`) | **Proprietary Terms of Use** (personal/academic research only; no redistribution or commercial operations) | **Prohibited** | **LOCAL HOLDOUT ONLY (`external` split)** in git-ignored `*.local.json`; zero committed domains, zero training usage |
| **abuse.ch URLhaus** | `urlhaus.abuse.ch/api/` & `abuse.ch/terms-of-use/` | **Not CC0** (Spamhaus primary licensee; Auth-Key required for exports; AI-training/republishing barred without consent) | Prohibited without licence | **SKIPPED & DOCUMENTED** (legacy bulk URL returned HTTP 410) |
| **PhishTank (Cisco Talos)** | `data.phishtank.com/data/online-valid.csv` | CC BY-SA 2.5 | HTTP **403 Forbidden** without registered key; registrations closed | **SKIPPED & DOCUMENTED** |
| **AUVYQ Curated & Mutation Fixtures** | `top-domains.json`, Part 10.3 corpus, `curated-extra.json` | **MIT** | Permitted | **ACTIVE:** Marked `synthetic: true` and tracked strictly separately from real domains |

## 2. Repository Hygiene Enforcement
[.gitignore](file:///c:/z%20code%20emon/Extrention%20for%20crome/.gitignore) explicitly ignores `extension/data/ml/real-world/raw/`, `extension/data/ml/real-world/*.local.json`, and `.tmp-ml-*` scratch bundles so proprietary or non-commercial raw lists are never pushed to GitHub.
