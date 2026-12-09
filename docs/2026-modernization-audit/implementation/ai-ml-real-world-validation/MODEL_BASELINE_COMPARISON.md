# AUVYQ Part 10.4 — Baseline vs. Candidate Comparison Report

All variants were evaluated under identical deterministic conditions using [evaluate.mjs](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tools/ml-data/evaluate.mjs) across the frozen unseen `test` (`N = 641`) and `external` (`N = 362`) holdouts. Both artifacts verified (`integrity: verified`).

## 1. Frozen Held-Out `test` Split (`N = 641`, `365` Threat / `276` Benign)
| Model / Variant | Acc (`95% CI`) | Prec | Rec | F1 (`95% CI`) | FPR (`95% Wilson`) | Brier | ECE | ROC-AUC | PR-AUC |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `hybrid_baseline_frozenT1` (Pre-10.4) | 0.6115 `[0.569,0.651]` | 0.8412 | 0.3918 | 0.5346 `[0.482,0.585]` | 0.0978 (`27/276`) `[0.068,0.139]` | 0.3599 | 0.3867 | 0.7299 | 0.7267 |
| **`hybrid_baseline_currentT1` (Retained Active)** | **0.6443** `[0.601,0.679]` | **0.9597** | **0.3918** | **0.5564** `[0.502,0.606]` | **0.0217** (`6/276`) `[0.010,0.047]` | 0.3434 | 0.3748 | 0.7656 | 0.8023 |
| `ml_baseline` (`v2.1.0` ML-only) | 0.4930 `[0.454,0.529]` | 0.9000 | 0.1233 | 0.2169 `[0.166,0.267]` | 0.0181 (`5/276`) `[0.008,0.042]` | 0.4137 | 0.4361 | 0.7684 | 0.7954 |
| `ml_candidate` (`cand-1` ML-only) | 0.6474 `[0.604,0.683]` | 0.9860 | 0.3863 | 0.5551 `[0.498,0.605]` | 0.0072 (`2/276`) `[0.002,0.026]` | **0.1969** | **0.1377** | **0.7888** | **0.8534** |
| `hybrid_candidate_currentT1` | **0.6490** `[0.607,0.688]` | **0.9861** | 0.3890 | **0.5580** `[0.504,0.609]` | **0.0072** (`2/276`) `[0.002,0.026]` | 0.2086 | 0.1566 | 0.7781 | 0.8253 |

## 2. External Holdout Split (`N = 362`: `64` OpenPhish + `298` Tranco 10k–100k)
| Variant | Acc (`95% CI`) | Prec | Rec | F1 (`95% CI`) | FPR (`95% Wilson`) | Brier | ECE | ROC-AUC | PR-AUC |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `hybrid_baseline_currentT1` | 0.8177 `[0.776,0.859]` | 0.4000 | 0.0625 | 0.1081 `[0.025,0.215]` | 0.0201 (`6/298`) `[0.009,0.043]` | 0.1563 | 0.1285 | 0.5849 | 0.2265 |
| `ml_baseline` (`v2.1.0`) | 0.8177 `[0.776,0.859]` | 0.3750 | 0.0469 | 0.0833 `[0.000,0.180]` | 0.0168 (`5/298`) `[0.007,0.039]` | 0.1575 | 0.1332 | 0.5785 | 0.2431 |
| **`ml_candidate` (`cand-1`)** | **0.8370** `[0.801,0.873]` | **0.7778** | 0.1094 | 0.1918 `[0.085,0.313]` | **0.0067** (`2/298`) `[0.002,0.024]` | 0.1563 | 0.1436 | **0.6172** | **0.3327** |
| `hybrid_candidate_currentT1` | 0.8343 `[0.798,0.870]` | 0.6667 | **0.1250** | **0.2105** `[0.100,0.338]` | 0.0134 (`4/298`) `[0.005,0.034]` | **0.1506** | **0.1255** | 0.6108 | 0.2641 |

## 3. Base-Rate Reality Check (Prevalence-Adjusted Precision)
Evaluating at 1% phishing base rate vs balanced splits:
- On `test`, expected real-world precision at `1%` prevalence improves from `0.0389` (`hybrid_baseline_frozenT1`) -> **`0.1542`** (`hybrid_baseline_currentT1`) -> `0.3531` (`hybrid_candidate_currentT1`), proving why advisory ML predictions (`<= 60` cap) MUST NEVER trigger autonomous hard blocks without Tier-1 corroboration or confirmed threat intel.
