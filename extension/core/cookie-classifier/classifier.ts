/*
 * Unified Cookie Classification Source of Truth.
 * Shared across Cookie Guard (enforcement) and Privacy Dashboard / RPC handlers (display).
 * Considers cookie name, domain reputation, security attributes, and protection exclusions.
 * Never logs or persists raw cookie values.
 */
import cookieClassification from '../../data/cookie-classification.json';
import { matchSuffix, normalizeHostname } from '../domain/normalize.js';
import { TRACKER_REGISTRY } from '../tracker-registry/classifier.js';

export type DetailedCookieCategory =
  | 'authentication'
  | 'essential'
  | 'security'
  | 'shopping'
  | 'analytics'
  | 'advertising'
  | 'tracker'
  | 'unknown';

export type LegacyCookieDomainCategory = 'tracker' | 'analytics' | 'session' | 'essential' | 'unknown';

export interface CookieClassificationInput {
  name: string;
  domain: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
}

export interface CookieClassificationResult {
  category: DetailedCookieCategory;
  isProtected: boolean;
  isTracker: boolean;
  reason: string;
}

interface CookieRule {
  domain: string;
  category: string;
}

const COOKIE_RULES: readonly CookieRule[] = cookieClassification;

const TRACKER_SUFFIXES: readonly string[] = COOKIE_RULES
  .filter((rule) => rule.category === 'tracker')
  .map((rule) => rule.domain);

const SECURITY_COOKIE_EXACT_RE = /^(?:__cf_bm|__cfuvid|cf_chl_.*|cf_clearance|datadome|AWSALB|AWSALBCORS|__Host-.*)$/i;
const SECURITY_COOKIE_PREFIX_RE = /^(?:csrf|xsrf)/i;

const AUTH_COOKIE_EXACT_RE = /^(?:ACCOUNT_CHOOSER|SID|HSID|SSID|APISID|SAPISID|__Secure-[13]P(?:APISID|SID)|__Secure-.*OSID|OSID|__Secure-DIVERSION.*|PHPSESSID|JSESSIONID|ASPSESSIONID|connect\.sid|remember_web_.*|wordpress_logged_in_.*|li_at|sessionid|auth|token|jwt|session|authToken|access_token|refresh_token|id_token)$/i;
const AUTH_COOKIE_PREFIX_RE = /^(?:sess|auth|token|jwt|login|secure_session|identity|user_session|sso)/i;

const SHOPPING_COOKIE_EXACT_RE = /^(?:cart|cart_id|basket|order|checkout|checkout_token|wp_woocommerce_session.*|PrestaShop-.*)$/i;
const SHOPPING_COOKIE_PREFIX_RE = /^(?:cart_|checkout_)/i;

const ADVERTISING_COOKIE_PATTERN = /^(?:Conversion|1P_JAR|NID|ANID|IDE|DSID|OTZ|fr|_fbp|_fbc|_uetsid|_uetvid|_gcl_.*|_gac_.*|uuid2|tuuid|anj|_ttp|tt_webid|_pin_unauth|sc_at|bcookie|bscookie|ln_or|lidc|cto_bundle|cto_bidid|irclickid|KRTBCOOKIE_.*|_msdcs.*)$/i;
const ANALYTICS_COOKIE_PATTERN = /^(?:_ga(?:_.*)?|_gid|_gat|_clck|_clsk|_pk_.*|__utma|__utmb|__utmc|__utmz|_hjSession.*|_hjIncludedInPageview.*|_hjSessionUser.*|_hjTLDTest|mp_.*_mixpanel|ajs_user_id|ajs_anonymous_id|amplitude_id.*)$/i;

export function classifyCookieDomain(domain: string): LegacyCookieDomainCategory {
  const normalized = normalizeHostname(domain.replace(/^\./, ''));
  for (const rule of COOKIE_RULES) {
    if (matchSuffix(normalized, rule.domain)) {
      return rule.category as LegacyCookieDomainCategory;
    }
  }
  for (const rule of TRACKER_REGISTRY) {
    if (matchSuffix(normalized, rule.domain)) {
      return rule.category === 'analytics' ? 'analytics' : 'tracker';
    }
  }
  return 'unknown';
}

