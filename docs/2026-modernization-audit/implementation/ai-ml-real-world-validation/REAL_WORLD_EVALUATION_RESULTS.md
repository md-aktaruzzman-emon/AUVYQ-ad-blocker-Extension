# AUVYQ Part 10.4 — Real-World Per-Slice Evaluation Results

Per-category breakdown extracted verbatim from [evaluation.json](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/data/ml/candidates/cand-1/evaluation.json) across `test` (`N = 641`) and `external` (`N = 362`).

## 1. Test & External Slice Ledger (`FP / TP` Counts)
| Slice (Split) | `n` (`pos`) | `tier1_frozen` (`FP/TP`) | `tier1_current` (`FP/TP`) | `ml_baseline` (`FP/TP`) | `ml_candidate` (`FP/TP`) | `hybrid_candidate` (`FP/TP`) | Notes / Limitations |
|---|---:|---:|---:|---:|---:|---:|---|
| `popular_benign` (`test`) | 105 (0) | `0 / 0` | **`0 / 0`** | `0 / 0` | **`0 / 0`** | **`0 / 0`** | Tranco top-10k + curated top sites |
| `nonpopular_benign` (`test`) | 137 (0) | `4 / 0` | **`0 / 0`** | `4 / 0` | `1 / 0` | `1 / 0` | Tranco `> 100k` + indie domains |
| `oauth_saas` (`test`) | 4 (0) | `0 / 0` | **`0 / 0`** | `0 / 0` | **`0 / 0`** | **`0 / 0`** | Small `n`; corroborated with `val` `5/5` safe |
| `ecommerce` (`test`) | 3 (0) | `0 / 0` | **`0 / 0`** | `0 / 0` | **`0 / 0`** | **`0 / 0`** | Small `n`; checkout/invoice URLs |
| `financial` (`test`) | 8 (3) | `0 / 2` | `0 / 2` | `0 / 2` | **`0 / 3`** | **`0 / 3`** | Synthetic curated bank lures vs real banks |
| `idn_benign` (`test`) | 17 (0) | **`17 / 0` FP** | **`1 / 0` FP** | `0 / 0` | `1 / 0` | `1 / 0` | Major fix: eliminates 100% -> 5.88% IDN FP |
| `phishing_real` (`test`) | 236 (236) | `0 / 6` | `0 / 6` | `0 / 16` | `0 / 18` | `0 / 18` | Bare apex `Phishing.Database` hosts need feed intel (`intel.ts`) |
| `phishing_fixture` (`test`) | 7 (7) | `0 / 3` | `0 / 3` | **`0 / 7`** | `0 / 4` | `0 / 5` | DGA/subdomain/DOM login fixtures |
| `typosquat` (`test`) | 100 (100) | `0 / 95` | `0 / 95` | `0 / 14` | **`0 / 97`** | **`0 / 97`** | Standalone ML improved `14% -> 97%` (hybrid `97%`) |
| `homoglyph` (`test`) | 15 (15) | `0 / 15` | **`0 / 15`** | `0 / 3` | **`0 / 15`** | **`0 / 15`** | Cyrillic/Punycode brand lookalikes |
| `redirect_pattern` (`test`) | 4 (2) | `0 / 0` | `0 / 0` | `1 / 2` | **`0 / 2`** | **`0 / 2`** | Small `n`; open-redirect lures vs SSO callbacks |
| `unusual_structure` (`test`) | 4 (2) | `0 / 0` | `0 / 0` | `0 / 1` | **`0 / 2`** | **`0 / 2`** | Small `n`; public IP/`@`/percent-encoded lures |
| `external_benign` (`external`) | 298 (0) | — | — | `5 / 0` (`1.68%`) | **`2 / 0` (`0.67%`)** | `4 / 0` (`1.34%`) | Tranco `10k–100k` unseen band |
| `external_phishing` (`external`) | 64 (64) | — | — | `0 / 3` (`4.69%`) | `0 / 7` (`10.94%`) | **`0 / 8` (`12.50%`)** | Local OpenPhish truncated apex hosts |

## 2. Hard-Block Safety (`score >= 65` on `test`)
- `tier1_frozen`: `17 / 276` false-positive hard blocks (`6.16%`)
- `tier1_current`: **`1 / 276`** false-positive hard block (`0.36%` — **17x reduction**)
- `hybrid_candidate_currentT1`: **`2 / 276`** hard blocks (`0.72%`, capturing `141` confirmed+heuristic+corroborated threats vs `39` for Tier-1 alone). Note: retaining `v2.1.0-int8-lr` (`hybrid_baseline_currentT1`) keeps hard-block FPR at **`0.36%` (`1/276`)** while avoiding the `chased.com` dictionary regression.
