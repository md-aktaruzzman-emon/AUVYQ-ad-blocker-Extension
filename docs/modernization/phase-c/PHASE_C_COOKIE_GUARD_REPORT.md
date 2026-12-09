# AUVYQ Phase C — Smart Cookie Guardian Modernization Report

**Date:** 2026-12-09  
**Modified Files:**
- `extension/platform-chrome/cookie-guard/guard.ts`
- `extension/platform-chrome/request-observer/observer.ts`
- `extension/sw.ts`

---

## 1. Root Causes Identified & Resolved

1. **Unrestricted Global Cookie Sweep Inside `cleanupForTab()`:**
   - **Pre-fix behavior:** `cleanupForTab(settings, _tabId, observedTrackerHosts)` invoked `sweepTrackerCookies(settings)` (`chrome.cookies.getAll({})`) unconditionally under `strong`/`maximum` presets AND whenever `observedTrackerHosts.size === 0` under `balanced`. In production Chrome Web Store builds lacking `declarativeNetRequestFeedback`, `observedTrackerHosts` is always empty, causing *every* tab close to enumerate and delete cookies across unrelated domains globally.
   - **Fix implemented:** `cleanupForTab` now strictly scopes lookups to verified tracker hosts present in `observedTrackerHosts` using `chrome.cookies.getAll({ domain: normalized })`. When `observedTrackerHosts` is empty or no `tabHost` context justifies action, `cleanupForTab` returns `{ removed: 0, skipped: 'no tracker hosts observed' }` cleanly without ever querying `chrome.cookies.getAll({})`.

2. **Website Pause Protection Gaps (`isSitePausedForCookie`):**
   - **Pre-fix behavior:** `cleanupForTab` omitted `isSitePausedForCookie` checks inside the per-host loop, and `isSitePausedForCookie` checked only exact `settings.perSite[host]?.paused === true` without walking parent registrable domains or checking expired `pausedUntil` timestamps.
   - **Fix implemented:** `isSitePausedForCookie(settings, cookieDomain)` now strips leading dots cleanly, walks `getDomainCandidates(host)` (so pausing `example.com` protects `.example.com` and `sub.example.com`), and delegates to `isSitePaused(settings, candidate)` (automatically ignoring expired `pausedUntil` pauses). Both `tabHost` (recorded ephemerally per tab in `observer.ts` and cleared on `noteTabRemoved`) and each target host / `cookie.domain` are verified before touching any cookie.

3. **`chrome.cookies.onChanged` Self-Re-Entrancy Loop:**
   - **Pre-fix behavior:** Truncating a long-lived tracking cookie via `chrome.cookies.set()` or removing it via `chrome.cookies.remove()` fired `chrome.cookies.onChanged` immediately without tracking extension-initiated mutations.
   - **Fix implemented:** Added `inFlightCookieOps` (`Set<string>`) with `try/finally` cleanup and a bounded 512-entry `recentCookieOps` TTL map (`SELF_TRIGGER_TTL_MS = 2000`) keyed by `${storeId}|${hostScope}|${name}|${path}`. Re-entrant events for the same store/cookie are suppressed cleanly while distinct `storeId`s (e.g., incognito/containers `'1'`) and distinct cookies execute normally, and failures clear in-flight state immediately.

4. **Safe Partial Error Handling & Zero Value Logging:**
   - Individual cookie removal failures inside loops remain non-fatal to avoid aborting remaining valid deletions; raw cookie values are never logged or persisted in caches.
