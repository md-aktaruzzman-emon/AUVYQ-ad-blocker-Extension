# AUVYQ Real-World Ad-Blocking Baseline & Failure Classification Report

## 1. Benchmark Environment & Pre-Test Verification

- **Benchmark Target:** `https://adblock.turtlecute.org/` (130 total checks: 2 cosmetic checks, 2 ad-script loading checks, 126 third-party host checks across 6 categories)
- **Browser Tested:** Playwright Chromium `HeadlessChrome/158.0.0.0` (isolated temporary profile, no VPN/DNS filter/other extensions)
- **Extension Under Test:** AUVYQ `v0.4.0` (`extension/dist/`)
- **Pre-Test Verification (Baseline):**
  - Master switch enabled: `true`
  - Paused sites: `0` (`sessionRules: []`)
  - Host permissions: `hasTurtlePerm = true` (`<all_urls>`)
  - Enabled modules: `ads: true`, `trackers: true`, `cookies: true`, `heuristics: true`, `annoyances: false`, `fingerprintShields: false`
  - Enabled static DNR rulesets (baseline): `["main", "ads", "trackers", "ads-trackers"]` (`815` total static rules; `24` dynamic rules from `default-filters.txt`)
  - Console/Page errors: `0` unexpected page errors

## 2. Baseline Reproduction Results

| Metric | User Report | Clean Chromium Baseline | True AUVYQ Blocks | Notes |
| --- | --- | --- | --- | --- |
| Total checks | 130 | 130 | 130 | Exact match on test suite version |
| Blocked | **59 (45.4%)** | **60 (46.15%)** | **53 (40.77%)** | Difference caused by dead/TLS-broken hosts timing out in Turtlecute `fetch()` `catch()` |
| Not blocked | **71** | **70** | **77** | `70` HTTP responses + `6–7` external timeout/cert failures without AUVYQ rules |
| Cosmetic Filter (`#cts_test`, `#ad_ctd`) | — | **2 / 2** | **2 / 2** | `BUILTIN_SELECTORS` (`.adsbox`, `.ad-unit`, `.ad-zone`, `.ad-space`) hid both |
| Ad Scripts Loading (`ads.js`, `pagead.js`) | — | **2 / 2** | **2 / 2** | Both blocked with `net::ERR_BLOCKED_BY_CLIENT` |
| Host / Domain Checks (`fetch HEAD`) | — | 56 / 126 | **49 / 126** | Only 49 returned `net::ERR_BLOCKED_BY_CLIENT` |

## 3. Complete Failure Classification Summary

All **77** host checks lacking AUVYQ blocking rules in the baseline (`71` allowed HTTP responses + `6` external `ERR_ABORTED`/`ERR_CERT_COMMON_NAME_INVALID` failures) belong strictly to **Category A — Missing filter-list coverage**, because `extension/vendor/lists/` shipped tiny synthetic snapshots (`easylist.txt` 4.8 KB, `easyprivacy.txt` 3.6 KB, `peter-lowe.txt` 11.0 KB) rather than real upstream community lists.

- **Machine-readable full 77-item classification:** [`FAILURE_CLASSIFICATION.json`](../../../docs/modernization/real-world-ad-blocking/FAILURE_CLASSIFICATION.json)

