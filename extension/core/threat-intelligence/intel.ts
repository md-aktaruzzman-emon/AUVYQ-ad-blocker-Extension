/*
 * AUVYQ Verified Threat Intelligence Engine.
 * Local-first, zero-telemetry threat lookup against bundled baseline indicators
 * and signed, schema/freshness-validated dynamic threat feeds stored locally.
 * No remote code execution.
 */
import maliciousData from '../../data/malicious-domains.json';
import { STORAGE_KEYS } from '../storage/schema.js';
import { normalizeHostname, registrableDomain } from '../domain/normalize.js';
import {
  applyThreatFeedUpdate,
  isValidFeedDomain,
  type FeedPolicy,
  type ThreatFeedSnapshot,
  type UpdateOutcome
} from './feed-validator.js';

export interface ThreatIntelResult {
  isKnownMalicious: boolean;
  source?: string;
  category?: 'malware' | 'phishing' | 'scam' | 'credential_harvesting';
  confidence: number;
  matchedDomain?: string;
}

const BASELINE_DOMAINS_SET: ReadonlySet<string> = new Set(
  Array.isArray(maliciousData?.domains)
    ? maliciousData.domains.map((d: string) => normalizeHostname(d)).filter((d: string) => d.length > 0)
    : []
);

let activeDynamicFeed: ThreatFeedSnapshot | null = null;
const DYNAMIC_DOMAINS_SET = new Set<string>();

export const THREAT_FEED_METADATA = {
  version: maliciousData?.version ?? 'unknown',
  source: maliciousData?.source ?? 'Local Verified Threat Intelligence',
  updatedAt: maliciousData?.updatedAt ?? 'unknown',
  totalCount: BASELINE_DOMAINS_SET.size
};

export function getThreatFeedMetadata(): {
  version: string;
  source: string;
  updatedAt: string;
  expiresAt: string | null;
  baselineCount: number;
  dynamicCount: number;
  totalCount: number;
} {
  const combined = new Set<string>(BASELINE_DOMAINS_SET);
  for (const d of DYNAMIC_DOMAINS_SET) combined.add(d);
  return {
    version: activeDynamicFeed ? String(activeDynamicFeed.version) : THREAT_FEED_METADATA.version,
    source: activeDynamicFeed ? activeDynamicFeed.source : THREAT_FEED_METADATA.source,
    updatedAt: activeDynamicFeed ? activeDynamicFeed.issuedAt : THREAT_FEED_METADATA.updatedAt,
    expiresAt: activeDynamicFeed ? activeDynamicFeed.expiresAt : null,
    baselineCount: BASELINE_DOMAINS_SET.size,
    dynamicCount: DYNAMIC_DOMAINS_SET.size,
    totalCount: combined.size
  };
}

export function getCurrentThreatFeedSnapshot(): ThreatFeedSnapshot {
  if (activeDynamicFeed !== null) return activeDynamicFeed;
  return {
    version: 0,
    source: THREAT_FEED_METADATA.source,
    issuedAt: '2026-11-01T00:00:00Z',
    expiresAt: '2099-01-01T00:00:00Z',
    domains: [...BASELINE_DOMAINS_SET]
  };
}

function applySnapshotInMemory(snapshot: ThreatFeedSnapshot): void {
  activeDynamicFeed = snapshot;
  DYNAMIC_DOMAINS_SET.clear();
  for (const raw of snapshot.domains) {
    const norm = normalizeHostname(raw);
    if (norm.length > 0) DYNAMIC_DOMAINS_SET.add(norm);
  }
}

export function resetThreatFeedForTesting(): void {
  activeDynamicFeed = null;
  DYNAMIC_DOMAINS_SET.clear();
}

/**
 * Validates and atomically activates an untrusted external threat feed payload.
 * Preserves the last-known-good snapshot and rolls back on any failure.
 */
