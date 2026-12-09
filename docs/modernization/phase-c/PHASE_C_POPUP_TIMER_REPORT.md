# AUVYQ Phase C — Popup Website-Pause Timer Report

**Date:** 2026-12-09  
**Modified Files:**
- `extension/platform-chrome/rpc/handlers-privacy.ts`
- `extension/types/messages.ts`
- `extension/ui/popup/popup.js`

---

## 1. Root Cause Fixed

`popup.js` previously read `data.siteReport?.remainingSeconds` from the `GET_SNAPSHOT` RPC payload, but `handlers-privacy.ts` (`GET_SNAPSHOT`) never computed or returned `pausedUntil` or `remainingSeconds`. As a result, any 60-minute pause initiated from the popup showed static `"Paused on this site"` text instead of a live remaining duration, and expired pauses left no timer update in an open popup.

---

## 2. Authoritative RPC & UI Countdown Architecture

- **Authoritative Expiration Timestamp (`GET_SNAPSHOT`):** `handlers-privacy.ts` now derives `sitePaused` via `isSitePaused(settings, host)` (respecting expiry automatically), reads `settings.perSite[host]?.pausedUntil`, and exposes `pausedUntil: number | null` and `remainingSeconds: number | null` on `GET_SNAPSHOT` whenever an active finite pause timestamp exists (or `null` cleanly for expired/indefinite/unpaused sites).
- **Popup Live Countdown & Clean Teardown (`popup.js`):**
  - Stores `activePausedUntil` from `GET_SNAPSHOT` and formats real remaining duration (`Paused (<N>m remaining)` or `Paused (<N>s remaining)` when `< 60s`).
  - Displays `'Paused on this site'` when `sitePaused === true` and `pausedUntil === null` without fabricating countdown values.
  - Starts a 1-second UI `setInterval` strictly while `sitePaused === true && activePausedUntil > Date.now()`, triggers a single guarded `refresh()` upon expiration so expired UI transitions back to protected automatically, and calls `clearInterval` cleanly on resume, host change, disable, and `pagehide` (zero background polling when popup is closed).
