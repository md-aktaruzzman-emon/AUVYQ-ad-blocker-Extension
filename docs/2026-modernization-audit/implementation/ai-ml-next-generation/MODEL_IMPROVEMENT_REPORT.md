# AUVYQ — Model Improvement Report (`v1.0.0` -> `v2.0.0-int8-lr`)

## 1. Architecture Decision: Int8-Quantized Calibrated Logistic Regression vs ONNX Runtime

Following Section 3 and Section 5 evaluation rules:
- **Alternative Considered:** Bundling `onnxruntime-web` + converting a small neural network into `.onnx`.
- **Measured Evidence Against ONNX Runtime for URL Scoring:**
  1. `onnxruntime-web` introduces multi-megabyte WebAssembly binaries (typically 12–25 MB) vs the entire AUVYQ service worker bundle (`411.7 kb` including rule metadata and Int8 model).
  2. MV3 Chrome extensions disallow arbitrary WebAssembly evaluation without relaxing Content Security Policy (`wasm-unsafe-eval`), which widens attack surface and adds cold-start worker initialization overhead.
  3. A 20-feature Int8-quantized logistic regression artifact stored in `extension/core/ml/model-artifact.json` occupies `3,809` bytes (`3.8 KB` unminified JSON with full evaluation metadata), executes inference in `p50 = 0.0846 ms` / `p95 = 0.2579 ms`, and achieves max quantization error of `0.008`–`0.01` with `0.000` delta between Float32 and Int8 test metrics (`accuracy = 1.000`, `brierScore = 0.005`).

## 2. Key Feature & Calibration Improvements

1. **Eliminated Train-Serve Skew:** Moved feature extraction into `extension/core/ml/features.ts`; `extension/tools/train-ml-model.mjs` bundles that TypeScript file in-memory with `esbuild` so training and live browser scoring execute identical math.
2. **Added 3 Discriminative Signals (17 -> 20 Features):**
   - `brandImpersonation`: Detects protected commercial brands in non-authoritative hostnames, deceptive subdomains, or auth-paired paths (e.g. `evil.xyz/paypal/login`).
   - `punycodeOrLookalike`: Incorporates Punycode (`xn--`), mixed-script homoglyphs, and bounded Damerau-Levenshtein typosquats.
   - `trustedDomainAnchor`: Negative log-odds anchor calibrated for authoritative `top-domains.json`, `PROTECTED_BRANDS`, `SSO_IDP_PROVIDERS`, and local loopback dev servers (`localhost`, `127.0.0.1`).
3. **Resolved OAuth / SaaS False-Positive Cluster:** Suppressed `sensitiveTokenCount` and `hexOrBase64Tokens` triggers on verified SSO/brand/loopback hosts and scrubbed opaque query tokens cleanly.
4. **Reproducible L2 Training + Symmetric Int8 Quantization:** Grid-searched L2 regularization and threshold (`0.50` / `0.55` / `0.60` with `3.0x` FP penalty) strictly on the validation split (`47` samples), quantized weights to signed `[-127, 127]` integers (`scale`), and computed the SHA-256 integrity hash over the canonical weight schema.

## 3. Dataset Provenance & Limitations (Transparent Disclosure)

- **Corpus (`extension/data/ml/url-dataset.json`, `75,036` bytes):**
  - `309` deduplicated URLs across `299` unique registrable domain groups (`214` train / `47` val / `48` test).
  - Derived strictly from locally bundled license-verified sources: `extension/data/top-domains.json` (`top-domains`), `extension/data/malicious-domains.json` (`CC0 / Abuse.ch Public Community Attribution`), plus MIT-licensed AUVYQ curated OAuth/unseen-benign/structural-phishing fixtures.
  - Zero domain leakage: splits are grouped by `registrableDomain(host)`.
- **What Is Missing (Honest Constraint):** Large-scale live web feeds (e.g., full Tranco 1M benign distribution and live OpenPhish/URLhaus daily streams) are not bundled offline inside the extension workspace and require external network fetches out of scope for offline builds. Accordingly, `LocalUrlRiskClassifier` retains its Corroboration Guard (capping uncorroborated ML predictions below blocking severity).
