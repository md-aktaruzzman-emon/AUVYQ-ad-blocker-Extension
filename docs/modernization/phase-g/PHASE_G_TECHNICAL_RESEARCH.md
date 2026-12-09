# AUVYQ — Phase G Technical Research: TUF 1.0.37, TUF-on-CI & Browser Compatibility

**Research Date:** 2026-12-09  
**Target Platform:** Chrome Extension Manifest V3 Service Worker (`minimum_chrome_version: "120"`)

---

## 1. Official References Consulted

| Standard / Project | URL | Accessed |
|---|---|---|
| **TUF Specification (1.0.37)** | https://theupdateframework.github.io/specification/latest/ | 2026-12-09 |
| **TUF-on-CI** | https://github.com/theupdateframework/tuf-on-ci | 2026-12-09 |
| **TUF-on-CI Repository Maintenance** | https://github.com/theupdateframework/tuf-on-ci/blob/main/docs/REPOSITORY-MAINTENANCE.md | 2026-12-09 |
| **tuf-js** | https://github.com/theupdateframework/tuf-js | 2026-12-09 |
| **MV3 Remote Hosted Code Policy** | https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code/ | 2026-12-09 |
| **Chrome Alarms API** | https://developer.chrome.com/docs/extensions/reference/api/alarms/ | 2026-12-09 |
| **Extension Service Workers** | https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/ | 2026-12-09 |
| **Cloudflare R2 Caching** | https://developers.cloudflare.com/cache/interaction-cloudflare-products/r2/ | 2026-12-09 |

---

## 2. Browser TUF Client Evaluation

- **`tuf-js` (`theupdateframework/tuf-js`):** Coupled to Node.js `fs` and Node's `crypto` module; cannot run natively inside an MV3 Service Worker without heavy shims/polyfills.
- **Selected Architecture (Option B — Scoped Web Crypto TUF 1.0.37 Client):** Implemented `extension/core/update-channel/tuf.ts` using only `globalThis.crypto.subtle` and `TextEncoder` (zero Node.js dependencies, zero npm additions). Implements OLPC Canonical JSON, TUF `keyid` derivation, ECDSA P-256 & Ed25519 verification, threshold signature deduplication, sequential root rotation (`v+1` verified by old & new roots), and full `timestamp` -> `snapshot` -> `targets` -> target hash/size verification.
- **TUF-on-CI + GitHub Pages:** Evaluated and selected as the recommended deployment model for a **separate dedicated update repository** (template in `docs/modernization/phase-g/tuf-repo-template/`), using offline hardware-backed `root`/`targets` keys and KMS-backed online `timestamp`/`snapshot` signing.
