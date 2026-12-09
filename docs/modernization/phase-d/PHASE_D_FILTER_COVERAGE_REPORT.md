# AUVYQ Phase D — Filter Compilation & Coverage Report

**Date:** 2026-12-09  
**Source of Truth:** `extension/data/filter-metadata.json`, `tools/compile-filters.mjs`, `tools/ad-coverage-audit.mjs`

---

## 1. Static Ruleset Breakdown (`815` Compiled DNR Rules)

| Static Ruleset | Source Input | DNR Rules Compiled | Duplicate Rules Eliminated | Unsupported Skipped |
| :--- | :--- | :--- | :--- | :--- |
| `rules/easylist.json` | `easylist.txt` + `peter-lowe.txt` | `634` | (Part of `91` total) | `0` |
| `rules/easyprivacy.json` | `easyprivacy.txt` | `102` | (Part of `91` total) | `0` |
| `rules/annoyances.json` | `annoyances.txt` | `21` | (Part of `91` total) | `0` |
| `rules/main.json` | Curated core base | `48` | — | — |
| `rules/ads-trackers.json` | Curated multi-domain | `10` | — | — |
| **Total Static Rules** | **All 5 Manifest Rulesets** | **`815`** | **`91`** | **`0`** |

- **Cosmetic Selectors Compiled:** `137` (`126` unique generic selectors, `1` domain-specific bucket).
- **Scriptlet Rules Compiled:** `4` (dispatched safely via Phase B SW `chrome.scripting.executeScript` `MAIN`-world bridge).
- **DNR Quota Margin:** `815 / 30,000` guaranteed static limit (`2.72%` utilization, `29,185` rules remaining headroom).

---

## 2. Ad-Blocking Fixture Coverage (`tools/ad-coverage-audit.mjs`)

- **Total Tested Elements:** `133`
- **Blocked Elements:** **`133 / 133` (`100%`)** (`0` missed; `32` iframe blocks)
- **Group Breakdown:**
  - Group A (Built-in selector targets): `41/41` (`100%`)
  - Group B (Ad domain iframes): `30/30` (`100%`)
  - Group C (Data-attribute ad patterns): `22/22` (`100%`)
  - Group D (Overlay / interstitial ads): `10/10` (`100%`)
  - Group E (Sponsored / native content): `30/30` (`100%`)
- **False Positives:** **`0`** across all `22` legitimate control items.
