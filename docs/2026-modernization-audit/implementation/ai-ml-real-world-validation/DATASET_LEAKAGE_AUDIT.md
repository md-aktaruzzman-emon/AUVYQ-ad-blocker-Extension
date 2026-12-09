# AUVYQ Part 10.4 — Dataset Hygiene, Split & Leakage Audit Report

Audited by [dataset-tools.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/eval/dataset-tools.ts) and verified automatically in [part10-4-real-world-validation.test.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tests/part10-4-real-world-validation.test.ts).

## 1. Multi-Stage Hygiene & Leakage Controls
1. **Canonicalization & Scheme Validation (`canonicalizeUrl`):** Enforces `http:`/`https:`, normalizes hostnames via `normalizeHostname()`, maps Unicode IDNs to Punycode consistently, strips `#fragment`, and rejects malformed/oversized (`> 4,096` chars) records. (`1` invalid record dropped on ingest out of `3,476` pooled).
2. **Cross-Label Noise Removal (`dedupeRecords`):** Eliminates exact lowercase URL duplicates and drops any real-world `domainGroup` appearing with conflicting benign & phishing labels across feeds (plus removing any Tranco `<= 100k` domain overlap from `Phishing.Database` sampling to suppress compromised-platform label noise).
3. **Per-Group Cap (`capPerGroup(kept, 3)`):** Prevents shared hosting domains from flooding any split with >3 records.
4. **Domain-Group & Cluster-Aware Splitting (`splitByDomainGroup`):** Groups every URL by `registrableDomain` — AND groups synthetic brand mutations (`typosquat`, `homoglyph`, `subdomain-manipulation`) by `clusterKey: brand:<target>` — so multiple variants targeting the same brand never straddle `train` vs `test`. Legacy Part 10.3 curated groups retain their prior split so baseline `v2.1.0-int8-lr` never sees training data during comparison.
5. **Near-Duplicate Quarantine (`quarantineNearDuplicates`):** Detects cross-split `damerauLevenshtein <= 1` or identical core-label across different TLDs between same-class `train` and evaluation groups. Quarantined **`33` domain groups** (`39` records) cleanly out of `val`/`test`/`external`.

## 2. Final Audited Leakage Counts (`manifest.json`)
| Leakage Check | Result | Pass Criteria |
|---|---:|---|
| Exact URL Overlap (`train` vs `val` / `test` / `external`) | **0** | Must equal `0` |
| Registrable Domain Group Overlap (`train` / `val` / `test` / `external`) | **0** | Must equal `0` |
| Same-Class Near-Duplicate Pairs (`train` vs eval splits) | **0** | Must equal `0` |
| Holdout Isolation (`config.lock.json`) | **Enforced** | `test` & `external` evaluated once after candidate lock (`holdoutEvaluatedAt: 2026-12-09T05:36:49Z`) |

## 3. Split Inventory After Quarantine
- `train`: **2,196** records (`2,165` groups) — weight fitting only
- `val`: **481** records (`480` groups) — L2, class weight, & threshold selection only
- `test`: **641** records (`640` groups) — frozen holdout evaluation
- `external`: **362** records (`362` groups: `300` unseen Tranco `10k–100k` + `62/65` distinct OpenPhish apex domains) — external out-of-distribution holdout
- `quarantined`: **39** records (`33` groups) — excluded from evaluation to preserve split independence
