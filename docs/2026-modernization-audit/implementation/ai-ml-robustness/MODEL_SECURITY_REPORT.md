# AUVYQ Part 10.3 — Model Artifact Security & Integrity Validation Report

## 1. Cryptographic Integrity (`extension/core/ml/url-classifier.ts`)
- **Signed Manifest Digest (`model-artifact.json` v2.1.0-int8-lr):**
  `sha256: d780fa3c30cef19594aa10d14e9c240257a06b915f73af2717ac5931a7cd3b40` computed over exact `{ version, featureNames, intercept, scale, quantizedWeights, decisionThreshold }`.
- **WebCrypto Runtime Verification:** `LocalUrlRiskClassifier.verifyModelIntegrity()` hashes the loaded parameters via `crypto.subtle.digest('SHA-256', ...)` and sets `'verified'` vs `'corrupted'` vs `'unverified-crypto-unavailable'` (non-secure/mock test environments lacking SubtleCrypto).

## 2. Synchronous Schema & Bounds Validation (`validateModelArtifact`)
Added synchronous runtime validation executed during `new LocalUrlRiskClassifier(customArtifact)` construction before any weight multiplication occurs:
- Enforces plain object structure (rejects `null`, primitives, arrays).
- Enforces 64-char hex `sha256` format.
- Enforces finite bounded scalar `intercept` (`<= 50`) and open-unit `decisionThreshold` (`0 < t < 1`).
- Enforces `quantization.dtype === 'int8'`, finite bounded positive `scale` (`0 < s <= 10`), and length-20 array matching exact canonical `FEATURE_NAMES` order.
- Enforces exact Int8 signed integers on every weight (`Number.isInteger(w) && w >= -127 && w <= 127` — rejecting `NaN`, `Infinity`, decimals `1.5`, out-of-range `999`).

## 3. Fail-Closed Guarantees
Verified by Test 4 in [ai-robustness.test.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tests/ai-robustness.test.ts):
- Any tampered hash or malformed/out-of-range artifact transitions the instance to `integrityStatus = 'corrupted'` without crashing the MV3 service worker.
- `resolveWebsiteRiskTier(..., integrityStatus = 'corrupted')` returns `'Unknown'`.
- `classify()` automatically bypasses compromised ML weights and fails safely to deterministic Tier-1 heuristics (`tier1.ts`).
