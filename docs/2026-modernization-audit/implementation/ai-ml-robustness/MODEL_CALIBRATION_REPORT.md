# AUVYQ Part 10.3 — Probability Calibration & Threshold Report

## 1. Overall Calibration Metrics (Held-Out Test Split, `N = 79`)
| Model | Brier Score (Lower Better) | 10-Bin ECE (Lower Better) | Decision Threshold | Selection Objective |
|---|---:|---:|---:|---|
| Baseline `v1.0.0` | `0.0434` | `0.1007` | `0.40` | Manual hand-tuned |
| `v2.1.0-int8-lr` (Float32) | `0.0236` | `0.0816` | `0.50` | Validation `F1 - 3.5 * FPR` |
| **`v2.1.0-int8-lr` (Int8 Quantized)** | **`0.0236`** | **`0.0815`** | **`0.50`** | L2 `0.0005`, `8,000` epochs |

Brier score improved **45.6%** (`0.0434` -> `0.0236`) and 10-bin ECE dropped **19.1%** (`0.1007` -> `0.0815`) relative to `v1.0.0`. Validation split (`N = 76`) achieved **ECE `0.0487`** and Brier **`0.0325`**.

## 2. 5-Bin Reliability Breakdown (`v2.1.0-int8-lr` Test Split)
| Probability Bin | Sample Count | Avg Predicted Confidence | Empirical Positive Rate | Interpretation |
|---|---:|---:|---:|---|
| `0.0 – 0.2` | 48 | `0.0253` | `0.0000` (0%) | Well calibrated low-risk floor |
| `0.2 – 0.4` | 5 | `0.2412` | `0.2000` (20%) | Closely tracks empirical threat rate (`+0.04` gap) |
| `0.4 – 0.6` | 4 | `0.4831` | `0.2500` (25%) | Boundary uncertainty zone (`Low` margin band) |
| `0.6 – 0.8` | 4 | `0.7749` | `1.0000` (100%) | Conservative margin; all 4 test cases were malicious |
| `0.8 – 1.0` | 18 | `0.9452` | `1.0000` (100%) | High-confidence predictions match 100% positives |

## 3. UI & Score-Band Calibration (`scoreFeatures`)
- **Decision Confidence Separation:** `scoreFeatures()` computes calibrated certainty relative to decision threshold (`0.50`): `confidence = min(0.95, 0.50 + |probability - decisionThreshold| * 0.90)` paired with `confidenceBand: 'High' | 'Moderate' | 'Low'`.
- **User-Facing Risk Tiers:** Mapped consistently across popup, dashboard Inspector, and RPC (`resolveWebsiteRiskTier`):
  - `Low Risk`: `score < 35`
  - `Medium Risk`: `35 <= score < 70`
  - `High Risk`: `score >= 70` or `isConfirmedIntel === true`
  - `Unknown`: invalid/non-HTTP(S) URL or `integrityStatus === 'corrupted'`
- **Quantization Fidelity:** Max weight dequantization error is `0.015253` (`testFloat32` and `testInt8Quantized` produce identical `98.73%` accuracy, `0.9977` ROC-AUC, and `0.0236` Brier score).
