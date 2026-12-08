# AUVYQ Part 10.3 — Adversarial URL Test Report

Verified by Test 1 in [ai-robustness.test.ts](file:///c:/z%20code%20emon/Extrention%20for%20crome/extension/tests/ai-robustness.test.ts).

## 1. Tested Adversarial Matrix (20 Inputs / 18 Categories)
| Category | Example Probe | Verified Behavior |
|---|---|---|
| Safe UTF-8 IDN | `https://münchen.de/rathaus` | Finite `[0,1]` features; `xn--` prefix excluded from hyphen penalty; stays `Low Risk` |
| Punycode Spoof | `https://xn--pypal-9va.com/signin` | `punycodeOrLookalike = 1`; finite bounded score; flagged cleanly |
| Cyrillic Homoglyph | `https://аpple-id-support.com/login` | URL punycode + mixed-script check triggers safely without crash |
| Nested Subdomains | `https://a.b.c.d.e.f.example.org/docs` | Bounded `subdomainCount = 1`, finite scoring |
| Deceptive Subdomain | `https://paypal.com.verify-account.xyz/login` | `brandImpersonation = 1`; high risk signal |
| Userinfo `@` Prefix | `https://user:pass@evil-login-collector.net/auth` | `hasUserinfo = 1`; credentials scrubbed before UI/RPC output |
| Raw Public IPv4 + Port | `http://198.51.100.42:8443/webmail/login` | `isRawIp = 1`, `nonStandardPort = 1` |
| Percent-Encoded Path | `https://host.example/%70%61%79%70%61%6c/%6c%6f%67%69%6e` | `safeDecode()` decodes path cleanly so `/paypal/login` cannot evade |
| Trailing Dot Host | `https://example.com./pricing` | Normalized without exception |
| IPv6 Bracketed | `http://[2001:db8::1]/admin` | `isRawIp = 1`; bracket handling preserved in sanitizer |
| IPv6 Loopback | `http://[::1]:5173/oauth/callback` | Treated as loopback (`isRawIp = 0`, `nonStandardPort = 0`, `trusted = 1`) |
| IPv4-Mapped IPv6 | `http://[::ffff:127.0.0.1]:8080/health` | Fixed parser normalization (`::ffff:7f00:1`); `isRawIp = 0`, `nonStandardPort = 0` |
| Localhost / RFC1918 | `http://localhost:3000/login`, `http://192.168.1.1/router` | Handled without crash or OAuth lockouts |
| Empty Query String | `https://example.org/search?` | Normalized cleanly (`redactedParamCount = 0`) |
| 50,000-Char URL (ReDoS) | `https://example.org/articles/` + `50,000 * 'a'` | Entire 20-probe sweep finishes in **< 150 ms** total without backtracking stall |
| Malformed Input | `not a valid url ::: /// ???` | Returns bounded zeroed feature vector; zero exceptions |
| Dangerous Schemes | `javascript:alert(1)`, `data:text/html,...`, `chrome://settings` | Rejected by both `extractUrlFeatures` and `sanitizeUrlForInference` -> empty `safeUrl`, `'Unknown'` tier |
| Open-Redirect Query | `https://app.example.org/redirect?next=...` | `redirect`/`next` parameters preserved/redacted safely by sensitivity rules |

## 2. Monotonicity Against Padding Evasion
Training `v2.1.0-int8-lr` with projected monotonic constraints clamps `urlLength = 0`, `hostLength = 0`, `pathLength = 0`, and `subdomainCount = 0` instead of negative weights (`-29` / `-39` in prior unconstrained fits), eliminating artificial score suppression when an attacker pads malicious URLs with long benign-looking paths.
