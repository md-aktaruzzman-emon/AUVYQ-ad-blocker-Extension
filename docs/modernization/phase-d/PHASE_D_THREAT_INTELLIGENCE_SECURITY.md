# AUVYQ Phase D — Threat Intelligence Feed Security & Trust Model

**Date:** 2026-12-09  
**Security Boundary:** External Untrusted JSON Threat Data -> Validated Local Threat Store

---

## 1. Security Controls Enforced (`feed-validator.ts`)

1. **Approved Source Allowlist (`APPROVED_FEED_SOURCES`):**
   - `DEFAULT_FEED_POLICY.approvedSources` restricts feed `source` names strictly to explicit approved identifiers (`'auvyq-threat-intel'`, `'verified-feed'`, `'urlhaus-curated'`, `'phishing-database-mit'`, `'openphish-curated'`). Arbitrary third-party feed names are rejected regardless of HTTPS transport.
2. **Executable Payload & Injection Defense:**
   - Added `EXECUTABLE_PAYLOAD_RE` (`<script`, `javascript:`, `data:text/html`, `eval(`, `new Function(`) scanning `source`, `domain`, and `category` fields, failing validation immediately if executable markup appears.
   - All threat feeds are treated strictly as JSON data; no downloaded payload is ever evaluated or passed to DOM HTML parsers.
3. **Cryptographic & Anti-Rollback Checks:**
   - Enforces ECDSA P-256 signature (`verifySignature` using public JWK only — zero private signing keys in package) over canonical `sha256` payload digest, plus strict integer `version > current.version` anti-rollback, `issuedAt` clock-skew bounds (`<= now + 5m`), `expiresAt > now`, `90`-day entry freshness (`maxEntryAgeDays`), duplicate entry rejection, `<= 30%` corrupted entry ceiling (`maxRejectedFraction`), and `top-domains.json` popular-domain protection (`protected-popular-domain`).
4. **Confirmed Threat vs Heuristic Separation:**
   - Confirmed threat-intelligence matches (`checkMaliciousIntelligence`) set `threatType: 'confirmed'`, remaining cleanly distinct from uncorroborated heuristic or ML risk estimates (`threatType: 'heuristic'`).
