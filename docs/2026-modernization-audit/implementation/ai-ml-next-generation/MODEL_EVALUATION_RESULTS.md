# AUVYQ — Model Evaluation Results

**Evaluator Command:** `node extension/tools/train-ml-model.mjs` + `vitest run tests/ai-nextgen.test.ts`  
**Artifact Verified:** `extension/core/ml/model-artifact.json` (`sha256: b9751503286b13b98f305a3e083c36825e8cceb8d17d24f7243bb0479dcc66a3`)  

---

## 1. Split & Leakage Integrity

| Split | Sample Count | Domain Allocation Rule | Overlap Across Splits |
| :--- | :---: | :--- | :---: |
| Training | `214` | Stratified by registrable domain (`70%`, `seed=20261208`) | `0` |
| Validation | `47` | Stratified by registrable domain (`15%`, threshold & L2 tuning only) | `0` |
| Held-Out Test | `48` | Stratified by registrable domain (`15%`, untouched during training) | `0` |
| **Total** | **`309`** | **`299` unique registrable domain groups** | **0% leakage** |

## 2. Baseline (`v1.0.0`) vs Upgraded Model (`v2.0.0-int8-lr`) on Held-Out Test Split (`n = 48`)

| Metric | Baseline `v1.0.0` (Hand-Tuned) | Float32 `v2.0.0` | Quantized Int8 `v2.0.0-int8-lr` |
| :--- | :---: | :---: | :---: |
| **Accuracy** | `0.9792` (`97.92%`) | **`1.0000`** (`100.0%`) | **`1.0000`** (`100.0%`) |
| **Precision** | `0.9412` | **`1.0000`** | **`1.0000`** |
| **Recall** | `1.0000` | **`1.0000`** | **`1.0000`** |
| **F1-Score** | `0.9697` | **`1.0000`** | **`1.0000`** |
| **False-Positive Rate** | `0.0313` (`1` FP) | **`0.0000`** | **`0.0000`** |
| **False-Negative Rate** | `0.0000` | `0.0000` | `0.0000` |
| **Brier Score** | — | `0.0050` | `0.0050` |
| **Calibration Error (ECE)** | — | `0.0284` | `0.0284` |

### Held-Out Test Confusion Matrix (`v2.0.0-int8-lr`)

| Actual \ Predicted | Predicted Phishing (`P >= threshold`) | Predicted Benign (`P < threshold`) |
| :--- | :---: | :---: |
| **Actual Phishing** (`16`) | `16` (TP) | `0` (FN) |
| **Actual Benign** (`32`) | `0` (FP) | `32` (TN) |

## 3. Validation & Special Challenge Slices

| Cohort / Slice | Samples | Confusion (`TP / FP / TN / FN`) | Accuracy | FPR | Notes |
| :--- | :---: | :---: | :---: | :---: | :--- |
| Validation Split | `47` | `14 / 0 / 31 / 2` | `0.9574` | `0.0000` | Tuning split prioritizing `0` FPs |
| OAuth / SaaS Challenge Slice | `12` | `0 / 0 / 12 / 0` | `1.0000` | `0.0000` | Google, Microsoft, GitHub, Apple, localhost OAuth |
| Unseen Non-Top Benign Domains | `71` | `0 / 1 / 70 / 0` | `0.9859` | `0.0141` | 1 flagged at `0.544`: `developer-sandbox-notes.click/examples` |

### Error Analysis Note on `developer-sandbox-notes.click/examples`
Because `.click` is a high-abuse TLD combined with multiple hyphens in an unlisted domain, raw ML probability reached `0.544` (`score = 54`). At runtime, `LocalUrlRiskClassifier.classify()` applies the **Corroboration Guard** (`tier1.score < 20` -> capped `<= 60` advisory; never auto-blocked on single/weak signals), preventing user lockouts on legitimate developer domains using newer gTLDs.
