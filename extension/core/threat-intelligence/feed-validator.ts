/*
 * Threat-feed update validator. External feed data is treated as untrusted DATA only.
 * Nothing here executes downloaded content, and a failed update never replaces the active feed.
 */
import topDomains from '../../data/top-domains.json';
import { normalizeHostname, registrableDomain } from '../domain/normalize.js';
import { signatureMessage, verifySignature } from '../update-channel/channel.js';

export interface ThreatFeedEntry {
  domain: string;
  addedAt: string;
  category?: string;
}

export interface ThreatFeedPayload {
  schema: number;
  version: number;
  source: string;
  issuedAt: string;
  expiresAt: string;
  sha256?: string;
  signature?: string;
  entries: ThreatFeedEntry[];
}

export interface ThreatFeedSnapshot {
  version: number;
  source: string;
  issuedAt: string;
  expiresAt: string;
  domains: string[];
}

export interface FeedPolicy {
  maxEntries: number;
  maxEntryAgeDays: number;
  maxRejectedFraction: number;
  requireSignature: boolean;
  approvedSources?: ReadonlySet<string>;
}

export const APPROVED_FEED_SOURCES: ReadonlySet<string> = new Set([
  'auvyq-threat-intel',
  'verified-feed',
  'urlhaus-curated',
  'phishing-database-mit',
  'openphish-curated'
]);

export const DEFAULT_FEED_POLICY: FeedPolicy = {
  maxEntries: 50_000,
  maxEntryAgeDays: 90,
  maxRejectedFraction: 0.3,
  requireSignature: true,
  approvedSources: APPROVED_FEED_SOURCES
};

