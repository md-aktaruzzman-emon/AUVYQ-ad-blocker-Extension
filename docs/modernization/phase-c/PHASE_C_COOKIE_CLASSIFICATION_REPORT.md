# AUVYQ Phase C — Unified Cookie Classification Report

**Date:** 2026-12-09  
**New Canonical Module:** `extension/core/cookie-classifier/classifier.ts`  
**Consumers Updated:** `platform-chrome/cookie-guard/guard.ts`, `platform-chrome/rpc/handlers-privacy.ts`, `ui/dashboard/panels/threats-cookies.js`, `ui/dashboard/dashboard.css`

---

## 1. Duplicate Classifier Conflict Resolved

Prior to Phase C, two incompatible classifiers operated independently:
- `platform-chrome/rpc/handlers-privacy.ts` (`classifyCookieCategory`) classified `__cf_bm` and `APISID` / `SAPISID` / `__Secure-3PAPISID` as `'tracker'`, and missed `cf_clearance`, `wordpress_logged_in_*`, `cart`, `cart_id`, and `checkout_token` (returning `'unknown'` or letting host heuristics win).
- `platform-chrome/cookie-guard/guard.ts` (`isKnownTrackingCookie`) protected those same cookies (`false`).

This meant the Privacy Dashboard UI could mark protected cookies as deletable trackers (`__cf_bm`, `APISID`) or display inconsistent protection statuses.

---

## 2. Single Source of Truth (`core/cookie-classifier/classifier.ts`)

Both `guard.ts` and `handlers-privacy.ts` now import from `core/cookie-classifier/classifier.ts`:

| Evaluation Priority | Detailed Category | Protected (`isProtected`) | Examples & Evidence |
| :--- | :--- | :--- | :--- |
| 1. Security / Bot / CSRF | `security` | **Yes** (`isTracker: false`) | `__cf_bm`, `__cfuvid`, `cf_clearance`, `cf_chl_*`, `datadome`, `AWSALB*`, `csrf*`, `xsrf*`, `__Host-*` |
| 2. Auth & Identity | `authentication` | **Yes** (`isTracker: false`) | `SID`, `HSID`, `SSID`, `APISID`, `SAPISID`, `__Secure-[13]P*`, `PHPSESSID`, `JSESSIONID`, `wordpress_logged_in_*`, `li_at`, `auth*`, `jwt*`, `sso*` |
| 3. Shopping & Checkout | `shopping` | **Yes** (`isTracker: false`) | `cart`, `cart_id`, `cart_*`, `basket`, `order`, `checkout`, `checkout_token`, `checkout_*`, `wp_woocommerce_session*`, `PrestaShop-*` |
| 4. Advertising Cookies | `advertising` | No (`isTracker: true`) | `IDE`, `DSID`, `Conversion`, `NID`, `ANID`, `_fbp`, `_fbc`, `fr`, `cto_bundle`, `_uetsid`, `uuid2` |
| 5. Analytics & Replay | `analytics` | No (`isTracker: true`) | `_ga`, `_ga_*`, `_gid`, `_clck`, `_hjSession*`, `__utma`, `ajs_user_id`, `amplitude_id*` |
| 6. Strict 1P Attributes | `essential` | **Yes** (`isTracker: false`) | `httpOnly === true && sameSite === 'strict'` on non-tracker domains |
| 7. Domain Registry Fallback | `advertising` / `analytics` / `tracker` / `essential` | Dependent | Derived from `cookie-classification.json` & `TRACKER_REGISTRY` |
| 8. Fallback | `unknown` | **Kept** (`isTracker: false`) | Unrecognized first-party or generic cookies |

Dashboard UI styling (`dashboard.css`) and action buttons (`threats-cookies.js`, `removeSingleTrackingCookie`) were aligned so protected categories (`authentication`, `security`, `shopping`, `essential`, `session`) always render protected `kept` pills and cannot be deleted through `REMOVE_COOKIES`.
