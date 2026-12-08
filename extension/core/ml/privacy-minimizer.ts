/*
 * AUVYQ AI Privacy Minimizer.
 * Strips credentials, fragments, query values, and sensitive path PII/tokens
 * (emails, JWTs, UUIDs, API keys, session/password-reset IDs) before ML logs,
 * cache keys, RPC responses, UI rendering, or local LLM prompts.
 */

export interface MinimizedUrlContext {
  safeUrl: string;
  host: string;
  origin: string;
  pathShape: string;
  redactedParamCount: number;
  redactedPathSegments: number;
  hasOpaqueTokenParam: boolean;
}

const SENSITIVE_PARAM_RE = /^(token|access_token|id_token|refresh_token|code|state|nonce|session|sess|sid|auth|sig|signature|secret|key|api_key|apikey|password|passwd|pwd|email|mail|user|username|redirect|next|continue|callback|oauth_token)$/i;
const SENSITIVE_PATH_PREFIX_RE = /^(reset[-_]?password|password[-_]?reset|verify[-_]?email|confirm|activate|session|sess|token|oauth|callback|magic[-_]?link|unsubscribe|apikey|api[-_]?key)$/i;
const EMAIL_RE = /^[^/\s@]+@[^/\s@]+\.[^/\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JWT_RE = /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]*)?$/;
const PREFIXED_SECRET_RE = /^(sk_live_|sk_test_|pk_live_|pk_test_|ghp_|gho_|xox[bp]-|AIza)[A-Za-z0-9_-]{8,}$/;
const LONG_HEX_OR_TOKEN_RE = /^(?:[0-9a-f]{16,}|[A-Za-z0-9_-]{28,})$/i;

/** Returns bracket-safe origin for IPv4, IPv6, or domain hostnames. */
export function formatOriginUrl(protocol: string, host: string, port?: string): string {
  const safeHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  const portSuffix = port && port !== '80' && port !== '443' ? `:${port}` : '';
  return `${protocol}//${safeHost}${portSuffix}`;
}

function scrubPathname(rawPath: string): { pathShape: string; redactedCount: number } {
  const parts = rawPath.split('/');
  let redactedCount = 0;
  let prevSensitiveVerb = false;
  const out = parts.map((segment) => {
    if (!segment) return segment;
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      // keep raw segment
    }
    if (EMAIL_RE.test(decoded)) {
      redactedCount += 1;
      prevSensitiveVerb = false;
      return '[email]';
    }
    if (JWT_RE.test(decoded)) {
      redactedCount += 1;
      prevSensitiveVerb = false;
      return '[jwt]';
    }
    if (UUID_RE.test(decoded)) {
      redactedCount += 1;
      prevSensitiveVerb = false;
      return '[uuid]';
    }
    if (PREFIXED_SECRET_RE.test(decoded) || LONG_HEX_OR_TOKEN_RE.test(decoded) || (prevSensitiveVerb && decoded.length >= 10)) {
      redactedCount += 1;
      prevSensitiveVerb = false;
      return '[token]';
    }
    prevSensitiveVerb = SENSITIVE_PATH_PREFIX_RE.test(decoded);
    return segment;
  });
  return { pathShape: out.join('/') || '/', redactedCount };
}

/**
 * Sanitizes a raw URL for privacy-preserving on-device ML/LLM inspection, caching, and UI display.
 */
export function sanitizeUrlForInference(rawUrl: string, strictMode = true): MinimizedUrlContext {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.includes('://') ? rawUrl : `https://${rawUrl}`);
  } catch {
    return {
      safeUrl: '',
      host: '',
      origin: '',
      pathShape: '',
      redactedParamCount: 0,
      redactedPathSegments: 0,
      hasOpaqueTokenParam: false
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      safeUrl: '',
      host: '',
      origin: '',
      pathShape: '',
      redactedParamCount: 0,
      redactedPathSegments: 0,
      hasOpaqueTokenParam: false
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const origin = formatOriginUrl(parsed.protocol, host, parsed.port);
  const { pathShape, redactedCount: redactedPathSegments } = scrubPathname(parsed.pathname || '/');
  let redactedParamCount = 0;
  let hasOpaqueTokenParam = false;

  const cleanParams: string[] = [];
  for (const [key, val] of parsed.searchParams.entries()) {
    const looksOpaque = val.length >= 20 && (/^[a-f0-9]+$/i.test(val) || /^[A-Za-z0-9+/_=-]+$/.test(val));
    if (looksOpaque) hasOpaqueTokenParam = true;
    if (strictMode || SENSITIVE_PARAM_RE.test(key) || EMAIL_RE.test(val) || JWT_RE.test(val) || val.length > 24) {
      cleanParams.push(`${encodeURIComponent(key)}=[redacted]`);
      redactedParamCount += 1;
    } else {
      cleanParams.push(`${encodeURIComponent(key)}=${encodeURIComponent(val)}`);
    }
  }

  const query = cleanParams.length > 0 ? `?${cleanParams.join('&')}` : '';
  return {
    safeUrl: `${origin}${pathShape}${query}`,
    host,
    origin,
    pathShape,
    redactedParamCount,
    redactedPathSegments,
    hasOpaqueTokenParam
  };
}
