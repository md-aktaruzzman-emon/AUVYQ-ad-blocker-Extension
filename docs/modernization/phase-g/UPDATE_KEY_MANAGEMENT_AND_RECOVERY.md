# AUVYQ — Update Key Management & Compromise Recovery

## 1. Key Role Separation

| Role | Storage / Signing | Rotation Cadence |
|---|---|---|
| **Root** | Offline hardware-backed (YubiKey), threshold >= 2 recommended | Annual or on key compromise |
| **Targets** | Offline or strongly gated signing | Quarterly / per release |
| **Snapshot** | Online Cloud KMS via GitHub OIDC | Automated per publish |
| **Timestamp** | Online Cloud KMS via GitHub OIDC | Short-lived (12–24h) |

## 2. Compromise Recovery Scenarios
1. **Timestamp Key Compromised:** Rotate `timestamp` key via sequential `root` rotation (`v -> v+1`). Clients fetch `v+1.root.json` signed by old & new root thresholds and immediately reject the compromised key.
2. **Snapshot Key Compromised:** Rotate `snapshot` key via sequential `root` rotation; bump `snapshot` and `timestamp` versions.
3. **Targets Key Compromised:** Rotate `targets` key via sequential `root` rotation; re-verify all `targets` artifacts and publish a clean `targets.json` at `version + 1`.
4. **Root Key Compromised:** If threshold is M-of-N and < M keys are compromised, use remaining M quorum keys to sign `v+1.root.json` revoking the compromised key. If >= M root keys are compromised, ship an emergency extension update with a new pinned `root.json`.
5. **Online CI Workflow Compromised:** Revoke online `timestamp`/`snapshot` KMS permissions, audit published metadata, rotate affected keys via offline `root`, and re-publish clean signed metadata.
