# Filter-List Coverage & Compatibility Research

All candidate upstream filter lists were evaluated directly from their official upstream distributions on `2026-12-09` against AUVYQ's MV3 DNR architecture, parser syntax support, license compatibility, false-positive profile, and file/rule quotas.

| Filter list | Purpose | Syntax compatibility | License checked | Recommended |
| --- | --- | --- | --- | --- |
| **EasyList** (`easylist.to/easylist/easylist.txt`) | Primary ad networks, banner paths, ad containers (`82,310` lines) | High (`4,195` DNR rules w/ Peter Lowe + curated; cosmetic `13,414` generic / `7,575` scoped domains; `~2.7k` `$popup` & `563` `$document` safely skipped) | Checked: **GPLv3 / CC BY-SA 3.0** (`licenses/EASYLIST-LICENSE.txt`) | **Yes — Integrated** |
| **EasyPrivacy** (`easylist.to/easylist/easyprivacy.txt`) | Analytics, web beacons, error/social trackers (`57,789` lines) | Very High (`9,660` DNR rules compiled across 3 compact shards; `~16` unsupported redirect/method rules safely skipped) | Checked: **GPLv3 / CC BY-SA 3.0** (`licenses/EASYPRIVACY-LICENSE.txt`) | **Yes — Integrated** |
| **Peter Lowe's Ad & Tracking List** (`pgl.yoyo.org`) | Curated high-confidence ad/tracking servers (`3,600` lines) | 100% compatible pure `||host^` Adblock syntax | Checked: **CC BY 3.0** (`licenses/PETER-LOWE-LICENSE.txt`) | **Yes — Integrated** |
| **HaGeZi's Multi LIGHT** (`github.com/hagezi/dns-blocklists` `adblock/light.txt`) | Top-1M/10M-filtered ads, trackers, telemetry, OEM metrics (`88,444` lines, `116/126` Turtlecute coverage) | 100% compatible pure `||host^` syntax (`0` cosmetic, `0` exceptions -> batched into `435` total DNR rules across 3 `<922 KB` shards) | Checked: **GPLv3** (`licenses/HAGEZI-LICENSE.txt`) | **Yes — Integrated** |
| **Community / AUVYQ Annoyances** (`vendor/lists/annoyances.txt`) | CMP scripts, cookie banners, newsletter overlays (`83` lines -> `21` DNR rules) | 100% compatible curated ruleset | Checked: **GPLv3 / CC BY-SA 3.0** | **Yes — Preserved** |
| **AdGuard Tracking Protection** (`filters/3.txt`) | Comprehensive tracking & anti-telemetry (`536,956` lines, `18.6 MB`) | Partial (`#%#`, `$?#`, `$removeparam` regexes; huge size exceeds `1 MiB` shard budget without heavy pruning) | Checked: **GPLv3** (`AdguardTeam/AdGuardFilters`) | **Not needed** (HaGeZi LIGHT + EasyPrivacy cover overlap with ~90% smaller footprint) |
| **uBlock Filters / Privacy** (`uBlockOrigin/uAssets`) | uBO-specific scriptlets, procedural & stealth extensions (`13,948` lines) | Low-Medium in MV3 DNR (relies heavily on `+js()`, `:has-text()`, `:style()`, `redirect-rule=`) | Checked: **GPLv3** (`uBlockOrigin/uAssets`) | **Defer** (selectively adopt only MV3-safe fixes if needed) |

## Quota & Size Budget Compliance

- **Chrome MV3 Guaranteed Static Rules:** `30,000` -> **14,359 used (47.86%)**, leaving **15,641** guaranteed rules unused.
- **Static Rulesets Enabled:** `10 / 10` (`quota.ts` safety cap; Chrome supports up to `50`).
- **Max File Size (`validate-resources.mjs` limit `1,048,576` B):** Largest compiled ruleset shard is `rules/easyprivacy.json` (`921,471` B) and `rules/telemetry.json` (`921,342` B) — all **83** files in `dist/` strictly `< 1 MiB`.
- **Service Worker Bundle (`dist/sw.js`):** **`350.8 kb`** (reduced from `469.2 kb`).
