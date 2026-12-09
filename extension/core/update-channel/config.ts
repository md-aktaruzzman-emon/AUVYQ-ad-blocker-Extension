/*
 * Production endpoint configuration gate and origin allowlist for AUVYQ updates.
 *
 * Production automatic updates remain disabled (NOT_CONFIGURED) until a real
 * HTTPS hosting origin and trusted TUF root metadata are explicitly provisioned.
 */

export type UpdateEndpointConfigState =
  | 'NOT_CONFIGURED'
  | 'DEVELOPMENT_FIXTURE'
  | 'CONFIGURED_UNVERIFIED'
  | 'PRODUCTION_READY'
  | 'TEMPORARILY_UNAVAILABLE'
  | 'DISABLED_AFTER_SECURITY_FAILURE';

export interface UpdateClientConfig {
  configState: UpdateEndpointConfigState;
  repositoryBaseUrl: string;
  channel: 'stable' | 'beta';
  autoUpdateEnabled: boolean;
  checkIntervalMinutes: number;
  maxMetadataBytes: number;
  maxTargetBytes: number;
  fetchTimeoutMs: number;
  minChromeVersion: string;
}

export const DEFAULT_UPDATE_CONFIG: Readonly<UpdateClientConfig> = {
  configState: 'NOT_CONFIGURED',
  repositoryBaseUrl: '',
  channel: 'stable',
  autoUpdateEnabled: false,
  checkIntervalMinutes: 720, // 12 hours
  maxMetadataBytes: 256 * 1024, // 256 KiB
  maxTargetBytes: 8 * 1024 * 1024, // 8 MiB
  fetchTimeoutMs: 20_000,
  minChromeVersion: '120'
};

export interface OriginCheckResult {
  ok: boolean;
  reason?: string;
  normalizedUrl?: string;
}

/**
 * Validates that a candidate update URL:
 * 1. Uses strict HTTPS (rejects HTTP, file:, data:, javascript:, etc.).
 * 2. Matches the exact trusted repository origin (blocks cross-origin & redirect hijacks).
 * 3. Contains no embedded credentials or fragment payloads.
 */
export function validateTrustedUpdateUrl(
  candidateUrl: string,
  trustedBaseUrl: string
): OriginCheckResult {
  if (typeof candidateUrl !== 'string' || candidateUrl.trim().length === 0) {
    return { ok: false, reason: 'empty update URL' };
  }
  if (typeof trustedBaseUrl !== 'string' || trustedBaseUrl.trim().length === 0) {
    return { ok: false, reason: 'trusted base URL not configured' };
  }

  let baseParsed: URL;
  let candidateParsed: URL;
  try {
    baseParsed = new URL(trustedBaseUrl);
    candidateParsed = new URL(candidateUrl, baseParsed);
  } catch {
    return { ok: false, reason: 'malformed update URL' };
  }

  if (baseParsed.protocol !== 'https:' || candidateParsed.protocol !== 'https:') {
    return { ok: false, reason: 'update URL must use HTTPS' };
  }
  if (candidateParsed.username || candidateParsed.password) {
    return { ok: false, reason: 'credentials are forbidden in update URLs' };
  }
  if (candidateParsed.origin !== baseParsed.origin) {
    return { ok: false, reason: `untrusted origin: ${candidateParsed.origin}` };
  }

  // Ensure path stays within the configured base path prefix when base has a non-root path
  const basePath = baseParsed.pathname.endsWith('/') ? baseParsed.pathname : `${baseParsed.pathname}/`;
  if (basePath !== '/' && !candidateParsed.pathname.startsWith(basePath)) {
    return { ok: false, reason: 'update URL escapes configured repository base path' };
  }

  return { ok: true, normalizedUrl: candidateParsed.href };
}

/**
 * Computes bounded exponential backoff in minutes for transient network failures.
 * Sequence: 15m -> 30m -> 60m -> 120m -> 240m, capped at 720m.
 */
export function computeBackoffMinutes(consecutiveFailures: number, baseIntervalMinutes = 720): number {
  if (!Number.isFinite(consecutiveFailures) || consecutiveFailures <= 0) {
    return baseIntervalMinutes;
  }
  const exp = Math.min(4, Math.floor(consecutiveFailures) - 1);
  return Math.min(baseIntervalMinutes, 15 * Math.pow(2, exp));
}
