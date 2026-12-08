# AUVYQ — AI Security, Model Integrity & Lifecycle Report

## 1. Model Supply-Chain & Integrity Controls

1. **SHA-256 Digest Verification:** `extension/core/ml/model-artifact.json` stores `sha256: b9751503286b13b98f305a3e083c36825e8cceb8d17d24f7243bb0479dcc66a3` computed over the exact canonical object `{ version, featureNames, intercept, scale, quantizedWeights, decisionThreshold }`.
2. **Fail-Closed Schema & Tamper Resistance (`url-classifier.ts`):**
   - `validateAndDequantize()` checks `featureNames.length === 20`, exact feature-order parity against `FEATURE_NAMES`, `scale > 0`, and signed Int8 bounds `[-127, 127]`.
   - `verifyModelIntegrity()` computes the live digest with WebCrypto `crypto.subtle.digest('SHA-256', ...)`. If mismatched or tampered, `integrityStatus` is marked `'corrupted'`, scoring returns `'Unknown'`, and `classify()` automatically bypasses ML weights in favor of deterministic Tier-1 heuristics (`assessThreat()`).
3. **Attribution & License Hygiene:**
   - Model artifact (`MIT`), curated OAuth/structural fixtures (`MIT`), and threat intelligence (`malicious-domains.json`, `CC0 / Abuse.ch Public Community Attribution`) carry full license attribution.
   - Zero private keys (`"d"`, ECDSA signing secrets) exist anywhere in extension source or bundles (verified by `extension/esbuild.mjs` build check).

## 2. Runtime Security Boundaries

- **Privileged RPC Isolation (`platform-chrome/rpc/rpc.ts`):** All AI RPCs (`GET_AI_STATUS`, `ANALYZE_URL_INTELLIGENCE`, `GET_AI_EXPLANATION`, `GET_AI_PRIVACY_ADVICE`, `GET_AI_INTELLIGENCE_OVERVIEW`) reside exclusively in `PRIVILEGED_MESSAGE_TYPES`; untrusted web content scripts cannot invoke AI inspection or read cross-origin privacy diagnostics.
- **No Remote Code Execution / CSP Clean:** Zero `eval()`, zero `new Function()`, zero remote weight fetching, and zero WASM `unsafe-eval` manifest permissions (`mv3-hygiene.test.ts` verified passing).
- **Zero-HTML DOM Injection:** Every new Dashboard and Site Report AI panel uses safe `document.createElement` / `textContent` / `replaceChildren` bindings, verified under global `eslint.config.js` `innerHTML`/`outerHTML` bans.
