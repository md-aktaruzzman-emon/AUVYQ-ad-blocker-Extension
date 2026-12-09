# AUVYQ Part 10.4 — Typosquatting, IDN & Hybrid Detection Report

## 1. Root-Cause Diagnosis on Real-World Data
Evaluating `tier1_frozen` and `ml_baseline` (`v2.1.0-int8-lr`) on the 481-domain validation split uncovered three concrete defects:
1. **100% False-Positive Rate on Legitimate IDNs (`11/11` `val`, `17/17` `test`):** [tier1.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/heuristic/tier1.ts) previously flagged *every* `xn--` Punycode label as a phishing homoglyph (`+55`), while [features.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/features.ts) computed `digitRatio`, `consonantRatio`, `hyphenCount`, and `domainEntropy` on raw RFC 3492 base-36 Punycode strings (`xn--80aaco5bemccfl7i` looked like DGA digits + consonants, triggering `9/11` ML FPs!).
2. **Compound Hyphen & Leet Typosquat Misses:** `paypa1-resolution-help.net`, `instagrram-support-appeal.net`, and `chasse-online-alerts.com` evaded `typosquatCheck()` because `extractBrandLabel` inspected the entire 20+ character hyphenated domain rather than leet-folded tokens (`paypa1` -> `paypal`) and long-brand (`>= 7` char) hyphenated tokens (`instagrram` -> `instagram`), and `xn--netfli-0ya.click` was only decoded conceptually rather than checked against brand skeletons (`netflui` vs `netflix`).
3. **Standalone ML Weakness on `typosquat` (`14%` test recall for `ml_baseline`):** Without deterministic brand-similarity signals feeding ML or Tier-1, URL string entropy/ratios miss 1-character typosquats.

## 2. Engineering Fixes Implemented (Zero-Dependency)
- **[idn.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/heuristic/idn.ts):** Implemented pure RFC 3492 `punycodeDecode()`, Unicode script detection (`scriptsOf`), diacritic + UTS #39 confusable folding (`confusableSkeleton`), `leetFold()`, and principled `isHomoglyphLabel()` — flagging **only** malformed punycode, mixed-script labels (`аpple`), whole-script Cyrillic/Greek folding 100% to ASCII `>= 4` chars (`еріс` -> `epic`), or IDN confusable-skeleton spoofs of protected brands.
- **[tier1.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/heuristic/tier1.ts):** Integrated `isHomoglyphLabel` into `detectHomoglyph()` and added leet-fold + hyphen-token checks (`>= 7`-char brands) + decoded IDN skeleton edit-distance checks into `typosquatCheck()`. Kept 4-char non-digit ASCII short-domain guard intact to avoid flooding legitimate 4-char `.com`/`.tv` domains.
- **[features.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/features.ts):** Decoded `xn--` labels cleanly via `analyzeLabel()` before computing `domainEntropy`, `digitRatio`, `consonantRatio`, `hyphenCount`, and `consonantClusterLen`.

## 3. Three-Way Comparison on Held-Out `test` Split (`N = 641`)
| Approach | `typosquat` Recall (`n=100`) | `homoglyph` Recall (`n=15`) | `idn_benign` FPR (`n=17`) | Overall Test FPR (`n=276`) | Overall Test Precision |
|---|---:|---:|---:|---:|---:|
| **1. Deterministic Before (`tier1_frozen`)** | 95.0% (`95/100`) | 100% (`15/15`) | **100.0% (`17/17` FP!)** | 7.97% (`22/276`) | 84.62% |
| **1b. Deterministic After (`tier1_current`)** | 95.0% (`95/100`) | 100% (`15/15`) | **5.88% (`1/17` FP)** | **0.36% (`1/276`)** | **99.18%** |
| **2. ML Only (`ml_baseline` v2.1.0)** | 14.0% (`14/100`) | 20.0% (`3/15`) | **0.00% (`0/17` FP)** | 1.81% (`5/276`) | 90.00% |
| **2b. ML Only (`ml_candidate` cand-1)** | **97.0% (`97/100`)** | 100% (`15/15`) | 5.88% (`1/17` FP) | 0.72% (`2/276`) | 98.60% |
| **3. Hybrid Baseline (`v2.1.0` + `tier1_current`)** | 95.0%+ (`hybrid_baseline_currentT1`) | 100% (`15/15`) | **5.88% (`1/17` FP)** | **2.17% (`6/276`)** | **95.97%** |
| **3b. Hybrid Candidate (`cand-1` + `tier1_current`)** | **97.0% (`97/100`)** | 100% (`15/15`) | 5.88% (`1/17` FP) | **0.72% (`2/276`)** | **98.61%** |

Deterministic heuristics remain essential: confirmed threat intelligence stays separated (`threatType: 'confirmed'`) from advisory heuristics/ML, and ordinary legitimate non-English IDNs dropped from **100% false-positive rate down to 5.88% (`1/17`)** on unseen Tranco IDNs (verified 0/7 on curated `münchen.de`, `日本語.jp`, `русский-пример.рф`, etc.).