| Category | Group | Baseline Hosts Missed (Example / Count) | Root Cause | Post-Fix Status |
| --- | --- | --- | --- | --- |
| **Ads** | Amazon (`s3.amazonaws.com` subdomains) | 4/4 (`adtago`, `analyticsengine`, `analytics`, `advice-ads`) | Category A: Missing from toy snapshot; present in EasyList + HaGeZi Multi LIGHT | **4/4 Blocked** |
| **Analytics** | Google Analytics | 1/4 (`click.googleanalytics.com`) | Category A: Parent `google-analytics.com` blocked, `googleanalytics.com` absent | **4/4 Blocked** |
| **Analytics** | FreshWorks | 3/3 (`freshmarketer.com`, `claritybt.`, `fwtracks.`) | Category A: Absent from 3.6 KB `easyprivacy.txt`; present in EasyPrivacy + HaGeZi | **3/3 Blocked** |
| **Analytics** | Stats WP Plugin | 0–1/1 (`stats.wp.com`) | Category A: Absent from baseline DNR rules; present in EasyPrivacy + HaGeZi | **1/1 Blocked** |
| **Error Trackers** | Bugsnag | 4/4 (`notify.`, `sessions.`, `api.`, `app.bugsnag.com`) | Category A: Absent from baseline DNR rules; present in EasyPrivacy | **4/4 Blocked** |
| **Error Trackers** | Sentry | 2/2 (`browser.sentry-cdn.com`, `app.getsentry.com`) | Category A: Absent from baseline DNR rules; present in EasyPrivacy | **2/2 Blocked** |
| **Social Trackers** | Facebook | 2/2 (`pixel.facebook.com`, `an.facebook.com`) | Category A: Only `facebook.com/tr?` path & `main_frame` `removeparam` existed | **2/2 Blocked** |
| **Social Trackers** | Twitter / X | 1/2 (`ads-api.twitter.com`) | Category A: Missing from baseline; covered by AdGuard/HaGeZi Multi LIGHT | **2/2 Blocked** |
| **Social Trackers** | LinkedIn | 1/2 (`analytics.pointdrive.linkedin.com`) | Category A: Only `main_frame` `removeparam` rule existed | **2/2 Blocked** |
| **Social Trackers** | Pinterest | 3/3 (`ads.`, `log.`, `trk.pinterest.com`) | Category A: Only `ct.pinterest.com` was in `ads-trackers.json`; covered by EasyPrivacy/HaGeZi | **3/3 Blocked** |
| **Social Trackers** | Reddit | 2/2 (`events.reddit.com`, `events.redditmedia.com`) | Category A: Covered by EasyPrivacy / HaGeZi Multi LIGHT | **2/2 Blocked** |
| **Social Trackers** | YouTube | 1/1 (`ads.youtube.com`) | Category A: Covered by HaGeZi Multi LIGHT (without blocking `youtube.com`) | **1/1 Blocked** |
| **Social Trackers** | TikTok | 5/7 (`ads-api.`, `ads-sg.`, `analytics-sg.`, `business-api.`, `log.byteoversea.com`) | Category A: Covered by EasyPrivacy / HaGeZi Multi LIGHT | **7/7 Blocked** |
| **Mix** | Yahoo | 8/9 (`analytics.`, `geo.`, `udcm.`, `analytics.query.`, `partnerads.ysm.`, `log.fc.`, `gemini.`, `adtech.yahooinc.com`) | Category A: Covered by EasyPrivacy + Peter Lowe + HaGeZi Multi LIGHT | **9/9 Blocked** |
| **Mix** | Yandex | 6/6 (`extmaps-api.`, `appmetrica.`, `adfstat.`, `metrika.`, `offerwall.`, `adfox.`) | Category A: Only `mc.yandex.ru` & `an.yandex.ru` were in baseline | **5/6 Blocked** (`metrika.yandex.ru` intentionally preserved) |
| **OEMs** | Realme | 4/4 | Category A: Device telemetry absent from baseline; covered by HaGeZi Multi LIGHT | **4/4 Blocked** |
| **OEMs** | Xiaomi | 7/7 | Category A: Device telemetry absent from baseline; covered by HaGeZi Multi LIGHT | **7/7 Blocked** |
| **OEMs** | Oppo | 4/4 | Category A: Device telemetry absent from baseline; covered by HaGeZi Multi LIGHT | **4/4 Blocked** |
| **OEMs** | Huawei | 6/6 | Category A: Device telemetry absent from baseline; covered by HaGeZi Multi LIGHT | **6/6 Blocked** |
| **OEMs** | OnePlus | 1/1 (`click.oneplus.cn`) | Category A: Covered by Peter Lowe + HaGeZi Multi LIGHT | **1/1 Blocked** |
| **OEMs** | Samsung | 4/5 (`samsungads.com`, `smetrics.`, `nmetrics.`, `analytics-api.samsunghealthcn.com`) | Category A: Covered by HaGeZi Multi LIGHT | **5/5 Blocked** |
| **OEMs** | Apple | 7/7 (`iadsdk.`, `metrics.icloud.`, `metrics.mzstatic.`, `api-adservices.`, `books/weather/notes-analytics-events.`) | Category A: Covered by HaGeZi Multi LIGHT / EasyPrivacy | **7/7 Blocked** |

> [!NOTE]
> All 77 unblocked/externally-failed baseline hosts are itemized individually inside [`FAILURE_CLASSIFICATION.json`](../../../docs/modernization/real-world-ad-blocking/FAILURE_CLASSIFICATION.json) with request URL, baseline HTTP/network error, list overlap, and post-fix status (`76/77` now genuinely blocked via `ERR_BLOCKED_BY_CLIENT`).
