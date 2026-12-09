# AUVYQ — Update Security Threat Model

| Threat | Mitigation in Phase G |
|---|---|
| **CDN / Hosting Compromise** | All trust decisions use TUF 1.0.37 cryptographic verification against pinned `root` metadata (`tuf.ts`). A compromised CDN cannot forge `targets`/`snapshot`/`timestamp` signatures. |
| **Rollback Attack** | Monotonic version checks across `root` (`v+1`), `timestamp`, `snapshot`, `snapshot.meta`, and `targets`. Older versions throw `ROLLBACK_DETECTED`. |
| **Freeze Attack** | `assertNotExpired()` rejects expired `root`, `timestamp`, `snapshot`, and `targets` metadata (`EXPIRED_METADATA`). |
| **Mix-and-Match Attack** | `snapshot.json` binds exact `targets.json` version, byte length, and SHA-256; `timestamp.json` binds exact `snapshot.json` version, byte length, and SHA-256. |
| **MITM / Redirect Hijack** | `validateTrustedUpdateUrl()` enforces `https:` only, exact origin match, path prefix match, no URL credentials, and checks `response.url` post-redirect. |
| **Remote Code Execution (MV3)** | Targets are data-only filter text / CSS JSON; `validateListPayload()` rejects HTML/null bytes; no JS, WASM, or dynamic scriptlets are ever downloaded or executed. |
| **Key Reuse / Threshold Bypass** | `verifyTufThreshold()` deduplicates signatures by `keyid`; one compromised key cannot count twice toward an M-of-N threshold. |
| **Interrupted Activation / Corruption** | `UpdateTransactionJournal` + `rollbackToLastGoodPack()` + `dnrMutex` preserve active protection and user custom rules (`10000..19999`). |
| **Telemetry / Privacy Leakage** | Update requests use plain `fetch` with no cookies, no user IDs, no browsing history, and no filter-match telemetry. |