export async function installVerifiedThreatFeed(
  payload: unknown,
  options: { policy?: FeedPolicy; signingKey?: JsonWebKey; now?: Date; persist?: boolean } = {}
): Promise<UpdateOutcome> {
  const now = options.now ?? new Date();
  const current = getCurrentThreatFeedSnapshot();
  const outcome = await applyThreatFeedUpdate(current, payload, now, {
    policy: options.policy,
    signingKey: options.signingKey
  });
  if (!outcome.applied) {
    return outcome;
  }
  applySnapshotInMemory(outcome.active);
  if (options.persist !== false && typeof chrome !== 'undefined' && chrome.storage?.local?.set) {
    await chrome.storage.local.set({ [STORAGE_KEYS.threatFeed]: outcome.active }).catch(() => undefined);
  }
  return outcome;
}

/** Hydrates any previously verified persisted threat feed from chrome.storage.local, discarding stale/corrupt records. */
export async function hydrateThreatFeedFromStorage(now = new Date()): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local?.get) return false;
  try {
    const res = await chrome.storage.local.get(STORAGE_KEYS.threatFeed);
    const raw = res?.[STORAGE_KEYS.threatFeed] as Partial<ThreatFeedSnapshot> | undefined;
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.domains)) return false;
    if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) return false;
    if (typeof raw.source !== 'string' || typeof raw.issuedAt !== 'string' || typeof raw.expiresAt !== 'string') return false;

    const expiresMs = Date.parse(raw.expiresAt);
    if (!Number.isFinite(expiresMs) || expiresMs <= now.getTime()) {
      await chrome.storage.local.remove?.(STORAGE_KEYS.threatFeed).catch(() => undefined);
      return false;
    }

    const sanitizedDomains: string[] = [];
    for (const d of raw.domains) {
      const checked = isValidFeedDomain(d);
      if (checked.ok) sanitizedDomains.push(checked.domain);
    }
    if (sanitizedDomains.length === 0) return false;

    applySnapshotInMemory({
      version: raw.version,
      source: raw.source,
      issuedAt: raw.issuedAt,
      expiresAt: raw.expiresAt,
      domains: sanitizedDomains
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks a hostname against verified threat intelligence (dynamic signed feed + bundled baseline).
 * Evaluates exact hostname and registrable base domain.
 * O(1) lookup with zero external network requests.
 */
export function checkMaliciousIntelligence(hostname: string): ThreatIntelResult {
  const norm = normalizeHostname(hostname);
  if (norm.length === 0) {
    return { isKnownMalicious: false, confidence: 0 };
  }

  const base = registrableDomain(norm);

  // 1. Check verified signed dynamic threat feed first when active
  if (DYNAMIC_DOMAINS_SET.has(norm)) {
    return {
      isKnownMalicious: true,
      source: activeDynamicFeed?.source ?? THREAT_FEED_METADATA.source,
      category: 'phishing',
      confidence: 0.98,
      matchedDomain: norm
    };
  }
  if (base.length > 0 && DYNAMIC_DOMAINS_SET.has(base)) {
    return {
      isKnownMalicious: true,
      source: activeDynamicFeed?.source ?? THREAT_FEED_METADATA.source,
      category: 'phishing',
      confidence: 0.98,
      matchedDomain: base
    };
  }

  // 2. Fall back to verified bundled static baseline
  if (BASELINE_DOMAINS_SET.has(norm)) {
    return {
      isKnownMalicious: true,
      source: THREAT_FEED_METADATA.source,
      category: 'phishing',
      confidence: 0.98,
      matchedDomain: norm
    };
  }
  if (base.length > 0 && BASELINE_DOMAINS_SET.has(base)) {
    return {
      isKnownMalicious: true,
      source: THREAT_FEED_METADATA.source,
      category: 'phishing',
      confidence: 0.98,
      matchedDomain: base
    };
  }

  return { isKnownMalicious: false, confidence: 0 };
}
