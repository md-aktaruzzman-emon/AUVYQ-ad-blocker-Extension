# AUVYQ TUF Update Repository Template

This directory contains a **non-active deployment scaffold** for hosting AUVYQ's TUF 1.0.37 signed filter updates in a **separate dedicated GitHub repository** (using TUF-on-CI + GitHub Pages + Cloud KMS).

> **Security Notice:** This template contains **zero private keys** and **no live production endpoint**. Do not place private signing keys in this repository or in the AUVYQ browser extension.

## Files
- `tuf-publish.yml`: Reference GitHub Actions workflow for scheduled/manual upstream filter fetching, validation, artifact building, KMS signing (`timestamp`/`snapshot`), and GitHub Pages publication (`publish` branch).

See `../UPDATE_REPOSITORY_SETUP.md` for complete step-by-step setup instructions.
