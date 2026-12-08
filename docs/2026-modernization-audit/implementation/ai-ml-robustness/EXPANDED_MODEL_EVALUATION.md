# AUVYQ Part 10.3 — Expanded Model Evaluation (`v2.1.0-int8-lr` vs `v1.0.0`)

## 1. Held-Out Domain-Disjoint Test Split (`N = 79`, 0% Domain Overlap)
Full results stored in [evaluation-report.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/data/ml/evaluation-report.json) and summarized in [model-artifact.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/model-artifact.json).

| Metric | Baseline `v1.0.0` (Test) | `v2.1.0-int8-lr` Float32 | `v2.1.0-int8-lr` Int8 (Runtime) | 95% Bootstrap CI (1,000 resamples) |
|---|---:|---:|---:|---|
| Accuracy | 88.61% (`0.8861`) | 98.73% (`0.9873`) | **98.73%** (`0.9873`) | `[0.9620, 1.0000]` |
| Precision | 72.73% (`0.7273`) | 100.00% (`1.0000`) | **100.00%** (`1.0000`) | — |
| Recall | 100.00% (`1.0000`) | 95.83% (`0.9583`) | **95.83%** (`0.9583`) | — |
| F1-Score | 0.8421 | 0.9787 | **0.9787** | `[0.9231, 1.0000]` |
| False-Positive Rate (FPR) | 16.36% (`9/55`) | 0.00% (`0/55`) | **0.00%** (`0/55`) | `[0.0000, 0.0000]` |
| False-Negative Rate (FNR) | 0.00% (`0/24`) | 4.17% (`1/24`) | **4.17%** (`1/24`) | — |
| ROC-AUC | 1.0000 | 0.9977 | **0.9977** | `[0.9898, 1.0000]` |
| PR-AUC | 1.0000 | 0.9954 | **0.9954** | — |
| Brier Score | 0.0434 | 0.0236 | **0.0236** | — |
| 10-Bin ECE | 0.1007 | 0.0816 | **0.0815** | — |
| Confusion Matrix (`TP/FP/TN/FN`) | `24 / 9 / 46 / 0` | `23 / 0 / 55 / 1` | **`23 / 0 / 55 / 1`** | — |

## 2. Per-Category Breakdown (Full 503 Corpus & Held-Out Test)
| Category | `v2.1.0` Full Acc (`N`) | `v2.1.0` Full FP / FN | `v2.1.0` Test Acc (`N`) | Baseline `v1` Full Acc / FP |
|---|---:|---|---:|---|
| `normal_benign` | **100.00%** (`175`) | `0 / 0` | **100.00%** (`27`) | 100.00% / `0` |
| `oauth_saas` | **100.00%** (`35`) | `0 / 0` | **100.00%** (`5`) | 94.29% / `2` |
| `ecommerce` | **92.00%** (`25`) | `2 / 0` | **100.00%** (`4`) | 64.00% / `9` |
| `non_top_benign` | **94.59%** (`111`) | `6 / 0` | **100.00%** (`17`) | 62.16% / **`42`** |
| `suspicious_patterns` | **87.50%** (`24`) | `0 / 3` | **80.00%** (`5`, `FN=1`) | 87.50% / `3` |
| `homoglyph_examples` | **83.33%** (`18`) | `0 / 3` | **100.00%** (`3`) | 72.22% / `0` |
| `phishing_fixtures` | **97.85%** (`93`) | `0 / 2` | **100.00%** (`14`) | 100.00% / `0` |
| `typosquat_examples` | **59.09%** (`22`) | `0 / 9` | **100.00%** (`4`) | 95.45% / `0` |

## 3. Honest Error Analysis & Hybrid Architecture Rationale
- **Full-Corpus Residual Errors:** `8` False Positives (`non_top_benign` / `ecommerce` indie domains combining `.click`/`.xyz`/`.info` or `/account/login` routes) and `17` False Negatives (`typosquat_examples` such as `coinbbase-asset-check.net`, `oktaa-sso-login-help.net` plus `1` test FN `cloud-storage-mirror.click/chase/banking/auth` at `prob = 0.3077`).
- **Architectural Implication:** On `non_top_benign`, `v2.1.0` slashed false alarms **7x** (`42` -> `6`), while low-lexical-anomaly brand typosquats cleanly prove why Tier-1 Damerau-Levenshtein matching in [tier1.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/heuristic/tier1.ts) remains authoritative (`classify.ts` hybrid fusion) rather than replacing deterministic security rules with pure ML.
