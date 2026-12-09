# AUVYQ — Dedicated Signed Update Repository Setup Guide

This guide explains how to provision a **separate dedicated public update repository** using TUF-on-CI and GitHub Pages, and connect it to AUVYQ safely.

---

## 1. Create the Dedicated Update Repository
1. Create a new public GitHub repository (e.g., `auvyq-filter-updates`) from the `theupdateframework/tuf-on-ci` template.
2. Never host private signing keys inside the AUVYQ extension repository or the update repository.

## 2. Configure GitHub Pages & Protected Environments
1. In the update repository, go to **Settings > Pages** and set **Source** to **GitHub Actions**.
2. Go to **Settings > Environments > `github-pages`** and restrict deployments to the `publish` branch.
3. Create a protected environment `tuf-online-signing` with required reviewers for sensitive signing operations.

## 3. Initialize TUF & Key Hierarchy
1. Configure offline hardware-backed keys (e.g., YubiKey) for `root` and `targets`.
2. Configure Cloud KMS (Google Cloud KMS, AWS KMS, or Azure Key Vault) with GitHub OIDC (`id-token: write`) for online `timestamp` and `snapshot` signing.
3. Run `tuf-on-ci-delegate sign/init` locally, sign with root keys, and merge the initialization PR to `main`.

## 4. Build, Sign & Publish Filter Artifacts
1. Run `node extension/tools/build-update-artifacts.mjs --out=/path/to/staging` to produce validated `targets/default-filters.txt`, `targets/cosmetic-generic.json`, and `targets.unsigned.json`.
2. Sign `targets.json` offline, commit the target files and signed `targets.json` via PR in the update repository, and let CI sign `snapshot.json` and `timestamp.json` and deploy to GitHub Pages.

## 5. Connect to AUVYQ (Production Gate)
Only after verifying the live repository (`1.root.json`, `timestamp.json`, `snapshot.json`, `targets.json`):
1. Bundle the verified initial `root.json` public metadata in AUVYQ.
2. Set `DEFAULT_UPDATE_CONFIG.repositoryBaseUrl` to the exact HTTPS origin and `configState` to `'PRODUCTION_READY'`.
3. Add the exact HTTPS origin to `host_permissions` if required and update the Privacy Policy.
