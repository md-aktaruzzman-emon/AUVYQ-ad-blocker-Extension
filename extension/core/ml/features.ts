/*
 * AUVYQ Canonical URL Feature Extractor (v2.0 Schema — 20 Features).
 * Shared directly between the offline training/evaluation pipeline and browser inference
 * to guarantee zero training-serving skew.
 */
import type { DomFeatures } from '../../types/schemas.js';
import { normalizeHostname, registrableDomain } from '../domain/normalize.js';
import topDomains from '../../data/top-domains.json';
import {
  RISKY_TLDS,
  AUTH_ACTION_KEYWORDS,
  PROTECTED_BRANDS,
  detectHomoglyph,
  typosquatCheck,
  detectDeceptiveSubdomain,
  detectBrandKeywordImpersonation,
  isKnownSsoProvider
} from '../heuristic/tier1.js';
import { analyzeLabel } from '../heuristic/idn.js';

export const FEATURE_NAMES = [
  'urlLength',
  'hostLength',
  'pathLength',
  'subdomainCount',
  'domainEntropy',
  'subdomainEntropy',
  'consonantRatio',
  'digitRatio',
  'hyphenCount',
  'sensitiveTokenCount',
  'riskyTld',
  'isRawIp',
  'hasUserinfo',
  'nonStandardPort',
  'hexOrBase64Tokens',
  'consonantClusterLen',
  'foreignOriginLogin',
  'brandImpersonation',
  'punycodeOrLookalike',
  'trustedDomainAnchor'
] as const;

export type FeatureName = typeof FEATURE_NAMES[number];
export type UrlFeatures = Record<FeatureName, number>;

const AUTH_KEYWORDS_REGEX = new RegExp(
  `(^|[^a-z0-9])(${Array.from(AUTH_ACTION_KEYWORDS).join('|')})([^a-z0-9]|$)`,
  'i'
);

const TOP_DOMAINS_SET: ReadonlySet<string> = new Set(
  (topDomains as string[]).map((d) => normalizeHostname(d))
);

const AUTHORITATIVE_BRAND_SET: ReadonlySet<string> = new Set(
  Object.values(PROTECTED_BRANDS).flat().map((d) => normalizeHostname(d))
);

/** Computes Shannon entropy H = -sum(p * log2(p)) over character frequencies. */
export function calculateShannonEntropy(str: string): number {
  if (!str || str.length === 0) return 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const c of counts.values()) {
    const p = c / str.length;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(3));
}

function emptyFeatures(): UrlFeatures {
  const out = {} as UrlFeatures;
  for (const name of FEATURE_NAMES) out[name] = 0;
  return out;
}

function maxConsecutiveConsonants(str: string): number {
  let max = 0;
  let curr = 0;
  const vowels = new Set(['a', 'e', 'i', 'o', 'u']);
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (c >= 'a' && c <= 'z' && !vowels.has(c)) {
      curr += 1;
      if (curr > max) max = curr;
    } else {
      curr = 0;
    }
  }
  return max;
}

function isLoopbackHost(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  return (
    clean === 'localhost' ||
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === '::ffff:127.0.0.1' ||
    clean === '::ffff:7f00:1'
  );
}