export function isTrackerDomain(host: string): boolean {
  const normalized = normalizeHostname(host.replace(/^\./, ''));
  if (normalized.length === 0) return false;
  if (TRACKER_SUFFIXES.some((suffix) => matchSuffix(normalized, suffix))) {
    return true;
  }
  return TRACKER_REGISTRY.some((rule) => matchSuffix(normalized, rule.domain));
}

export function classifyCookieDetailed(input: CookieClassificationInput): CookieClassificationResult {
  const name = (input.name || '').trim();
  const normalizedDomain = normalizeHostname((input.domain || '').replace(/^\./, ''));

  // 1. Security / bot management / CSRF tokens are always protected
  if (SECURITY_COOKIE_EXACT_RE.test(name) || SECURITY_COOKIE_PREFIX_RE.test(name)) {
    return {
      category: 'security',
      isProtected: true,
      isTracker: false,
      reason: 'security-or-bot-protection-cookie'
    };
  }

  // 2. Authentication / session identity tokens are always protected
  if (AUTH_COOKIE_EXACT_RE.test(name) || AUTH_COOKIE_PREFIX_RE.test(name)) {
    return {
      category: 'authentication',
      isProtected: true,
      isTracker: false,
      reason: 'authentication-or-session-cookie'
    };
  }

  // 3. Shopping cart and checkout state are always protected
  if (SHOPPING_COOKIE_EXACT_RE.test(name) || SHOPPING_COOKIE_PREFIX_RE.test(name)) {
    return {
      category: 'shopping',
      isProtected: true,
      isTracker: false,
      reason: 'ecommerce-cart-or-checkout-cookie'
    };
  }

  // 4. Explicit known advertising cookies
  if (ADVERTISING_COOKIE_PATTERN.test(name)) {
    return {
      category: 'advertising',
      isProtected: false,
      isTracker: true,
      reason: 'known-advertising-cookie-pattern'
    };
  }

  // 5. Explicit known analytics / session-replay cookies
  if (ANALYTICS_COOKIE_PATTERN.test(name)) {
    return {
      category: 'analytics',
      isProtected: false,
      isTracker: true,
      reason: 'known-analytics-cookie-pattern'
    };
  }

  // 6. Strict first-party HttpOnly Strict cookies on non-tracker domains are treated as essential
  const domainCat = classifyCookieDomain(normalizedDomain);
  if (domainCat === 'unknown' && input.httpOnly === true && input.sameSite === 'strict') {
    return {
      category: 'essential',
      isProtected: true,
      isTracker: false,
      reason: 'strict-httponly-first-party-cookie'
    };
  }

  // 7. Domain database & tracker registry fallback
  if (domainCat === 'analytics') {
    return {
      category: 'analytics',
      isProtected: false,
      isTracker: true,
      reason: 'domain-classified-analytics'
    };
  }
  if (domainCat === 'tracker') {
    for (const rule of TRACKER_REGISTRY) {
      if (matchSuffix(normalizedDomain, rule.domain) && rule.category === 'advertising') {
        return {
          category: 'advertising',
          isProtected: false,
          isTracker: true,
          reason: 'domain-classified-advertising'
        };
      }
    }
    return {
      category: 'tracker',
      isProtected: false,
      isTracker: true,
      reason: 'domain-classified-tracker'
    };
  }
  if (domainCat === 'session' || domainCat === 'essential') {
    return {
      category: 'essential',
      isProtected: true,
      isTracker: false,
      reason: 'domain-classified-essential'
    };
  }

  return {
    category: 'unknown',
    isProtected: false,
    isTracker: false,
    reason: 'unclassified'
  };
}

export function classifyCookieCategory(
  domain: string,
  name = '',
  attrs?: { httpOnly?: boolean; secure?: boolean; sameSite?: string }
): DetailedCookieCategory {
  return classifyCookieDetailed({ name, domain, ...attrs }).category;
}

export function isKnownTrackingCookie(cookie: CookieClassificationInput): boolean {
  const result = classifyCookieDetailed(cookie);
  return !result.isProtected && result.isTracker;
}
