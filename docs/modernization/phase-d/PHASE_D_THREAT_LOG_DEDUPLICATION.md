# AUVYQ Phase D — Threat Warning Log Deduplication & State Transitions

**Date:** 2026-12-09  
**Modified File:** `extension/platform-chrome/threat-manager/manager.ts`

---

## 1. Defect Addressed

Previously, `assessNavigation()` (reloads / SPA navigations) and `checkLoginForms()` kept tab threat state at `stage: 'none'` when warning and invoked `logThreat(host, risk, 'warned', recordStats)` unconditionally on every visit, creating repeated identical `'warned'` entries in `STORAGE_KEYS.threatLog` and inflating threat statistics counters.

---

## 2. Deduplication, Transitions & Retention Strategy

1. **Windowed Identity Deduplication Inside `logThreat()`:**
   - Keyed across the persisted log itself (`STORAGE_KEYS.threatLog`) rather than volatile globals alone so deduplication holds even across MV3 service-worker restarts.
   - Normalizes target via `displayHost(host)` (never stores full URLs or sensitive query/path tokens in `threatLog`) and slices `reason` to `200` chars.
   - When `action === 'warned'`, checks the most recent record for `safeHost`: if that latest record is `'warned'`, occurred within `THREAT_WARN_DEDUPE_WINDOW_MS` (`10` minutes), has `severityRank(next) <= severityRank(prev)`, and carries identical primary evidence (`reason`), `logThreat` suppresses the duplicate log entry and returns `false` without calling `recordStats`.
2. **Escalations & Actions Always Preserved:**
   - Severity upgrades (e.g., `'medium'` -> `'high'` or `'malicious'`), changed primary threat evidence (`reason`), explicit user decisions (`'blocked'`, `'continued'`, `'allowlisted'`, `'reported'`, `'left'`), and re-warnings after window expiration always record cleanly.
   - `assessNavigation()` and `checkLoginForms()` also advance `stage` from `'none'` to `'warned'` cleanly.
3. **Bounded Retention & Storage Resilience:**
   - Slices stored log entries strictly to `LIMITS.threatLogEntries` (`200`), tolerates storage read errors gracefully, and preserves user allowlist/continue acknowledgements (`'confirmed'` / `'acknowledged'`).