function safeDecode(str: string): string {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

/** Checks whether hostname is an authoritative top domain, protected brand domain, SSO IdP, or loopback host. */
export function isTrustedAuthorityHost(host: string): boolean {
  const norm = normalizeHostname(host);
  if (!norm) return false;
  if (isLoopbackHost(norm)) return true;
  const base = registrableDomain(norm);
  if (TOP_DOMAINS_SET.has(base) || AUTHORITATIVE_BRAND_SET.has(base) || AUTHORITATIVE_BRAND_SET.has(norm)) {
    return true;
  }
  return isKnownSsoProvider(norm);
}

function hasForeignLoginForm(domFeatures?: DomFeatures): number {
  if (!domFeatures?.loginForms?.length || !domFeatures.pageOrigin) return 0;
  try {
    const pageHost = normalizeHostname(new URL(domFeatures.pageOrigin).hostname);
    const pageDomain = registrableDomain(pageHost);
    for (const form of domFeatures.loginForms) {
      if (!form.hasPasswordField || !form.actionOrigin) continue;
      const formHost = normalizeHostname(new URL(form.actionOrigin).hostname);
      const formDomain = registrableDomain(formHost);
      if (formHost !== pageHost && formDomain !== pageDomain && !isKnownSsoProvider(formHost)) {
        return 1;
      }
    }
  } catch {
    return 0;
  }
  return 0;
}

function detectPathBrandSpoof(host: string, pathAndSearch: string): boolean {
  if (isTrustedAuthorityHost(host)) return false;
  const lower = pathAndSearch.toLowerCase();
  if (!AUTH_KEYWORDS_REGEX.test(lower)) return false;
  return Object.keys(PROTECTED_BRANDS).some((brand) => {
    const tokenRe = new RegExp(`(^|[/_.-])${brand}([/_.-]|$)`, 'i');
    return tokenRe.test(lower);
  });
}

function computeStructuralSignals(parsed: URL, host: string, trusted: number): Pick<
  UrlFeatures,
  'urlLength' | 'hostLength' | 'pathLength' | 'isRawIp' | 'hasUserinfo' | 'nonStandardPort' | 'hexOrBase64Tokens'
> {
  const path = parsed.pathname;
  const queryLen = Math.min(parsed.search.length, 40);
  const rawTokenFound = /([a-f0-9]{20,}|[A-Za-z0-9+/=_-]{32,})/i.test(path + parsed.search);
  const isIp = (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) && !isLoopbackHost(host);
  return {
    urlLength: Number(Math.min(1, (`${host}${path}`.length + queryLen) / 110).toFixed(2)),
    hostLength: Number(Math.min(1, host.length / 40).toFixed(2)),
    pathLength: Number(Math.min(1, path.length / 80).toFixed(2)),
    isRawIp: isIp ? 1 : 0,
    hasUserinfo: parsed.username || parsed.password ? 1 : 0,
    nonStandardPort: (!isLoopbackHost(host) && parsed.port && parsed.port !== '80' && parsed.port !== '443') ? 1 : 0,
    hexOrBase64Tokens: rawTokenFound && trusted === 0 ? 1 : 0
  };
}

/** Extracts the normalized 20-feature vector shared across training and inference. */
export function extractUrlFeatures(rawUrl: string, domFeatures?: DomFeatures): UrlFeatures {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.includes('://') ? rawUrl : `https://${rawUrl}`);
  } catch {
    return emptyFeatures();
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return emptyFeatures();
  }

  const host = normalizeHostname(parsed.hostname);
  if (host.length === 0) return emptyFeatures();
  const domain = registrableDomain(host);
  const hostParts = host.split('.');
  const domainParts = domain.split('.');
  const subParts = hostParts.length > domainParts.length ? hostParts.slice(0, hostParts.length - domainParts.length) : [];
  const subString = subParts.join('.');

  const trusted = isTrustedAuthorityHost(host) ? 1 : 0;
  // Decode Punycode labels before lexical measurements so RFC 3492 base-36 checksums do not masquerade as DGA digits/consonants/hyphens.
  const domainCore = domain
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .split('.')
    .map((lbl) => (lbl.startsWith('xn--') ? (analyzeLabel(lbl).decoded ?? lbl) : lbl))
    .join('.');
  const decodedSub = subParts
    .map((lbl) => (lbl.startsWith('xn--') ? (analyzeLabel(lbl).decoded ?? lbl) : lbl))
    .join('.');
  const letters = domainCore.replace(/[^a-z]/g, '');
  const vowels = letters.replace(/[^aeiou]/g, '').length;
  const consonantRatioRaw = letters.length > 0 ? (letters.length - vowels) / letters.length : 0;
  const digitRatioRaw = domainCore.length > 0 ? domainCore.replace(/[^0-9]/g, '').length / domainCore.length : 0;

  const decodedPathAndQuery = safeDecode(`${parsed.pathname}${parsed.search}`);
  const hDom = calculateShannonEntropy(domainCore);
  const hSub = calculateShannonEntropy(decodedSub);
  const rawHyphens = (domainCore.match(/-/g) || []).length;
  const maxCons = maxConsecutiveConsonants(domainCore);
  const targetText = `${subString}/${decodedPathAndQuery}`.toLowerCase();
  const tokenMatches = AUTH_KEYWORDS_REGEX.test(targetText) && trusted === 0 && !isLoopbackHost(host) ? 1 : 0;
  const digitLetterSwitches = (domainCore.match(/[a-z][0-9]|[0-9][a-z]/g) || []).length;
  const tld = domain.split('.').pop() || '';
  const pathSpoof = detectPathBrandSpoof(host, `${safeDecode(parsed.username)}/${decodedPathAndQuery}`);
  const brandImp = trusted === 0 && (
    detectBrandKeywordImpersonation(parsed.href, host).suspicious ||
    detectDeceptiveSubdomain(host).suspicious ||
    pathSpoof
  ) ? 1 : 0;
  const lookalike = trusted === 0 && (detectHomoglyph(host) || typosquatCheck(host).suspicious) ? 1 : 0;

  return {
    ...computeStructuralSignals(parsed, host, trusted),
    subdomainCount: Number(Math.min(1, subParts.length / 3).toFixed(2)),
    domainEntropy: Number((hDom >= 3.1 && trusted === 0 ? Math.min(1, (hDom - 2.95) / 0.95) : 0).toFixed(2)),
    subdomainEntropy: Number((hSub >= 3.1 && trusted === 0 ? Math.min(1, (hSub - 3.0) / 1.1) : 0).toFixed(2)),
    consonantRatio: Number((consonantRatioRaw > 0.70 && trusted === 0 ? Math.min(1, (consonantRatioRaw - 0.70) / 0.25) : 0).toFixed(2)),
    digitRatio: Number(((digitRatioRaw > 0.12 || digitLetterSwitches >= 3) && trusted === 0
      ? Math.min(1, Math.max((digitRatioRaw - 0.10) / 0.22, digitLetterSwitches >= 3 ? 0.85 : 0))
      : 0).toFixed(2)),
    hyphenCount: Number((rawHyphens >= 2 && trusted === 0 ? Math.min(1, (rawHyphens - 1) / 3) : 0).toFixed(2)),
    sensitiveTokenCount: tokenMatches ? 0.5 : 0,
    riskyTld: RISKY_TLDS.has(tld) && trusted === 0 ? 1 : 0,
    consonantClusterLen: Number((maxCons >= 4 && trusted === 0 ? Math.min(1, (maxCons - 3) / 3) : 0).toFixed(2)),
    foreignOriginLogin: hasForeignLoginForm(domFeatures),
    brandImpersonation: brandImp,
    punycodeOrLookalike: lookalike,
    trustedDomainAnchor: trusted
  };
}
