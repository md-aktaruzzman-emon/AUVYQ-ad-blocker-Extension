/*
 * AUVYQ Reproducible ML Training, Int8 Quantization & Evaluation Pipeline (v2.1.0-int8-lr).
 *
 * Uses the exact TypeScript feature extractor (core/ml/features.ts) compiled via esbuild
 * to guarantee zero train/serving skew.
 *
 * Outputs:
 *   - extension/data/ml/url-dataset.json      (deduplicated, domain-grouped train/val/test splits across 8 categories)
 *   - extension/core/ml/model-artifact.json   (Int8-quantized LR model + SHA-256 integrity hash + comprehensive metrics)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const MODEL_VERSION = '2.1.0-int8-lr';
const SEED = 20261209;

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function deterministicShuffle(items, seed) {
  const arr = [...items];
  const rand = createRng(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

async function loadFeatureRuntime() {
  const outFile = path.join(rootDir, '.tmp-ml-train-bundle.mjs');
  await esbuild.build({
    entryPoints: [path.join(rootDir, 'core', 'ml', 'features.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: outFile,
    logLevel: 'silent'
  });
  const normFile = path.join(rootDir, '.tmp-ml-norm-bundle.mjs');
  await esbuild.build({
    entryPoints: [path.join(rootDir, 'core', 'domain', 'normalize.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: normFile,
    logLevel: 'silent'
  });
  try {
    const { extractUrlFeatures, FEATURE_NAMES } = await import(`file://${outFile.replace(/\\/g, '/')}`);
    const { registrableDomain, normalizeHostname } = await import(`file://${normFile.replace(/\\/g, '/')}`);
    return { extractUrlFeatures, FEATURE_NAMES, registrableDomain, normalizeHostname };
  } finally {
    fs.rmSync(outFile, { force: true });
    fs.rmSync(normFile, { force: true });
  }
}

const OAUTH_DOMAINS = new Set([
  'accounts.google.com', 'login.microsoftonline.com', 'github.com', 'gitlab.com',
  'bitbucket.org', 'auth0.com', 'okta.com', 'onelogin.com', 'duo.com',
  'aws.amazon.com', 'cloud.google.com', 'azure.microsoft.com', 'digitalocean.com',
  'linode.com', 'cloudflare.com', 'vercel.com', 'netlify.com', 'heroku.com'
]);

const ECOMMERCE_DOMAINS = new Set([
  'amazon.com', 'ebay.com', 'walmart.com', 'target.com', 'bestbuy.com', 'etsy.com',
  'shopify.com', 'paypal.com', 'stripe.com', 'squareup.com', 'wise.com',
  'revolut.com', 'coinbase.com', 'kraken.com', 'patreon.com', 'kickstarter.com',
  'gofundme.com', 'zillow.com', 'realtor.com', 'redfin.com'
]);

function buildCuratedDataset(registrableDomain, normalizeHostname) {
  const topDomains = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'top-domains.json'), 'utf8'));
  const maliciousData = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'malicious-domains.json'), 'utf8'));
  const rawRecords = [];

  // 1. Normal Benign (Authoritative top-domains + government/educational/reference hosts)
  const benignPaths = [
    '/', '/', '/', '/', '/about', '/help', '/faq', '/pricing'
  ];
  topDomains.forEach((dom, idx) => {
    let category = 'normal_benign';
    let url = `https://${dom}${benignPaths[idx % benignPaths.length]}`;
    if (OAUTH_DOMAINS.has(dom)) {
      category = 'oauth_saas';
      url = `https://${dom}/oauth/authorize?client_id=auvyq_app&state=a1b2c3d4e5f6g7h8i9j0k1l2&redirect_uri=https%3A%2F%2Fapp.example.org%2Fcb`;
    } else if (ECOMMERCE_DOMAINS.has(dom)) {
      category = 'ecommerce';
      url = `https://${dom}/checkout/order-summary?cart=49281&currency=USD`;
    }
    rawRecords.push({
      url,
      label: 0,
      category,
      slice: category === 'oauth_saas' ? 'oauth_challenge_benign' : 'top_domain_benign',
      source: 'top-domains.json'
    });
  });

  // 2. Additional OAuth / SSO / Enterprise Developer SaaS Benign Cases (must NOT false-positive)
  const oauthSaasTrusted = [
    'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fmail.google.com&state=a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6',
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=98ab76cd54ef&nonce=YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo',
    'https://id.apple.com/auth/authorize?client_id=123456&response_type=code',
    'https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/digest',
    'https://stackoverflow.com/users/login?ssrc=head&returnurl=https%3a%2f%2fstackoverflow.com%2f',
    'https://login.salesforce.com/?ec=302&startURL=%2Fhome%2Fhome.jsp',
    'https://console.cloud.oracle.com/?region=us-ashburn-1',
    'https://login.live.com/oauth20_authorize.srf?client_id=00000000402B5328',
    'http://localhost:3000/login?next=/dashboard',
    'http://127.0.0.1:8080/oauth/callback',
    'http://[::1]:5173/auth/callback'
  ];
  for (const url of oauthSaasTrusted) {
    rawRecords.push({ url, label: 0, category: 'oauth_saas', slice: 'oauth_challenge_benign', source: 'curated-oauth-challenge' });
  }

  const oauthSaasIndie = [
    'https://sso.jumpcloud.com/saml2/enterprise-portal',
    'https://app.linear.app/team/settings/security',
    'https://console.anthropic.com/settings/keys',
    'https://dash.render.com/login',
    'https://auth.atlassian.com/login?prompt=login&state=eyJhbGciOiJIUzI1NiJ9',
    'https://signin.intuit.com/app/signon/v2/signin',
    'https://sso.workday.com/tenant/authn',
    'https://accounts.zoho.com/signin?servicename=ZohoMail',
    'https://app.asana.com/-/login',
    'https://id.notion.so/login?from=desktop',
    'https://app.figma.com/login',
    'https://portal.datadoghq.com/account/login',
    'https://auth.sentry.io/auth/login/',
    { url: 'https://enterprise-app.io/auth', domFeatures: { hostname: 'enterprise-app.io', url: 'https://enterprise-app.io/auth', pageOrigin: 'https://enterprise-app.io', loginForms: [{ actionOrigin: 'https://sso.okta.com', hasPasswordField: true }] } },
    { url: 'https://team-workspace.dev/signin', domFeatures: { hostname: 'team-workspace.dev', url: 'https://team-workspace.dev/signin', pageOrigin: 'https://team-workspace.dev', loginForms: [{ actionOrigin: 'https://accounts.google.com', hasPasswordField: true }] } }
  ];
  for (const entry of oauthSaasIndie) {
    if (typeof entry === 'string') {
      rawRecords.push({ url: entry, label: 0, category: 'oauth_saas', slice: 'unseen_saas_benign', source: 'curated-unseen-saas' });
    } else {
      rawRecords.push({ url: entry.url, domFeatures: entry.domFeatures, label: 0, category: 'oauth_saas', slice: 'unseen_saas_benign', source: 'curated-unseen-saas' });
    }
  }

  // 3. E-commerce & Payment Flows (legitimate checkout/account URLs outside malicious lures)
  const ecommerceExtra = [
    'https://checkout.stripe.com/c/pay/cs_test_a1b2c3d4e5f6g7h8',
    'https://billing.nordic-craft-roasters.com/invoices/2026-1042',
    'https://shop.independent-ceramic-studio.org/cart/checkout',
    'https://orders.mountain-gear-supply.net/account/tracking',
    'https://pay.local-community-theater.org/tickets/confirm',
    'https://store.classic-boardgames-press.com/checkout/payment',
    'https://subscriptions.academic-journal-press.edu/renew',
    'https://member.coop-grocery-market.org/billing/update',
    'https://tickets.city-botanical-garden.org/orders/receipt',
    'https://booking.alpine-rail-excursions.ch/checkout/review',
    { url: 'https://shop-portal.org/signin', domFeatures: { hostname: 'shop-portal.org', url: 'https://shop-portal.org/signin', pageOrigin: 'https://shop-portal.org', loginForms: [{ actionOrigin: 'https://shop-portal.org', hasPasswordField: true }] } }
  ];
  for (const entry of ecommerceExtra) {
    if (typeof entry === 'string') {
      rawRecords.push({ url: entry, label: 0, category: 'ecommerce', slice: 'ecommerce_benign', source: 'curated-ecommerce-benign' });
    } else {
      rawRecords.push({ url: entry.url, domFeatures: entry.domFeatures, label: 0, category: 'ecommerce', slice: 'ecommerce_benign', source: 'curated-ecommerce-benign' });
    }
  }

  // 4. Non-Top-List Benign Real-World Hosts (trustedDomainAnchor === 0! Proves true generalization)
  const nonTopBenign = [
    'https://pineapple.com/recipes/tropical-tart',
    'https://grapple.org/products/analytics',
    'https://chased.com/about-us',
    'https://getting-started-guide.readthedocs.io/en/latest/installation.html',
    'https://web-platform-tests.org/writing-tests/index.html',
    'https://city-public-library.org/catalog/search',
    'https://midwest-clinic-portal.org/appointments',
    'https://alpine-hiking-club.net/trails/summer-schedule',
    'https://opensource-hardware-guild.org/projects/pcb-layout',
    'https://nordic-design-journal.eu/articles/typography-grid',
    'https://pacific-marine-institute.edu/research/currents',
    'https://greenvalley-coop.com/produce/weekly-box',
    'https://rust-lang.org/learn/get-started',
    'https://sqlite.org/lang_select.html',
    'https://vuejs.org/guide/introduction.html',
    'https://tailwindcss.com/docs/responsive-design',
    'https://postgresql.org/docs/current/index.html',
    'https://archive.org/details/texts',
    'https://wikimediafoundation.org/about/annualreport/',
    'https://kernel.org/doc/html/latest/',
    'https://blender.org/download/releases/',
    'https://gimp.org/tutorials/',
    'https://libreoffice.org/discover/writer/',
    'https://inkscape.org/learn/faq/',
    'https://freecodecamp.org/learn/javascript-algorithms-and-data-structures/',
    'https://mit.edu/research/computing/',
    'https://stanford.edu/academics/engineering',
    'https://eth.ch/en/studies.html',
    'https://arxiv.org/list/cs.CR/recent',
    'https://w3.org/TR/WCAG22/',
    'https://ietf.org/standards/rfcs/',
    'https://unicode.org/reports/tr39/',
    'https://letsencrypt.org/getting-started/',
    'https://creativecommons.org/licenses/by/4.0/',
    'https://openstreetmaps.org/directions',
    'https://small-dev-tools.dev/json-formatter',
    'https://minimal-notes-app.app/guide',
    'https://carbon-footprint-calc.org/methodology',
    'https://civic-budget-tracker.org/reports/2026',
    'https://local-bakery-collective.com/menu/sourdough',
    'https://artisan-woodwork-studio.co/gallery',
    'https://botanical-seed-exchange.org/catalog',
    'https://mountain-weather-station.net/forecast',
    'https://heritage-railroad-museum.org/visit',
    'https://public-radio-archive.org/broadcasts',
    'https://independent-bookshop-guild.com/events',
    'https://coastal-conservation-trust.org/volunteer',
    'https://metro-transit-updates.info/schedules',
    'https://community-solar-network.org/faq',
    'https://freshwater-ecology-lab.org/datasets',
    'https://neighborhood-tool-library.org/borrow',
    'https://classic-typography-notes.com/specimen',
    'https://academic-peer-review-notes.org/guidelines',
    'https://math-puzzle-archive.net/weekly',
    'https://vintage-synth-preservation.org/schematics',
    'https://audio-dsp-handbook.io/filters/iir',
    'https://low-power-embedded.dev/stm32/timers',
    'https://urban-tree-inventory.org/species',
    'https://cooperative-housing-guide.org/bylaws',
    'https://baltic-marine-museum.eu/exhibitions',
    'https://southern-hemisphere-astronomy.org/ephemeris',
    'https://open-source-fonts.org/specimen/inter',
    'https://clean-energy-coop.net/members',
    // Benign IDNs (pure Latin/accented legitimate sites - teaches model punycode alone != phishing)
    'https://münchen.de/rathaus/buergerservice',
    'https://café-des-arts.fr/programme',
    'https://zürich-tourismus.ch/veranstaltungen',
    'https://köln-stadtportal.de/service',
    'https://malmö-kultur.se/program',
    'https://göteborg-hamn.se/info',
    'https://nürnberg-museum.de/ausstellungen',
    'https://düsseldorf-oper.de/spielplan',
    'https://tübingen-uni.de/forschung',
    'https://würzburg-wein.de/festival',
    'https://strasbourg-culture.fr/agenda',
    'https://lyon-patrimoine.fr/visites',
    'https://montréal-bibliothèque.ca/catalogue',
    'https://são-paulo-museu.br/acervo',
    'https://reykjavík-bókasafn.is/dagskra',
    'https://maple.org/recipes/syrup-guide',
    'https://vines.org/botany/species-notes',
    'https://shared-notes.net/docs/overview',
    // Benign domains on alternative gTLDs / multi-hyphen slugs
    'https://alphabet.xyz/company/overview',
    'https://block-foundation.xyz/docs/protocol',
    'https://metro-weather-radar.info/forecast',
    'https://community-book-notes.top/reviews',
    'https://developer-sandbox-notes.click/examples',
    'https://small-farm-harvest.shop/newsletter',
    'https://neighborhood-chess-club.org/tournaments/autumn-open',
    'https://maritime-history-notes.co.uk/archives/ships',
    'https://prairie-restoration-society.org/seed-list',
    'https://regional-bicycle-coalition.org/bike-lanes-map',
    'https://classical-chamber-ensemble.org/concerts/2026',
    'https://diy-acoustics-lab.dev/room-modes-calculator',
    'https://open-civic-data.org/datasets/transit-gtfs',
    'https://nordic-knitting-archive.se/patterns/wool',
    'https://ceramic-glaze-chemistry.org/notes/cone6',
    'https://alpine-meteorology.at/stations/tyrol',
    'https://sustainable-forestry-coop.ca/stewardship',
    'https://historic-canal-trust.org/lock-schedules',
    'https://foss-packaging-team.org/maintainer-handbook',
    'https://quantum-optics-seminar.edu/reading-list',
    // Real-world non-top legitimate portals with normal /login or /account routes
    'https://municipal-water-utility.org/account/login',
    'https://regional-credit-union.org/members/signin',
    'https://state-university-press.edu/account/orders',
    'https://civic-arts-alliance.net/portal/login',
    'https://mountain-coop-grocery.org/account/billing',
    'https://coastal-ferry-service.com/tickets/login',
    'https://indie-podcast-network.xyz/creators/login',
    'https://open-source-cloud-lab.top/docs/api',
    'https://neighborhood-tools-swap.info/members/signin',
    'https://nordic-photo-journal.click/archives/login'
  ];
  for (const url of nonTopBenign) {
    rawRecords.push({ url, label: 0, category: 'non_top_benign', slice: 'unseen_benign', source: 'curated-unseen-benign' });
  }

  // 5. Suspicious / Borderline Ambiguous Patterns (mix of benign hard negatives & truly deceptive threats)
  const suspiciousPatterns = [
    // Borderline benign (shorteners, CDN previews, deep parameter links, benign developer ports) -> label 0
    { url: 'https://cdn.jsdelivr.net/npm/lit@3.1.0/index.js', label: 0 },
    { url: 'https://fonts.gstatic.com/s/inter/v18/UcCO3FwrK3iLTeHuS_nVMrMxCp50SjIw2boKoduKmMEVuLyfAZ9hiA.woff2', label: 0 },
    { url: 'https://staging-docs-preview.pages.dev/v2/guides/auth-flow?tab=pkce', label: 0 },
    { url: 'https://webhook-tester.dev/inspect/9a8b7c6d-1234-4abc-8def-0123456789ab', label: 0 },
    { url: 'http://intranet.internal.corp.local:8443/docs/onboarding', label: 0 },
    { url: 'https://hcaptcha.com/1/api.js?render=explicit', label: 0 },
    { url: 'https://archive-mirror-eu.example.org/releases/v4.2.1/checksums.sha256', label: 0 },
    { url: 'https://long-slug-guide-2026-engineering.medium-blog.org/how-to-configure-oauth-safely-without-leaking-tokens', label: 0 },
    // Deceptive multi-signal / borderline threats -> label 1
    { url: 'http://198.51.100.42/login.php?user=admin', label: 1 },
    { url: 'http://203.0.113.19:8443/webmail/auth/signin', label: 1 },
    { url: 'http://192.0.2.88:8080/banking/verify', label: 1 },
    { url: 'http://198.51.100.77/secure/password_reset', label: 1 },
    { url: 'http://198.51.100.105/oauth/token/confirm', label: 1 },
    { url: 'https://paypal.com@evil-login-collector.net/auth', label: 1 },
    { url: 'https://accounts.google.com@phish-portal-hub.xyz/signin', label: 1 },
    { url: 'https://login.microsoftonline.com@credential-drop.top/verify', label: 1 },
    { url: 'https://shady-vps-node.xyz/paypal/login/verify', label: 1 },
    { url: 'https://random-hosting-panel.top/microsoft/oauth/signin', label: 1 },
    { url: 'https://cloud-storage-mirror.click/chase/banking/auth', label: 1 },
    { url: 'https://fast-redirect-gateway.info/apple/icloud/recover', label: 1 },
    { url: 'https://untrusted-gateway-eu.net/amazon/billing/confirm', label: 1 },
    { url: 'https://quick-portal-access.xyz/binance/wallet/unlock', label: 1 },
    // Percent-encoded evasion paths
    { url: 'https://sketchy-relay-host.xyz/%70%61%79%70%61%6c/%6c%6f%67%69%6e/%76%65%72%69%66%79', label: 1 },
    { url: 'https://obscure-edge-node.top/%6d%69%63%72%6f%73%6f%66%74/%61%75%74%68', label: 1 }
  ];
  for (const item of suspiciousPatterns) {
    rawRecords.push({
      url: item.url,
      label: item.label,
      category: 'suspicious_patterns',
      slice: 'suspicious_patterns',
      source: 'curated-suspicious-patterns'
    });
  }

  // 6. Phishing Fixtures (malicious-domains.json + curated structural phishing lures)
  const threatPaths = [
    '/login',
    '/auth/verify/session-check',
    '/account/security-update/confirm-identity',
    '/wallet/recovery/validate-phrase?ref=a8b9c0d1e2f3456789abcdef01234567',
    '/session/recover/billing-verification'
  ];
  (maliciousData.domains || []).forEach((dom, idx) => {
    rawRecords.push({
      url: `https://${dom}${threatPaths[idx % threatPaths.length]}`,
      label: 1,
      category: 'phishing_fixtures',
      slice: 'threat_intel_phish',
      source: 'malicious-domains.json'
    });
  });

  const phishingExtra = [
    'https://paypal-security-update-verification.xyz/login',
    'https://chase-online-banking-account.top/auth/verify',
    'https://apple-id-suspended-recovery.click/confirm-password',
    'https://binance-wallet-recovery-auth.top/seed',
    'https://verify-netflix-billing-update.xyz/pay',
    'https://microsoft-security-alert-3921.top/login',
    'https://steam-community-login-trade.xyz/auth',
    'https://coinbase-account-unlock-verify.xyz/confirm',
    'https://ups-package-tracking-fee.top/delivery',
    'https://fedex-redelivery-scheduled.click/invoice',
    'https://dhl-shipping-notice-update.xyz/confirm',
    'https://wellsfargo-verify-card-online.work/signin',
    'https://bankofamerica-unlock-session.loan/login',
    'https://citi-fraud-prevention-portal.review/verify',
    'https://amazon-prime-billing-suspend.gq/update',
    'https://metamask-restore-phrase-node.tk/wallet',
    'https://ledger-live-firmware-patch.ml/restore',
    'https://trezor-bridge-device-sync.cf/connect',
    'https://discord-nitro-gift-claim-now.party/auth',
    'https://instagram-badge-appeal-form.bid/login',
    'https://paypal.com.account-check-center.xyz/signin',
    'https://apple.com.icloud-find-unlock.top/login',
    'https://google.com.security-session-verify.net/auth',
    'https://microsoft.com.office365-reauth.info/login',
    'https://chase.com.online-card-verify.com/signin',
    'https://github.com.token-audit-portal.xyz/login',
    'https://amazon.com.refund-claim-status.top/order',
    'https://coinbase.com.asset-withdrawal-check.click/auth',
    'https://stripe.com.merchant-payout-review.xyz/billing/login',
    'https://okta.com.sso-reauthentication-desk.top/signin',
    'https://dga-x8z91k0a1b7q99.biz/harvest',
    'https://x9k2m8q4v1p7z3n.net/gate',
    'https://b7m3k9p2q6x4v1z.co/sync',
    'https://q4z8x1m6p9v2n7k.org/payload',
    'https://suspicious-dga-77a8b9c0d1e2.top/collect',
    'https://k9x3m7q2p8v4z1w.xyz/auth?t=a8b9c0d1e2f3456789abcdef01234567',
    'https://q7w2z9m4x8n3b6v.top/panel/login?d=YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo',
    'https://r4t8y2p6k9m3q7z.click/verify/session',
    'https://z9x2c7v4b8n1m5k.loan/confirm',
    'https://v8b3n7m2k9j4h6g.work/signin',
    'https://m3n8b2v7c6x9z1q.info/update?key=0123456789abcdef0123456789abcdef',
    'https://p4k9x2m7q8v3n6w.top/login/verify',
    'https://n6v2b8c4x9z1m7q.xyz/account/recover',
    'https://c8v2n7m4q9k1x6z.com/beacon',
    'https://k3z8m1p6w9v2n4x.net/stage2',
    'https://f9t4q2n8v6m1x3z.org/checkin',
    'https://w7k2n9m4q6z1x8p.biz/sync',
    'https://h4q9m2v7n1x8k3z.co/dropper',
    { url: 'https://portal-update-helper.info/session', domFeatures: { hostname: 'portal-update-helper.info', url: 'https://portal-update-helper.info/session', pageOrigin: 'https://portal-update-helper.info', loginForms: [{ actionOrigin: 'https://evil-drop.ru/post', hasPasswordField: true }] } },
    { url: 'https://billing-support-desk.net/confirm', domFeatures: { hostname: 'billing-support-desk.net', url: 'https://billing-support-desk.net/confirm', pageOrigin: 'https://billing-support-desk.net', loginForms: [{ actionOrigin: 'https://stealer-endpoint.xyz/collect', hasPasswordField: true }] } },
    { url: 'https://account-review-desk.org/verify', domFeatures: { hostname: 'account-review-desk.org', url: 'https://account-review-desk.org/verify', pageOrigin: 'https://account-review-desk.org', loginForms: [{ actionOrigin: 'https://harvest-receiver.top/auth', hasPasswordField: true }] } },
    { url: 'https://mail-web-access-fix.com/login', domFeatures: { hostname: 'mail-web-access-fix.com', url: 'https://mail-web-access-fix.com/login', pageOrigin: 'https://mail-web-access-fix.com', loginForms: [{ actionOrigin: 'https://unknown-collector.cc/submit', hasPasswordField: true }] } },
    { url: 'https://payroll-benefits-sync.org/signin', domFeatures: { hostname: 'payroll-benefits-sync.org', url: 'https://payroll-benefits-sync.org/signin', pageOrigin: 'https://payroll-benefits-sync.org', loginForms: [{ actionOrigin: 'https://exfil-node.xyz/capture', hasPasswordField: true }] } }
  ];
  for (const entry of phishingExtra) {
    if (typeof entry === 'string') {
      rawRecords.push({ url: entry, label: 1, category: 'phishing_fixtures', slice: 'structural_phishing', source: 'curated-structural-phishing' });
    } else {
      rawRecords.push({ url: entry.url, domFeatures: entry.domFeatures, label: 1, category: 'phishing_fixtures', slice: 'structural_phishing', source: 'curated-structural-phishing' });
    }
  }

  // 7. Homoglyph & Punycode Spoofs (IDN xn-- / Cyrillic lookalikes paired with brand/auth)
  const homoglyphExamples = [
    'https://xn--pypal-9va.com/signin',
    'https://xn--gogle-1qa.net/account/login',
    'https://xn--appl-epa.xyz/verify',
    'https://xn--micrsoft-01a.top/auth',
    'https://xn--amzon-pta.com/billing/update',
    'https://xn--chas-epa.net/online/verify',
    'https://xn--coinbse-2wa.xyz/wallet/login',
    'https://xn--binanc-ova.top/auth/seed',
    'https://xn--gtihub-z1a.com/login/token',
    'https://xn--strip-bsa.net/dashboard/verify',
    'https://xn--okt-2la.org/sso/signin',
    'https://xn--netfli-0ya.click/billing/confirm',
    'https://xn--disc0rd-4xa.xyz/nitro/login',
    'https://xn--ldger-fsa.top/firmware/recover',
    'https://xn--metamsk-8wa.net/restore/wallet',
    // Raw Unicode Cyrillic homoglyph spoofs (URL parser punycodes hostname cleanly to xn--...)
    'https://\u0430pple-id-support.com/login',
    'https://p\u0430ypal-account-alert.net/verify',
    'https://g\u043eogle-security-check.org/signin',
    'https://micr\u043esoft-365-auth.info/login',
    'https://am\u0430zon-prime-billing.net/update'
  ];
  for (const url of homoglyphExamples) {
    rawRecords.push({ url, label: 1, category: 'homoglyph_examples', slice: 'homoglyph_examples', source: 'curated-homoglyph-spoofs' });
  }

  // 8. Typosquatting Lookalike Examples
  const typosquatExamples = [
    'https://paypa1-resolution-help.net/login',
    'https://g00gle-account-recovery.org/verify',
    'https://micros0ft-login-check.net/auth',
    'https://arnazon-support-billing.com/update',
    'https://faceb00k-security-notice.info/confirm',
    'https://linkedln-verify-profile.xyz/signin',
    'https://dropbox-files-preview.org/download/login',
    'https://app1e-support-ticket.net/icloud/verify',
    'https://chasse-online-alerts.com/login',
    'https://bank0famerica-card-help.net/signin',
    'https://we11sfargo-security-desk.org/verify',
    'https://c1tibank-fraud-check.info/login',
    'https://netf1ix-account-hold.net/billing',
    'https://stearnpowered-trade-offer.xyz/login',
    'https://coinbbase-asset-check.net/auth',
    'https://binnance-wallet-sync.org/verify',
    'https://githb-token-verify.net/login',
    'https://d1scord-security-badge.xyz/auth',
    'https://instagrram-support-appeal.net/verify',
    'https://str1pe-payout-verify.org/account/login',
    'https://oktaa-sso-login-help.net/auth',
    'https://fedx-delivery-schedule.net/tracking/confirm'
  ];
  for (const url of typosquatExamples) {
    rawRecords.push({ url, label: 1, category: 'typosquat_examples', slice: 'typosquat_examples', source: 'curated-typosquat-lures' });
  }

  // Deduplicate by normalized lowercase href
  const seenUrls = new Set();
  const deduped = [];
  for (const item of rawRecords) {
    let parsed;
    try {
      parsed = new URL(item.url);
    } catch {
      continue;
    }
    const canonicalKey = parsed.href.toLowerCase();
    if (seenUrls.has(canonicalKey)) continue;
    seenUrls.add(canonicalKey);
    const host = normalizeHostname(parsed.hostname);
    const domainGroup = registrableDomain(host) || host;
    deduped.push({ ...item, domainGroup });
  }

  // Group by registrableDomain(host) before splitting (guarantees 0% domain leakage across train/val/test)
  const groupsMap = new Map();
  for (const rec of deduped) {
    const list = groupsMap.get(rec.domainGroup) || [];
    list.push(rec);
    groupsMap.set(rec.domainGroup, list);
  }

  // Stratify domain groups by (label, category) bucket so all 8 categories stay represented across splits
  const buckets = new Map();
  for (const [group, items] of groupsMap.entries()) {
    const isThreat = items.some((x) => x.label === 1);
    const bucketKey = `${isThreat ? '1' : '0'}:${items[0].category}`;
    const arr = buckets.get(bucketKey) || [];
    arr.push({ group, items });
    buckets.set(bucketKey, arr);
  }

  const out = [];
  let bucketIdx = 0;
  for (const [, groups] of [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    bucketIdx += 1;
    const shuffled = deterministicShuffle(groups, SEED + bucketIdx * 31);
    const n = shuffled.length;
    const trainEnd = Math.max(1, Math.floor(n * 0.70));
    const valEnd = Math.min(n, Math.max(trainEnd, Math.floor(n * 0.85)));
    shuffled.forEach((g, idx) => {
      const split = idx < trainEnd ? 'train' : idx < valEnd ? 'val' : 'test';
      for (const item of g.items) out.push({ ...item, split });
    });
  }
  return out;
}

function vectorize(row, extractUrlFeatures, featureNames) {
  const feats = extractUrlFeatures(row.url, row.domFeatures);
  return featureNames.map((name) => feats[name]);
}

function sigmoid(z) {
  if (z >= 30) return 0.9999999999999;
  if (z <= -30) return 1e-13;
  return 1 / (1 + Math.exp(-z));
}

function trainLogisticRegression(trainX, trainY, featureCount, l2 = 0.001, epochs = 4500, lr = 0.16, trustedIndex = 19) {
  const weights = new Array(featureCount).fill(0);
  let bias = 0;
  const n = trainX.length;

  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradW = new Array(featureCount).fill(0);
    let gradB = 0;

    for (let i = 0; i < n; i++) {
      const x = trainX[i];
      let z = bias;
      for (let j = 0; j < featureCount; j++) z += weights[j] * x[j];
      const err = sigmoid(z) - trainY[i];
      gradB += err;
      for (let j = 0; j < featureCount; j++) gradW[j] += err * x[j];
    }

    const step = lr / (1 + epoch * 0.0004);
    bias -= step * (gradB / n);
    for (let j = 0; j < featureCount; j++) {
      weights[j] -= step * (gradW[j] / n + l2 * weights[j]);
      // Monotonic domain constraint prevents URL-padding evasion (negative risk weights)
      weights[j] = j === trustedIndex ? Math.min(0, weights[j]) : Math.max(0, weights[j]);
    }
  }
  return { weights, bias };
}

function quantizeInt8(weights, bias) {
  const maxAbs = Math.max(1e-6, ...weights.map((w) => Math.abs(w)));
  const scale = maxAbs / 127;
  const qWeights = weights.map((w) => Math.max(-127, Math.min(127, Math.round(w / scale))));
  const qBias = Number(bias.toFixed(6));
  const dequantized = qWeights.map((q) => Number((q * scale).toFixed(6)));
  const maxAbsDiff = Math.max(...weights.map((w, i) => Math.abs(w - dequantized[i])));
  return {
    scale: Number(scale.toFixed(8)),
    quantizedWeights: qWeights,
    dequantizedWeights: dequantized,
    intercept: qBias,
    maxQuantizationError: Number(maxAbsDiff.toFixed(6))
  };
}

function computeRocAuc(probs, labels) {
  const pos = [];
  const neg = [];
  for (let i = 0; i < probs.length; i++) {
    if (labels[i] === 1) pos.push(probs[i]);
    else neg.push(probs[i]);
  }
  if (pos.length === 0 || neg.length === 0) return null;
  let wins = 0;
  for (const p of pos) {
    for (const n of neg) {
      if (p > n) wins += 1;
      else if (p === n) wins += 0.5;
    }
  }
  return Number((wins / (pos.length * neg.length)).toFixed(4));
}

function computePrAuc(probs, labels) {
  const totalPos = labels.filter((y) => y === 1).length;
  if (totalPos === 0) return null;
  const pairs = probs.map((p, idx) => ({ p, y: labels[idx] })).sort((a, b) => b.p - a.p);
  let tp = 0;
  let fp = 0;
  let prevRecall = 0;
  let ap = 0;
  for (const item of pairs) {
    if (item.y === 1) tp += 1;
    else fp += 1;
    const recall = tp / totalPos;
    const precision = tp / (tp + fp);
    ap += precision * (recall - prevRecall);
    prevRecall = recall;
  }
  return Number(ap.toFixed(4));
}

function computeMetricsFromProbs(probs, rowsY, threshold = 0.50) {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let brierSum = 0;

  for (let i = 0; i < probs.length; i++) {
    const p = probs[i];
    brierSum += (p - rowsY[i]) ** 2;
    const pred = p >= threshold ? 1 : 0;
    if (rowsY[i] === 1 && pred === 1) tp += 1;
    else if (rowsY[i] === 0 && pred === 1) fp += 1;
    else if (rowsY[i] === 0 && pred === 0) tn += 1;
    else fn += 1;
  }

  const total = probs.length || 1;
  const accuracy = (tp + tn) / total;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const fpr = fp + tn > 0 ? fp / (fp + tn) : 0;
  const fnr = fn + tp > 0 ? fn / (fn + tp) : 0;
  const brierScore = brierSum / total;

  // Compute 10-bin Expected Calibration Error (ECE) + 5-bin reliability breakdown
  let ece10 = 0;
  for (let b = 0; b < 10; b++) {
    const lo = b * 0.1;
    const hi = (b + 1) * 0.1 + (b === 9 ? 0.01 : 0);
    const idxs = [];
    for (let i = 0; i < probs.length; i++) {
      if (probs[i] >= lo && probs[i] < hi) idxs.push(i);
    }
    if (idxs.length === 0) continue;
    const avgP = idxs.reduce((s, k) => s + probs[k], 0) / idxs.length;
    const avgY = idxs.reduce((s, k) => s + rowsY[k], 0) / idxs.length;
    ece10 += (idxs.length / total) * Math.abs(avgP - avgY);
  }

  const calibrationBins = [];
  for (let b = 0; b < 5; b++) {
    const lo = b * 0.2;
    const hi = (b + 1) * 0.2 + (b === 4 ? 0.01 : 0);
    const idxs = [];
    for (let i = 0; i < probs.length; i++) {
      if (probs[i] >= lo && probs[i] < hi) idxs.push(i);
    }
    calibrationBins.push({
      bin: `${(b * 0.2).toFixed(1)}-${((b + 1) * 0.2).toFixed(1)}`,
      count: idxs.length,
      avgConfidence: idxs.length > 0 ? Number((idxs.reduce((s, k) => s + probs[k], 0) / idxs.length).toFixed(4)) : null,
      empiricalPositiveRate: idxs.length > 0 ? Number((idxs.reduce((s, k) => s + rowsY[k], 0) / idxs.length).toFixed(4)) : null
    });
  }

  return {
    samples: probs.length,
    confusionMatrix: { tp, fp, tn, fn },
    accuracy: Number(accuracy.toFixed(4)),
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1Score: Number(f1.toFixed(4)),
    falsePositiveRate: Number(fpr.toFixed(4)),
    falseNegativeRate: Number(fnr.toFixed(4)),
    rocAuc: computeRocAuc(probs, rowsY),
    prAuc: computePrAuc(probs, rowsY),
    brierScore: Number(brierScore.toFixed(4)),
    expectedCalibrationError: Number(ece10.toFixed(4)),
    calibrationBins
  };
}

function predictProbs(rowsX, weights, bias) {
  return rowsX.map((row) => {
    let z = bias;
    for (let j = 0; j < weights.length; j++) z += weights[j] * row[j];
    return sigmoid(z);
  });
}

function evaluateSplit(rowsX, rowsY, weights, bias, threshold = 0.50) {
  return computeMetricsFromProbs(predictProbs(rowsX, weights, bias), rowsY, threshold);
}

function computeBootstrapConfidenceIntervals(probs, labels, threshold, iterations = 1000) {
  const rand = createRng(SEED + 909);
  const n = probs.length;
  const accList = [];
  const f1List = [];
  const fprList = [];
  const aucList = [];

  for (let b = 0; b < iterations; b++) {
    const bProbs = [];
    const bLabels = [];
    for (let i = 0; i < n; i++) {
      const idx = Math.floor(rand() * n);
      bProbs.push(probs[idx]);
      bLabels.push(labels[idx]);
    }
    const m = computeMetricsFromProbs(bProbs, bLabels, threshold);
    accList.push(m.accuracy);
    f1List.push(m.f1Score);
    fprList.push(m.falsePositiveRate);
    if (m.rocAuc !== null) aucList.push(m.rocAuc);
  }

  const quantilePair = (arr) => {
    if (arr.length === 0) return [null, null];
    const sorted = [...arr].sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.025)];
    const hi = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.975))];
    return [Number(lo.toFixed(4)), Number(hi.toFixed(4))];
  };

  return {
    iterations,
    accuracy95CI: quantilePair(accList),
    f1Score95CI: quantilePair(f1List),
    falsePositiveRate95CI: quantilePair(fprList),
    rocAuc95CI: quantilePair(aucList)
  };
}

function evaluateV1Baseline(rows, extractUrlFeatures) {
  const v1Weights = {
    urlLength: 0.8, hostLength: 0.9, pathLength: 0.6, subdomainCount: 1.6,
    domainEntropy: 3.2, subdomainEntropy: 2.2, consonantRatio: 1.8, digitRatio: 3.0,
    hyphenCount: 2.2, sensitiveTokenCount: 3.8, riskyTld: 3.2, isRawIp: 4.2,
    hasUserinfo: 4.5, nonStandardPort: 2.8, hexOrBase64Tokens: 2.0,
    consonantClusterLen: 1.8, foreignOriginLogin: 4.0
  };
  const probs = rows.map((row) => {
    const f = extractUrlFeatures(row.url, row.domFeatures);
    let z = -4.5;
    for (const [k, w] of Object.entries(v1Weights)) z += (f[k] || 0) * w;
    return sigmoid(z);
  });
  return computeMetricsFromProbs(probs, rows.map((r) => r.label), 0.40);
}

function benchmarkLatency(samples, extractUrlFeatures, weights, bias, featureNames) {
  const latencies = [];
  const warmups = 250;
  for (let i = 0; i < warmups; i++) {
    const f = extractUrlFeatures(samples[i % samples.length].url);
    let z = bias;
    for (let j = 0; j < featureNames.length; j++) z += weights[j] * f[featureNames[j]];
    sigmoid(z);
  }
  const iterations = 5000;
  for (let i = 0; i < iterations; i++) {
    const u = samples[i % samples.length].url;
    const t0 = performance.now();
    const f = extractUrlFeatures(u);
    let z = bias;
    for (let j = 0; j < featureNames.length; j++) z += weights[j] * f[featureNames[j]];
    sigmoid(z);
    latencies.push(performance.now() - t0);
  }
  latencies.sort((a, b) => a - b);
  return {
    iterations,
    meanMs: Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(4)),
    p50Ms: Number(latencies[Math.floor(latencies.length * 0.50)].toFixed(4)),
    p95Ms: Number(latencies[Math.floor(latencies.length * 0.95)].toFixed(4)),
    p99Ms: Number(latencies[Math.floor(latencies.length * 0.99)].toFixed(4))
  };
}

async function main() {
  const { extractUrlFeatures, FEATURE_NAMES, registrableDomain, normalizeHostname } = await loadFeatureRuntime();
  const dataset = buildCuratedDataset(registrableDomain, normalizeHostname);

  const trainRows = dataset.filter((d) => d.split === 'train');
  const valRows = dataset.filter((d) => d.split === 'val');
  const testRows = dataset.filter((d) => d.split === 'test');

  const trainX = trainRows.map((r) => vectorize(r, extractUrlFeatures, FEATURE_NAMES));
  const trainY = trainRows.map((r) => r.label);
  const valX = valRows.map((r) => vectorize(r, extractUrlFeatures, FEATURE_NAMES));
  const valY = valRows.map((r) => r.label);
  const testX = testRows.map((r) => vectorize(r, extractUrlFeatures, FEATURE_NAMES));
  const testY = testRows.map((r) => r.label);

  // Grid-search L2 penalty & decision threshold strictly on validation split
  // False positives carry heavy cost in browser security (3.5x penalty)
  const trustedIdx = FEATURE_NAMES.indexOf('trustedDomainAnchor');
  let best = null;
  const TRAIN_EPOCHS = 8000;
  for (const l2 of [0.0005, 0.001, 0.002, 0.005]) {
    const fit = trainLogisticRegression(trainX, trainY, FEATURE_NAMES.length, l2, TRAIN_EPOCHS, 0.16, trustedIdx);
    for (const threshold of [0.50, 0.55, 0.60]) {
      const valMetrics = evaluateSplit(valX, valY, fit.weights, fit.bias, threshold);
      const score = valMetrics.f1Score - valMetrics.falsePositiveRate * 3.5;
      if (!best || score > best.selectionScore) {
        best = { l2, threshold, fit, valMetrics, selectionScore: score };
      }
    }
  }

  const quant = quantizeInt8(best.fit.weights, best.fit.bias);
  const floatTestMetrics = evaluateSplit(testX, testY, best.fit.weights, best.fit.bias, best.threshold);
  const testProbs = predictProbs(testX, quant.dequantizedWeights, quant.intercept);
  const int8TestMetrics = computeMetricsFromProbs(testProbs, testY, best.threshold);
  const testConfidenceIntervals = computeBootstrapConfidenceIntervals(testProbs, testY, best.threshold, 1000);
  const v1BaselineTestMetrics = evaluateV1Baseline(testRows, extractUrlFeatures);
  const latency = benchmarkLatency(testRows, extractUrlFeatures, quant.dequantizedWeights, quant.intercept, FEATURE_NAMES);

  // Per-category breakdowns across full corpus and held-out test split
  const categories = [...new Set(dataset.map((d) => d.category))];
  const categoryEvaluation = {};
  const errorCases = { falsePositives: [], falseNegatives: [] };

  for (const cat of categories) {
    const fullCatRows = dataset.filter((d) => d.category === cat);
    const fullCatX = fullCatRows.map((r) => vectorize(r, extractUrlFeatures, FEATURE_NAMES));
    const fullCatY = fullCatRows.map((r) => r.label);

    const testCatRows = testRows.filter((d) => d.category === cat);
    const testCatX = testCatRows.map((r) => vectorize(r, extractUrlFeatures, FEATURE_NAMES));
    const testCatY = testCatRows.map((r) => r.label);

    categoryEvaluation[cat] = {
      fullDataset: evaluateSplit(fullCatX, fullCatY, quant.dequantizedWeights, quant.intercept, best.threshold),
      heldOutTest: evaluateSplit(testCatX, testCatY, quant.dequantizedWeights, quant.intercept, best.threshold),
      baselineV1Full: evaluateV1Baseline(fullCatRows, extractUrlFeatures)
    };
  }

  const allProbs = predictProbs(dataset.map((r) => vectorize(r, extractUrlFeatures, FEATURE_NAMES)), quant.dequantizedWeights, quant.intercept);
  dataset.forEach((row, idx) => {
    const p = allProbs[idx];
    const pred = p >= best.threshold ? 1 : 0;
    if (row.label === 0 && pred === 1) {
      errorCases.falsePositives.push({ url: row.url, category: row.category, split: row.split, prob: Number(p.toFixed(4)) });
    } else if (row.label === 1 && pred === 0) {
      errorCases.falseNegatives.push({ url: row.url, category: row.category, split: row.split, prob: Number(p.toFixed(4)) });
    }
  });

  // Audit OAuth & unseen benign slices separately across full dataset for backward-compatible keys
  const oauthChallenge = dataset.filter((d) => d.category === 'oauth_saas');
  const unseenBenign = dataset.filter((d) => d.category === 'non_top_benign');
  const oauthEval = evaluateSplit(
    oauthChallenge.map((r) => vectorize(r, extractUrlFeatures, FEATURE_NAMES)),
    oauthChallenge.map((r) => r.label),
    quant.dequantizedWeights,
    quant.intercept,
    best.threshold
  );
  const unseenBenignEval = evaluateSplit(
    unseenBenign.map((r) => vectorize(r, extractUrlFeatures, FEATURE_NAMES)),
    unseenBenign.map((r) => r.label),
    quant.dequantizedWeights,
    quant.intercept,
    best.threshold
  );

  // Build signed integrity payload (hashed via SHA-256)
  const integritySubject = JSON.stringify({
    version: MODEL_VERSION,
    featureNames: FEATURE_NAMES,
    intercept: quant.intercept,
    scale: quant.scale,
    quantizedWeights: quant.quantizedWeights,
    decisionThreshold: best.threshold
  });
  const sha256 = crypto.createHash('sha256').update(integritySubject).digest('hex');

  const categoryCounts = {};
  for (const cat of categories) {
    categoryCounts[cat] = dataset.filter((d) => d.category === cat).length;
  }

  const datasetArtifact = {
    version: '2.1.0',
    seed: SEED,
    splitPolicy: 'domain-grouped stratified by category (zero registrableDomain overlap across train/val/test)',
    sources: [
      { name: 'extension/data/top-domains.json', license: 'Public Domain List Attribution' },
      { name: 'extension/data/malicious-domains.json', license: 'CC0 / Abuse.ch Public Community Attribution' },
      { name: 'curated-oauth-ecommerce-and-unseen-benign', license: 'MIT (AUVYQ Project Curated Evaluation Fixtures)' },
      { name: 'curated-phishing-homoglyph-typosquat-suspicious', license: 'MIT (AUVYQ Project Curated Attack & Adversarial Vectors)' }
    ],
    limitations: `Curated offline evaluation & calibration corpus (${dataset.length} URLs across ${new Set(dataset.map((d) => d.domainGroup)).size} unique registrable domains and 8 categories). External web-scale feeds (>=1,000 live websites / daily PhishTank / OpenPhish streams) require live network retrieval disallowed in offline extension builds and remain future automated feed ingestion work.`,
    counts: {
      total: dataset.length,
      benign: dataset.filter((d) => d.label === 0).length,
      threat: dataset.filter((d) => d.label === 1).length,
      train: trainRows.length,
      val: valRows.length,
      test: testRows.length,
      uniqueDomainGroups: new Set(dataset.map((d) => d.domainGroup)).size,
      byCategory: categoryCounts
    },
    records: dataset
  };

  const compactMetrics = (m) => ({
    samples: m.samples,
    confusionMatrix: m.confusionMatrix,
    accuracy: m.accuracy,
    precision: m.precision,
    recall: m.recall,
    f1Score: m.f1Score,
    falsePositiveRate: m.falsePositiveRate,
    falseNegativeRate: m.falseNegativeRate,
    rocAuc: m.rocAuc,
    prAuc: m.prAuc,
    brierScore: m.brierScore,
    expectedCalibrationError: m.expectedCalibrationError
  });

  const detailedReport = {
    version: MODEL_VERSION,
    sha256,
    datasetCounts: datasetArtifact.counts,
    baselineV1Test: v1BaselineTestMetrics,
    validation: best.valMetrics,
    testFloat32: floatTestMetrics,
    testInt8Quantized: int8TestMetrics,
    testConfidenceIntervals,
    byCategory: categoryEvaluation,
    slices: {
      oauthChallengeBenign: oauthEval,
      unseenBenignDomains: unseenBenignEval
    },
    errorAnalysis: {
      falsePositiveCount: errorCases.falsePositives.length,
      falseNegativeCount: errorCases.falseNegatives.length,
      falsePositives: errorCases.falsePositives,
      falseNegatives: errorCases.falseNegatives
    },
    latencyBenchmark: latency
  };

  const modelArtifact = {
    version: MODEL_VERSION,
    architecture: 'L2-Regularized Calibrated Logistic Regression (Int8 Quantized)',
    license: 'MIT',
    sha256,
    trainedAt: new Date().toISOString().slice(0, 10),
    hyperparameters: { l2: best.l2, epochs: TRAIN_EPOCHS, decisionThreshold: best.threshold },
    featureSchemaVersion: 2,
    featureNames: FEATURE_NAMES,
    intercept: quant.intercept,
    quantization: {
      dtype: 'int8',
      scale: quant.scale,
      quantizedWeights: quant.quantizedWeights,
      maxQuantizationError: quant.maxQuantizationError
    },
    evaluation: {
      datasetCounts: datasetArtifact.counts,
      baselineV1Test: compactMetrics(v1BaselineTestMetrics),
      validation: compactMetrics(best.valMetrics),
      testFloat32: compactMetrics(floatTestMetrics),
      testInt8Quantized: compactMetrics(int8TestMetrics),
      testConfidenceIntervals,
      slices: {
        oauthChallengeBenign: compactMetrics(oauthEval),
        unseenBenignDomains: compactMetrics(unseenBenignEval)
      },
      latencyBenchmark: latency,
      artifactBytes: 0
    }
  };

  const outDatasetPath = path.join(rootDir, 'data', 'ml', 'url-dataset.json');
  const outEvalPath = path.join(rootDir, 'data', 'ml', 'evaluation-report.json');
  const outModelPath = path.join(rootDir, 'core', 'ml', 'model-artifact.json');
  fs.mkdirSync(path.join(rootDir, 'data', 'ml'), { recursive: true });
  fs.writeFileSync(outDatasetPath, JSON.stringify(datasetArtifact, null, 2) + '\n');
  fs.writeFileSync(outEvalPath, JSON.stringify(detailedReport, null, 2) + '\n');

  const preliminaryJson = JSON.stringify(modelArtifact, null, 2) + '\n';
  modelArtifact.evaluation.artifactBytes = Buffer.byteLength(preliminaryJson, 'utf8');
  const finalJson = JSON.stringify(modelArtifact, null, 2) + '\n';
  modelArtifact.evaluation.artifactBytes = Buffer.byteLength(finalJson, 'utf8');
  fs.writeFileSync(outModelPath, JSON.stringify(modelArtifact, null, 2) + '\n');

  console.log('AUVYQ ML TRAINING & QUANTIZATION COMPLETE');
  console.log('Model Version:', modelArtifact.version);
  console.log('SHA-256:', sha256);
  console.log('Artifact Bytes:', modelArtifact.evaluation.artifactBytes);
  console.log('Dataset Counts:', JSON.stringify(datasetArtifact.counts));
  console.log('Baseline v1 Test Metrics:', JSON.stringify(v1BaselineTestMetrics));
  console.log('Test Int8 Metrics:', JSON.stringify(int8TestMetrics));
  console.log('Test 95% CIs:', JSON.stringify(testConfidenceIntervals));
  console.log('False Positives:', errorCases.falsePositives.length, '| False Negatives:', errorCases.falseNegatives.length);
  if (errorCases.falsePositives.length > 0) console.log('FPs:', JSON.stringify(errorCases.falsePositives));
  if (errorCases.falseNegatives.length > 0) console.log('FNs:', JSON.stringify(errorCases.falseNegatives));
  console.log('Latency Benchmark:', JSON.stringify(latency));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
