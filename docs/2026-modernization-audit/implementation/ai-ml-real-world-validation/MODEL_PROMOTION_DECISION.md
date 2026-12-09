# AUVYQ Part 10.4 — Model Promotion & Rollback Decision

**Candidate Evaluated:** `2.2.0-candidate-cand-1-int8-lr` (`candidates/cand-1/model-artifact.json`)  
**Frozen Baseline:** `2.1.0-int8-lr` (`baseline/v2.1.0-int8-lr/MANIFEST.json`, SHA-256 `d780fa3c30cef19594aa10d14e9c240257a06b915f73af2717ac5931a7cd3b40`)  
**Final Automated Decision:** **`REJECT` — Retain `v2.1.0-int8-lr` in Production**

*(Authoritative artifact: [promotion-decision.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/data/ml/candidates/cand-1/promotion-decision.json))*

## 1. 15-Gate Evaluation Ledger
| Gate | Outcome | Observed Measurement |
|---|---|---|
| `dataset-size` | PASS | `2,631` real domain groups (`min 1,000`) |
| `no-leakage` | PASS | Domain overlap `0`, URL overlap `0`, near-duplicate pairs `0` |
| `holdout-discipline` | PASS | Final holdouts untouched during tuning (`config.lock.json`) |
| `reproducible` | PASS | Hash `4f82eb4f1ecf` matched independent `--verify` re-run bit-for-bit |
| `artifact-integrity` | PASS | `verified` (SHA-256) |
| `fpr-test` | PASS | Candidate FPR `0.0072` (`2/276`) vs baseline `0.0217` (`6/276`), cap `<= 0.02` |
| `recall-test` | PASS | Candidate recall `0.3890` vs baseline `0.3918` |
| `calibration-test` | PASS | Brier `0.2086` vs `0.3434`, ECE `0.1566` vs `0.3748` |
| `fpr-external` | PASS | Candidate FPR `0.0134` (`4/298`) vs baseline `0.0201` (`6/298`), cap `<= 0.02` |
| `recall-external` | PASS | Candidate recall `0.1250` vs baseline `0.0625` |
| `calibration-external` | PASS | Brier `0.1506` vs `0.1563`, ECE `0.1255` vs `0.1285` |
| `protected-slices` | PASS | Zero extra false positives on OAuth/SaaS, e-commerce, financial, popular/non-popular/IDN benign slices |
| **`regression-guard`** | **FAIL** | **Max benign regression probe score `91` on `https://chased.com/about` (`limit <= 20`)** |
| `latency` | PASS | Candidate p95 `0.3983 ms` vs baseline `0.4228 ms` |
| `measurable-benefit` | PASS | External F1 improved `+0.1024` (`0.1081 -> 0.2105`) |

## 2. Why `cand-1` Was Rejected & Next Iteration Policy
1. Although `cand-1` cleared all 14 aggregate holdout gates, its shifted prior (`intercept: -1.1368`) and high `punycodeOrLookalike` weight (`+127`) caused ordinary dictionary word **`https://chased.com/about`** (1-edit from `chase.com`) to jump to score **`91` (`High Risk`)** and `pineapple.com` to score **`26`** (`> 20` limit).
2. In adherence to Part 10.4 rules ("Never use the final holdout to tune model weights... If the candidate performs worse on a safety gate, retain `v2.1.0-int8-lr`"), we did **not** cherry-pick weights after viewing `test`/`external` or weaken regression tests.
3. **Production Outcome:** Executed `node tools/ml-data/promote.mjs --rollback` confirming production [model-artifact.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/model-artifact.json) matches frozen `v2.1.0-int8-lr` (`sha256: d780fa3c30...`), paired safely with all verified Tier-1 IDN, compound typosquat, decoded-IDN feature, and threshold-gated fusion improvements (`hybrid_baseline_currentT1`).
