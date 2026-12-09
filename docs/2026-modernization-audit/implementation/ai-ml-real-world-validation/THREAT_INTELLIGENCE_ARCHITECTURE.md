# AUVYQ Part 10.4 — Signed Threat-Intelligence Update Architecture

## 1. Architecture Summary
Built and verified [feed-validator.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/threat-intelligence/feed-validator.ts), integrating directly with AUVYQ's existing ECDSA P-256 verification utilities (`verifySignature`, `signatureMessage` in [channel.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/update-channel/channel.ts)).

- **Data-Only Guarantee:** External feed manifests (`ThreatFeedPayload`) are parsed strictly as inert JSON domain lists (`domains[]`). Zero remote JavaScript, filter expressions, or executable scripts can ever be loaded or evaluated.
- **No Unsolicited Background Fetch Added:** Extension core remains offline-first (`intel.ts`) while providing the verified validator + atomic swap path for future opted-in MIT feeds (e.g., signed snapshots of `Phishing.Database`).

## 2. Enforced Security & Integrity Gates (`DEFAULT_FEED_POLICY`)
| Check | Policy Threshold / Rule | Protection Against |
|---|---|---|
| Schema & Monotonic Version | `schema === 1`; `payload.version > active.version` | Downgrade / replay rollback attacks |
| Issuance & Expiry Windows | `issuedAt <= now + 5m`; `expiresAt > now` | Stale/expired feed reuse or clock-skew spoofing |
| Bounded Entry Age | Reject entries with missing or `> 90 days` `addedAt` | Unbounded historical dead-domain accumulation |
| Syntax & IP Guard | Valid DNS labels `< 253` chars; rejects raw IP literals | Parser injection / malformed hostname bypasses |
| Popular Domain Allowlist Shield | Rejects any entry whose `registrableDomain` hits `top-domains.json` | Poisoned-feed DoS blocking major sites (Google/Microsoft/Banks) |
| Rejection-Fraction Circuit Breaker | Reject entire batch if `> 30%` of entries are invalid/stale | Corrupted or low-quality upstream feed snapshots |
| Cryptographic Integrity & Signature | Canonical SHA-256 digest (`feedDigest`) + ECDSA P-256 `verifySignature` over `auvyq-update:threat-feed:<ver>:<sha256>` (public key only) | MITM tampering / unauthorized feed publishers |
| **Atomic Swap & Rollback** | `applyThreatFeedUpdate()` returns `active` unchanged (`rolledBack: true`) on any failure | Never leaves the extension with an empty or corrupted threat database |

All 8 rejection/rollback scenarios plus an end-to-end WebCrypto ECDSA P-256 signed apply/tamper-rollback drill pass in [part10-4-real-world-validation.test.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tests/part10-4-real-world-validation.test.ts).
