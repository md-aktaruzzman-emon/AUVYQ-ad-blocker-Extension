# AUVYQ Part 10.3 — Tracker Classification Validation & Benign CDN Guard

Verified against [tracker-analyzer.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/core/ml/tracker-analyzer.ts) and Test 6 in [ai-robustness.test.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tests/ai-robustness.test.ts).

## 1. Evidence Provenance Separation (`TrackerClassificationDetail`)
AUVYQ enforces strict UI and diagnostic provenance tags across three tiers:
1. **`confirmed_rule`:** Matches deterministic built-in rules/tracker taxonomy (`hotjar.com` -> `session_replay`, `doubleclick` -> `advertising`, etc.). Confidence: `0.95`.
2. **`heuristic_cname`:** First-party endpoint heuristics detecting disguised telemetry subdomains (`events.shop.example`, `metrics.shop.example`) paired with collection paths (`/v1/collect`, `/beacon`) or tracking query IDs (`?visitor_id=...`) / high-entropy tokens (`score >= 50`). Confidence capped at `0.50–0.92`.
3. **`ml_statistical`:** Fallback unknown/statistical assessment (`confidence <= 0.2`) carrying explicit advisory metadata (never enforced as an autonomous DNR network block).

## 2. Benign Functional Third-Party CDN & Payment Guard
To prevent false-positive tracker labels on essential site assets, checkout scripts, and anti-bot controls, `classifyTrackerDomain` explicitly bypasses heuristic tracking triggers via `BENIGN_THIRD_PARTY_CDNS` for:
- Web fonts & CDNs: `fonts.googleapis.com`, `fonts.gstatic.com`, `cdn.jsdelivr.net`, `cdnjs.cloudflare.com`, `ajax.googleapis.com`
- Payment processors: `js.stripe.com`, `checkout.stripe.com`
- Anti-bot widgets: `hcaptcha.com`, `recaptcha.net`

All tested CDN/payment/CAPTCHA URLs return `category: 'unknown'`, `evidenceType: 'ml_statistical'`, and `confidence <= 0.2`.

## 3. Architecture Role Note (Rule Engine vs Heuristics)
Built-in compiled DNR tracker lists ([filter-compiler.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tools/filter-compiler.ts): `815` total DNR rules across EasyList, EasyPrivacy, Peter Lowe, Annoyances, Main, Ads-Trackers) perform primary zero-latency network enforcement (`757` list rules). `tracker-analyzer.ts` augments transparency and first-party CNAME suspicion visibility cleanly without risking breakage on legitimate third-party dependencies.
