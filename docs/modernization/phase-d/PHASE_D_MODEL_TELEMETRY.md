# AUVYQ Phase D — Accurate AI Model Telemetry Report

**Date:** 2026-12-09  
**Modified Files:**
- `extension/core/ml/url-classifier.ts`
- `extension/core/ml/classify.ts`
- `extension/platform-chrome/rpc/handlers-security.ts`
- `extension/ui/dashboard/panels/ai-intelligence.js`

---

## 1. Eliminated Hardcoded Memory Literal

Prior to Phase D, `GET_AI_STATUS` in `platform-chrome/rpc/handlers-security.ts` returned the literal constant `memoryHeapEstimatedKb: 42`.

Phase D replaces that fabricated constant completely with verified artifact and runtime telemetry:

1. **Verified Serialized Artifact Size (`artifactBytes`):**
   - `LocalUrlRiskClassifier` computes `EMBEDDED_ARTIFACT_BYTES = JSON.stringify(modelArtifact).length` (`4,812` bytes for `v2.1.0-int8-lr` on compact JSON or exact serialized length of active valid artifact, and `0` when artifact validation fails or `activeRiskModel` is disabled).
   - Exposed cleanly via `ModelHealthStatus.artifactBytes` and `GET_AI_STATUS`.
2. **Honest Memory Telemetry (`memoryTelemetry`):**
   - Probes `performance?.memory?.usedJSHeapSize` at runtime when present (`available: true`, `method: 'performance.memory.usedJSHeapSize'`).
   - When running in MV3 Service Worker / Node contexts where `performance.memory` is non-standard or unavailable, returns **`jsHeapUsedBytes: null`**, `available: false`, and `method: 'unavailable-in-runtime'` cleanly without inventing numbers.
3. **Integrity & Active Status Accuracy:**
   - `GET_AI_STATUS` invokes `await model.verifyModelIntegrity()` if needed and reports `localMlActive: false` cleanly if the artifact is `'corrupted'` or AI is disabled in settings.
4. **Dashboard Telemetry Rendering (`ai-intelligence.js`):**
   - `#ai-model-telemetry` renders real artifact size pills (`<N> KB artifact`) alongside model version, SHA-256 verification status, feature count (`20 (Int8)`), and Built-in AI availability; `#ai-settings-integrity` displays actual heap availability transparently.