export interface FeedValidation {
  ok: boolean;
  errors: string[];
  accepted: string[];
  rejected: Array<{ domain: string; reason: string }>;
}

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const PROTECTED: ReadonlySet<string> = new Set((topDomains as string[]).map((d) => registrableDomain(normalizeHostname(d))));
const EXECUTABLE_PAYLOAD_RE = /(<script|javascript:|data:text\/html|eval\s*\(|new\s+Function\s*\()/i;

function containsExecutableMarkup(value: unknown): boolean {
  return typeof value === 'string' && EXECUTABLE_PAYLOAD_RE.test(value);
}

export function isValidFeedDomain(raw: string): { ok: boolean; domain: string; reason?: string } {
  if (typeof raw !== 'string') return { ok: false, domain: '', reason: 'not-a-string' };
  const domain = normalizeHostname(raw.trim());
  if (domain.length === 0 || domain.length > 253) return { ok: false, domain, reason: 'bad-length' };
  if (/^\d+\.\d+\.\d+\.\d+$/.test(domain) || domain.includes(':')) return { ok: false, domain, reason: 'ip-literal' };
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return { ok: false, domain, reason: 'bad-syntax' };
  if (PROTECTED.has(registrableDomain(domain))) return { ok: false, domain, reason: 'protected-popular-domain' };
  return { ok: true, domain };
}

export function validateThreatFeed(
  payload: unknown,
  current: ThreatFeedSnapshot | null,
  now: Date,
  policy: FeedPolicy = DEFAULT_FEED_POLICY
): FeedValidation {
  const errors: string[] = [];
  const rejected: Array<{ domain: string; reason: string }> = [];
  const fail = (msg: string): FeedValidation => ({ ok: false, errors: [...errors, msg], accepted: [], rejected });

  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return fail('payload is not an object');
  const p = payload as Partial<ThreatFeedPayload>;
  if (p.schema !== 1) return fail('unsupported schema');
  if (typeof p.source !== 'string' || p.source.trim().length === 0 || p.source.length > 128) return fail('missing or invalid feed source');
  if (containsExecutableMarkup(p.source)) return fail('executable content rejected in feed source');
  if (policy.approvedSources && !policy.approvedSources.has(p.source.trim())) {
    return fail(`untrusted feed source "${p.source.trim()}" is not in approved allowlist`);
  }
  if (typeof p.version !== 'number' || !Number.isInteger(p.version) || p.version < 1) return fail('invalid version');
  if (current && p.version <= current.version) return fail(`version ${p.version} is not newer than active ${current.version} (rollback protection)`);
  const issued = Date.parse(String(p.issuedAt));
  const expires = Date.parse(String(p.expiresAt));
  if (!Number.isFinite(issued) || !Number.isFinite(expires)) return fail('invalid issuedAt/expiresAt');
  if (issued > now.getTime() + 5 * 60_000) return fail('issuedAt is in the future');
  if (expires <= now.getTime()) return fail('feed expired');
  if (!Array.isArray(p.entries)) return fail('entries missing');
  if (p.entries.length === 0) return fail('feed has no entries');
  if (p.entries.length > policy.maxEntries) return fail(`too many entries (${p.entries.length} > ${policy.maxEntries})`);
  if (policy.requireSignature && (!p.signature || !p.sha256)) return fail('signature required');

  const seen = new Set<string>();
  const accepted: string[] = [];
  const maxAgeMs = policy.maxEntryAgeDays * 86_400_000;
  for (const entry of p.entries) {
    if (containsExecutableMarkup(entry?.domain) || containsExecutableMarkup(entry?.category)) {
      return fail('executable content rejected in feed entries');
    }
    const v = isValidFeedDomain(entry?.domain as string);
    if (!v.ok) {
      rejected.push({ domain: String(entry?.domain).slice(0, 80), reason: v.reason ?? 'invalid' });
      continue;
    }
    const added = Date.parse(String(entry.addedAt));
    if (!Number.isFinite(added)) {
      rejected.push({ domain: v.domain, reason: 'bad-addedAt' });
      continue;
    }
    if (added > now.getTime() + 5 * 60_000) {
      rejected.push({ domain: v.domain, reason: 'future-dated' });
      continue;
    }
    if (now.getTime() - added > maxAgeMs) {
      rejected.push({ domain: v.domain, reason: 'stale-entry' });
      continue;
    }
    if (seen.has(v.domain)) {
      rejected.push({ domain: v.domain, reason: 'duplicate' });
      continue;
    }
    seen.add(v.domain);
    accepted.push(v.domain);
  }
  if (rejected.length / p.entries.length > policy.maxRejectedFraction) {
    return { ok: false, errors: [`too many invalid entries (${rejected.length}/${p.entries.length})`], accepted: [], rejected };
  }
  if (accepted.length === 0) return fail('no valid entries');
  return { ok: true, errors, accepted, rejected };
}

export async function feedDigest(payload: ThreatFeedPayload): Promise<string> {
  const canonical = JSON.stringify([payload.version, payload.source, payload.issuedAt, payload.expiresAt, payload.entries.map((e) => [e.domain, e.addedAt])]);
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface UpdateOutcome {
  active: ThreatFeedSnapshot;
  applied: boolean;
  rolledBack: boolean;
  reason: string;
}

/**
 * Applies a feed update atomically. On ANY failure the current snapshot is returned unchanged.
 * `signingKey` is a public verification key only.
 */
export async function applyThreatFeedUpdate(
  current: ThreatFeedSnapshot,
  payload: unknown,
  now: Date,
  options: { policy?: FeedPolicy; signingKey?: JsonWebKey } = {}
): Promise<UpdateOutcome> {
  const policy = options.policy ?? DEFAULT_FEED_POLICY;
  const keep = (reason: string): UpdateOutcome => ({ active: current, applied: false, rolledBack: true, reason });
  const result = validateThreatFeed(payload, current, now, policy);
  if (!result.ok) return keep(result.errors.join('; '));
  const feed = payload as ThreatFeedPayload;
  if (policy.requireSignature) {
    const digest = await feedDigest(feed);
    if (digest !== feed.sha256) return keep('sha256 mismatch');
    const good = await verifySignature(signatureMessage('threat-feed', String(feed.version), digest), feed.signature as string, options.signingKey);
    if (!good) return keep('signature verification failed');
  }
  return {
    active: { version: feed.version, source: feed.source, issuedAt: feed.issuedAt, expiresAt: feed.expiresAt, domains: result.accepted },
    applied: true,
    rolledBack: false,
    reason: 'applied'
  };
}
