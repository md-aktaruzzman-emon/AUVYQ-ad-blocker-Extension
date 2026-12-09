/*
 * Signed update channel.
 * fetch metadata -> validate schema -> verify ECDSA P-256 signature -> verify SHA-256 hashes
 *   -> check version monotonicity -> stage -> compile/validate -> activate atomically.
 * On ANY failure the previous valid pack is kept and the update is rejected.
 * Remote artifacts are DATA ONLY: list text is parsed/compiled, never executed.
 */
import type { UpdateMetadata, UpdateState } from '../../types/schemas.js';
import { validateUpdateMetadata } from '../validation/schemas.js';
import { sha256Hex } from '../crypto/vault.js';
import { parseFilterListWithStats } from '../rule-parser/parser.js';
import { compileRulesDetailed } from '../rule-compiler/compiler.js';
import { installVerifiedThreatFeed } from '../threat-intelligence/intel.js';
import { validateTrustedUpdateUrl, DEFAULT_UPDATE_CONFIG } from './config.js';
import {
  stageCandidateInIdb,
  clearStagedFromIdb,
  type UpdateTransactionJournal,
  type UpdateFailureCategory
} from './journal.js';
import {
  verifyRootRotation,
  verifyTimestampMetadata,
  verifySnapshotMetadata,
  verifyTargetsMetadata,
  verifyTargetBytes,
  validateTufTargetName,
  TufVerificationError,
  type TufMetadataEnvelope,
  type TufRootSigned,
  type TufTimestampSigned,
  type TufSnapshotSigned,
  type TufTargetsSigned,
  type TufTrustedState
} from './tuf.js';

/**
 * ECDSA P-256 Public Verification Key.
 *
 * CRITICAL SECURITY ARCHITECTURE:
 * This structure holds strictly PUBLIC verification parameters (x, y coordinates on curve P-256).
 * It contains NO private signing material (the 'd' parameter is strictly omitted).
 * Client extensions only perform signature verification via crypto.subtle.verify().
 * The private signing key is held strictly offline in secure storage.
 */
export const DEV_VERIFY_KEY_JWK = {
  crv: 'P-256',
  ext: true,
  key_ops: ['verify'],
  kty: 'EC',
  x: 'K2hKGuIXDdm-9JMKrvGHXIa9yc4Py8PFGhMScfBWmbk',
  y: 'cCzTHgf3BxaSkGZ9myF6ZBIOSKkYy2pXT2N3HxQGm88'
} as const;

export const PROD_VERIFY_KEY_JWK = DEV_VERIFY_KEY_JWK;

export interface FetchLike {
  (url: string, init?: {
    signal?: AbortSignal;
    headers?: Record<string, string>;
    credentials?: RequestCredentials;
    referrerPolicy?: ReferrerPolicy;
  }): Promise<Response>;
}

export interface UpdateStage {
  compileAndActivate(packText: string, listId: string): Promise<{ activated: boolean; error?: string }>;
  activateCosmeticPack?: (cosmetic: { version: string; ads: string[]; annoyances: string[] }) => Promise<{ activated: boolean; error?: string }>;
  rollback?: () => Promise<{ restored: boolean; error?: string }>;
}

export interface UpdateOutcome {
  ok: boolean;
  stage: 'metadata' | 'signature' | 'download' | 'hash' | 'version' | 'not-modified' | 'compile' | 'activate' | 'network';
  error?: string;
  appliedVersion?: string;
  etag?: string;
  lastModified?: string;
  packagesUpdated?: number;
}

const MAX_METADATA_BYTES = 256 * 1024;
const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function validateListPayload(payloadText: string): { ok: true } | { ok: false; error: string } {
  if (typeof payloadText !== 'string' || payloadText.trim().length === 0) {
    return { ok: false, error: 'payload is empty' };
  }
  if (utf8ByteLength(payloadText) > MAX_PAYLOAD_BYTES) {
    return { ok: false, error: 'payload too large' };
  }
  const head = payloadText.slice(0, 512).trimStart().toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
    return { ok: false, error: 'unexpected HTML response instead of filter list' };
  }
  if (payloadText.includes('\u0000')) {
    return { ok: false, error: 'binary null byte detected in filter payload' };
  }
  return { ok: true };
}

function versionCompare(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10));
  const pb = b.split('.').map((n) => Number.parseInt(n, 10));
  for (let i = 0; i < 3; i++) {
    const va = Number.isFinite(pa[i]) ? pa[i] : 0;
    const vb = Number.isFinite(pb[i]) ? pb[i] : 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

export async function importVerifyKey(customKey?: JsonWebKey): Promise<CryptoKey> {
  const keyToImport = customKey ?? (DEV_VERIFY_KEY_JWK as unknown as JsonWebKey);
  return crypto.subtle.importKey('jwk', keyToImport, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
}

/** Converts ASN.1 DER ECDSA signature into IEEE P1363 raw 64-byte format if needed */
export function derToRawSignature(sig: Uint8Array): Uint8Array {
  if (sig.length === 64) return sig;
  if (sig[0] !== 0x30) return sig;
  try {
    let offset = 2;
    if (sig[1] & 0x80) offset += (sig[1] & 0x7f);
    if (sig[offset] !== 0x02) return sig;
    const rLen = sig[offset + 1];
    let r = sig.subarray(offset + 2, offset + 2 + rLen);
    offset += 2 + rLen;
    if (sig[offset] !== 0x02) return sig;
    const sLen = sig[offset + 1];
    let s = sig.subarray(offset + 2, offset + 2 + sLen);
    if (r.length === 33 && r[0] === 0) r = r.subarray(1);
    if (s.length === 33 && s[0] === 0) s = s.subarray(1);
    const raw = new Uint8Array(64);
    raw.set(r, 32 - r.length);
    raw.set(s, 64 - s.length);
    return raw;
  } catch {
    return sig;
  }
}

export async function verifySignature(messageUtf8: string, signatureBase64: string, customKey?: JsonWebKey): Promise<boolean> {
  try {
    const key = await importVerifyKey(customKey);
    const rawBytes = Uint8Array.from(atob(signatureBase64), (c) => c.charCodeAt(0));
    const signature = derToRawSignature(rawBytes);
    return crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      signature as unknown as BufferSource,
      new TextEncoder().encode(messageUtf8) as unknown as BufferSource
    );
  } catch {
    return false;
  }
}

export function signatureMessage(pkgId: string, version: string, sha256: string): string {
  return `auvyq-update:${pkgId}:${version}:${sha256}`;
}

const FETCH_TIMEOUT_MS = 20000;

async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  headers?: Record<string, string>
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const init: {
      signal?: AbortSignal;
      headers?: Record<string, string>;
      credentials?: RequestCredentials;
      referrerPolicy?: ReferrerPolicy;
    } = {
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer'
    };
    if (headers && Object.keys(headers).length > 0) {
      init.headers = headers;
    }
    return await fetchImpl(url, init);
  } finally {
    clearTimeout(timer);
  }
}

export interface UpdateDeps {
  fetchImpl?: FetchLike;
  currentVersion: string;
  endpoint: string;
  stage: UpdateStage;
  verifyKeyJwk?: JsonWebKey;
  etag?: string;
  lastModified?: string;
}

/** Runs the full staged verification pipeline. Never throws; every failure is a structured UpdateOutcome. */
export async function runUpdateCheck(deps: UpdateDeps): Promise<UpdateOutcome> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  if (deps.endpoint.length === 0) {
    return { ok: false, stage: 'network', error: 'no update endpoint configured' };
  }
  if (!/^https:\/\//i.test(deps.endpoint)) {
    return { ok: false, stage: 'network', error: 'update endpoint must use https' };
  }

  const condHeaders: Record<string, string> = {};
  if (typeof deps.etag === 'string' && deps.etag.length > 0) condHeaders['If-None-Match'] = deps.etag;
  if (typeof deps.lastModified === 'string' && deps.lastModified.length > 0) condHeaders['If-Modified-Since'] = deps.lastModified;

  let metadataText: string;
  let responseEtag: string | undefined = deps.etag;
  let responseLastModified: string | undefined = deps.lastModified;

  try {
    const response = await fetchWithTimeout(fetchImpl, deps.endpoint, condHeaders);
    responseEtag = response.headers?.get?.('etag') ?? responseEtag;
    responseLastModified = response.headers?.get?.('last-modified') ?? responseLastModified;
    if (response.status === 304) {
      return {
        ok: true,
        stage: 'not-modified',
        appliedVersion: deps.currentVersion,
        etag: responseEtag,
        lastModified: responseLastModified,
        packagesUpdated: 0
      };
    }
    if (!response.ok) return { ok: false, stage: 'network', error: `metadata http ${String(response.status)}` };
    const contentLength = Number(response.headers?.get?.('content-length') || '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_METADATA_BYTES) {
      return { ok: false, stage: 'metadata', error: 'metadata content-length exceeds limit' };
    }
    metadataText = await response.text();
  } catch (error) {
    return { ok: false, stage: 'network', error: error instanceof Error ? error.message : 'metadata fetch failed' };
  }
  if (metadataText.trim().length === 0) {
    return { ok: false, stage: 'metadata', error: 'metadata is empty' };
  }
  if (utf8ByteLength(metadataText) > MAX_METADATA_BYTES) {
    return { ok: false, stage: 'metadata', error: 'metadata too large' };
  }

  let metadataJson: unknown;
  try {
    metadataJson = JSON.parse(metadataText);
  } catch {
    return { ok: false, stage: 'metadata', error: 'metadata is not valid JSON' };
  }
  const validated = validateUpdateMetadata(metadataJson);
  if (!validated.ok) return { ok: false, stage: 'metadata', error: validated.error };
  const metadata: UpdateMetadata = validated.value;

  if (versionCompare(metadata.version, deps.currentVersion) <= 0) {
    return {
      ok: true,
      stage: 'version',
      appliedVersion: deps.currentVersion,
      etag: responseEtag,
      lastModified: responseLastModified,
      packagesUpdated: 0
    }; // already up to date
  }

  // Stage 1: Verify all signatures, download payloads, validate SHA-256 hashes, and compile/parse BEFORE activating anything.
  const stagedFilterPacks: Array<{ id: string; payloadText: string }> = [];
  const stagedThreatFeeds: Array<{ feedJson: unknown }> = [];

  for (const pkg of metadata.packages) {
    const message = signatureMessage(pkg.id, metadata.version, pkg.sha256);
    const signatureOk = await verifySignature(message, pkg.signature, deps.verifyKeyJwk);
    if (!signatureOk) return { ok: false, stage: 'signature', error: `signature rejected for ${pkg.id}` };

    let payloadText: string;
    try {
      const response = await fetchWithTimeout(fetchImpl, pkg.url);
      if (!response.ok) return { ok: false, stage: 'download', error: `payload http ${String(response.status)}` };
      const contentLength = Number(response.headers?.get?.('content-length') || '0');
      if (Number.isFinite(contentLength) && contentLength > MAX_PAYLOAD_BYTES) {
        return { ok: false, stage: 'download', error: 'payload content-length exceeds limit' };
      }
      payloadText = await response.text();
    } catch (error) {
      return { ok: false, stage: 'download', error: error instanceof Error ? error.message : 'payload fetch failed' };
    }
    const payloadCheck = validateListPayload(payloadText);
    if (!payloadCheck.ok) {
      return { ok: false, stage: 'download', error: `${pkg.id}: ${payloadCheck.error}` };
    }
    const hash = await sha256Hex(new TextEncoder().encode(payloadText));
    if (hash !== pkg.sha256) return { ok: false, stage: 'hash', error: `hash mismatch for ${pkg.id}` };

    if (pkg.id === 'threat-feed') {
      let feedJson: unknown;
      try {
        feedJson = JSON.parse(payloadText);
      } catch {
        return { ok: false, stage: 'compile', error: 'malformed threat-feed JSON' };
      }
      stagedThreatFeeds.push({ feedJson });
      continue;
    }

    const parsed = parseFilterListWithStats(payloadText, pkg.id);
    const compiled = compileRulesDetailed(parsed.rules);
    if (compiled.pack.stats.rulesCompiled === 0) {
      return { ok: false, stage: 'compile', error: 'compiled pack is empty' };
    }
    stagedFilterPacks.push({ id: pkg.id, payloadText });
  }

  // Stage 2: Atomic / transactional activation with rollback if any activation fails.
  for (const feed of stagedThreatFeeds) {
    const feedOutcome = await installVerifiedThreatFeed(feed.feedJson, { signingKey: deps.verifyKeyJwk });
    if (!feedOutcome.applied) {
      return { ok: false, stage: 'activate', error: feedOutcome.reason };
    }
  }

  for (const staged of stagedFilterPacks) {
    const activation = await deps.stage.compileAndActivate(staged.payloadText, staged.id);
    if (!activation.activated) {
      if (deps.stage.rollback) {
        await deps.stage.rollback().catch(() => undefined);
      }
      return { ok: false, stage: 'activate', error: activation.error ?? 'activation failed' };
    }
  }

  return {
    ok: true,
    stage: 'activate',
    appliedVersion: metadata.version,
    etag: responseEtag,
    lastModified: responseLastModified,
    packagesUpdated: stagedFilterPacks.length + stagedThreatFeeds.length
  };
}

export function defaultUpdateState(endpoint: string): UpdateState {
  return {
    lastCheck: 0,
    lastAppliedVersion: '0.0.0',
    status: 'up-to-date',
    endpoint
  };
}

export interface TufUpdateDeps {
  baseUrl: string;
  fetchImpl?: FetchLike;
  trustedState: TufTrustedState;
  journal: UpdateTransactionJournal;
  stage: UpdateStage;
  etag?: string;
  lastModified?: string;
  nowMs?: number;
}

export interface TufUpdateOutcome extends UpdateOutcome {
  failureCategory?: UpdateFailureCategory;
  nextTrustedState?: TufTrustedState;
  journal: UpdateTransactionJournal;
}

function mapTufErrorToCategory(err: unknown): UpdateFailureCategory {
  if (err instanceof TufVerificationError) {
    switch (err.code) {
      case 'SIGNATURE_THRESHOLD_NOT_MET':
      case 'ROOT_ROTATION_INVALID':
        return 'SIGNATURE_REJECTED';
      case 'EXPIRED_METADATA':
        return 'EXPIRED_METADATA';
      case 'ROLLBACK_DETECTED':
        return 'ROLLBACK_REJECTED';
      case 'HASH_MISMATCH':
        return 'HASH_MISMATCH';
      case 'SIZE_MISMATCH':
        return 'SIZE_MISMATCH';
      default:
        return 'INVALID_SCHEMA';
    }
  }
  return 'NETWORK_ERROR';
}

async function fetchTrustedBytes(
  fetchImpl: FetchLike,
  url: string,
  baseUrl: string,
  maxBytes: number,
  headers?: Record<string, string>
): Promise<{ status: number; bytes: Uint8Array; etag?: string; lastModified?: string }> {
  const urlCheck = validateTrustedUpdateUrl(url, baseUrl);
  if (!urlCheck.ok || !urlCheck.normalizedUrl) {
    throw new TufVerificationError('INVALID_SCHEMA', urlCheck.reason ?? 'untrusted URL');
  }
  const response = await fetchWithTimeout(fetchImpl, urlCheck.normalizedUrl, headers);
  if (response.url) {
    const redirectCheck = validateTrustedUpdateUrl(response.url, baseUrl);
    if (!redirectCheck.ok) {
      throw new TufVerificationError('INVALID_SCHEMA', `redirect to untrusted origin: ${redirectCheck.reason ?? ''}`);
    }
  }
  const etag = response.headers?.get?.('etag') ?? undefined;
  const lastModified = response.headers?.get?.('last-modified') ?? undefined;
  if (response.status === 304 || response.status === 404) {
    return { status: response.status, bytes: new Uint8Array(0), etag, lastModified };
  }
  if (!response.ok) {
    throw new Error(`HTTP ${String(response.status)}`);
  }
  const contentLength = Number(response.headers?.get?.('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new TufVerificationError('SIZE_MISMATCH', `content-length ${contentLength} exceeds ${maxBytes}`);
  }
  const buf = new Uint8Array(await response.arrayBuffer());
  if (buf.byteLength > maxBytes) {
    throw new TufVerificationError('SIZE_MISMATCH', `body ${buf.byteLength} exceeds ${maxBytes}`);
  }
  return { status: response.status, bytes: buf, etag, lastModified };
}

/**
 * Executes a full TUF 1.0.37 client update workflow:
 * 1. Sequential root rotation check (N+1.root.json)
 * 2. Timestamp -> Snapshot -> Targets verification (expiry, threshold, anti-rollback, hash/size)
 * 3. Changed target download + SHA-256/size verification + parse/compile validation
 * 4. Staging & transactional activation with last-known-good rollback on failure.
 */
export async function runTufUpdateCheck(deps: TufUpdateDeps): Promise<TufUpdateOutcome> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const baseNorm = deps.baseUrl.endsWith('/') ? deps.baseUrl : `${deps.baseUrl}/`;
  const journal: UpdateTransactionJournal = {
    ...deps.journal,
    artifactHashes: { ...deps.journal.artifactHashes },
    state: 'CHECKING',
    failureCategory: null,
    lastError: null,
    updatedAt: nowMs
  };

  if (!deps.baseUrl || !/^https:\/\//i.test(deps.baseUrl)) {
    journal.state = 'IDLE';
    journal.failureCategory = 'NOT_CONFIGURED';
    return { ok: false, stage: 'network', error: 'no trusted HTTPS repository configured', failureCategory: 'NOT_CONFIGURED', journal };
  }

  let currentRoot = deps.trustedState.root;
  try {
    // 1. Sequential root rotation (max 16 hops per check)
    for (let hop = 0; hop < 16; hop++) {
      const nextVer = currentRoot.signed.version + 1;
      const rootUrl = new URL(`${nextVer}.root.json`, baseNorm).href;
      const res = await fetchTrustedBytes(fetchImpl, rootUrl, baseNorm, DEFAULT_UPDATE_CONFIG.maxMetadataBytes);
      if (res.status === 404) break;
      const nextRoot = JSON.parse(new TextDecoder().decode(res.bytes)) as TufMetadataEnvelope<TufRootSigned>;
      currentRoot = await verifyRootRotation(currentRoot, nextRoot, nowMs);
    }

    // 2. Timestamp (with conditional headers)
    const condHeaders: Record<string, string> = {};
    if (deps.etag) condHeaders['If-None-Match'] = deps.etag;
    if (deps.lastModified) condHeaders['If-Modified-Since'] = deps.lastModified;

    const tsUrl = new URL('timestamp.json', baseNorm).href;
    const tsRes = await fetchTrustedBytes(fetchImpl, tsUrl, baseNorm, DEFAULT_UPDATE_CONFIG.maxMetadataBytes, condHeaders);
    if (tsRes.status === 304) {
      journal.state = 'IDLE';
      return {
        ok: true,
        stage: 'not-modified',
        etag: tsRes.etag ?? deps.etag,
        lastModified: tsRes.lastModified ?? deps.lastModified,
        packagesUpdated: 0,
        nextTrustedState: { ...deps.trustedState, root: currentRoot },
        journal
      };
    }
    if (tsRes.status === 404) {
      throw new Error('timestamp.json not found (404)');
    }

    journal.state = 'VERIFYING';
    const tsEnv = JSON.parse(new TextDecoder().decode(tsRes.bytes)) as TufMetadataEnvelope<TufTimestampSigned>;
    const verifiedTs = await verifyTimestampMetadata(
      currentRoot.signed,
      tsEnv,
      deps.trustedState.timestampVersion,
      deps.trustedState.snapshotVersion,
      nowMs
    );

    // 3. Snapshot
    const snapName = currentRoot.signed.consistent_snapshot
      ? `${verifiedTs.snapshot_meta.version}.snapshot.json`
      : 'snapshot.json';
    const snapRes = await fetchTrustedBytes(
      fetchImpl,
      new URL(snapName, baseNorm).href,
      baseNorm,
      DEFAULT_UPDATE_CONFIG.maxMetadataBytes
    );
    if (snapRes.status === 404) throw new Error(`${snapName} not found`);
    const snapEnv = JSON.parse(new TextDecoder().decode(snapRes.bytes)) as TufMetadataEnvelope<TufSnapshotSigned>;
    const verifiedSnap = await verifySnapshotMetadata(
      currentRoot.signed,
      snapEnv,
      snapRes.bytes,
      verifiedTs.snapshot_meta,
      deps.trustedState.snapshotMetaVersions,
      nowMs
    );

    // 4. Targets
    const targetsMeta = verifiedSnap.meta['targets.json'];
    const targetsName = currentRoot.signed.consistent_snapshot && targetsMeta
      ? `${targetsMeta.version}.targets.json`
      : 'targets.json';
    const targetsRes = await fetchTrustedBytes(
      fetchImpl,
      new URL(targetsName, baseNorm).href,
      baseNorm,
      DEFAULT_UPDATE_CONFIG.maxMetadataBytes
    );
    if (targetsRes.status === 404) throw new Error(`${targetsName} not found`);
    const targetsEnv = JSON.parse(new TextDecoder().decode(targetsRes.bytes)) as TufMetadataEnvelope<TufTargetsSigned>;
    const verifiedTargets = await verifyTargetsMetadata(
      currentRoot.signed,
      targetsEnv,
      targetsRes.bytes,
      verifiedSnap,
      deps.trustedState.targetsVersion,
      nowMs
    );

    // 5. Download & validate changed targets
    journal.state = 'DOWNLOADING';
    const targetsBasePath = new URL('targets/', baseNorm).pathname;
    const stagedPacks: Array<{ id: string; targetName: string; payloadText: string; sha256: string; version: string }> = [];
    const stagedCosmetics: Array<{ targetName: string; sha256: string; version: string; ads: string[]; annoyances: string[] }> = [];

    for (const [targetName, entry] of Object.entries(verifiedTargets.targets)) {
      validateTufTargetName(targetName);
      if (journal.artifactHashes[targetName] === entry.hashes.sha256) {
        continue; // Target unchanged
      }
      const remoteName = currentRoot.signed.consistent_snapshot
        ? `targets/${entry.hashes.sha256}.${targetName}`
        : `targets/${targetName}`;
      const resolvedTargetUrl = new URL(remoteName, baseNorm);
      if (!resolvedTargetUrl.pathname.startsWith(targetsBasePath)) {
        throw new TufVerificationError('INVALID_SCHEMA', `Target path escapes targets/: ${targetName}`);
      }
      const targetRes = await fetchTrustedBytes(
        fetchImpl,
        resolvedTargetUrl.href,
        baseNorm,
        DEFAULT_UPDATE_CONFIG.maxTargetBytes
      );
      if (targetRes.status === 404) throw new Error(`target ${remoteName} not found`);
      await verifyTargetBytes(targetRes.bytes, entry, targetName);

      const payloadText = new TextDecoder('utf-8', { fatal: true }).decode(targetRes.bytes);
      journal.state = 'VALIDATING';
      const version = typeof entry.custom?.version === 'string'
        ? entry.custom.version
        : String(verifiedTargets.version);

      if (targetName === 'cosmetic-generic.json' || entry.custom?.packId === 'cosmetic-generic') {
        let parsedCosmetic: unknown;
        try {
          parsedCosmetic = JSON.parse(payloadText);
        } catch {
          throw new TufVerificationError('INVALID_SCHEMA', `${targetName}: invalid JSON`);
        }
        if (
          !parsedCosmetic ||
          typeof parsedCosmetic !== 'object' ||
          (parsedCosmetic as Record<string, unknown>)['schemaVersion'] !== 1 ||
          !Array.isArray((parsedCosmetic as Record<string, unknown>)['ads']) ||
          !Array.isArray((parsedCosmetic as Record<string, unknown>)['annoyances'])
        ) {
          throw new TufVerificationError('INVALID_SCHEMA', `${targetName}: invalid cosmetic schema`);
        }
        const cosObj = parsedCosmetic as { ads: unknown[]; annoyances: unknown[] };
        const ads = cosObj.ads.filter((s): s is string => typeof s === 'string' && s.length > 0 && !s.includes('<') && !s.includes('\u0000'));
        const annoyances = cosObj.annoyances.filter((s): s is string => typeof s === 'string' && s.length > 0 && !s.includes('<') && !s.includes('\u0000'));
        stagedCosmetics.push({ targetName, sha256: entry.hashes.sha256, version, ads, annoyances });
        continue;
      }

      const check = validateListPayload(payloadText);
      if (!check.ok) {
        throw new TufVerificationError('INVALID_SCHEMA', `${targetName}: ${check.error}`);
      }
      const packId = typeof entry.custom?.packId === 'string' ? entry.custom.packId : targetName;
      const parsed = parseFilterListWithStats(payloadText, packId);
      const compiled = compileRulesDetailed(parsed.rules);
      if (compiled.pack.stats.rulesCompiled === 0) {
        throw new TufVerificationError('INVALID_SCHEMA', `${targetName}: compiled pack is empty`);
      }
      stagedPacks.push({ id: packId, targetName, payloadText, sha256: entry.hashes.sha256, version });
    }

    const generationId = `gen-tuf-${verifiedTargets.version}`;
    journal.state = 'STAGING';
    journal.stagingGenerationId = generationId;
    await stageCandidateInIdb(generationId, {
      packs: stagedPacks.map((p) => ({ id: p.id, sha256: p.sha256, version: p.version })),
      cosmetics: stagedCosmetics.map((c) => ({ targetName: c.targetName, sha256: c.sha256, version: c.version }))
    });

    // 6. Transactional activation
    journal.state = 'ACTIVATING';
    let appliedVersion = deps.trustedState.targetsVersion.toString();
    for (const staged of stagedPacks) {
      const activation = await deps.stage.compileAndActivate(staged.payloadText, staged.id);
      if (!activation.activated) {
        if (deps.stage.rollback) {
          await deps.stage.rollback().catch(() => undefined);
        }
        await clearStagedFromIdb(generationId);
        journal.state = 'IDLE';
        journal.failureCategory = 'ACTIVATION_FAILED';
        journal.lastError = activation.error ?? 'activation failed';
        return {
          ok: false,
          stage: 'activate',
          error: journal.lastError,
          failureCategory: 'ACTIVATION_FAILED',
          journal
        };
      }
      journal.artifactHashes[staged.targetName] = staged.sha256;
      appliedVersion = staged.version;
    }

    for (const cos of stagedCosmetics) {
      if (deps.stage.activateCosmeticPack) {
        const cosRes = await deps.stage.activateCosmeticPack({
          version: cos.version,
          ads: cos.ads,
          annoyances: cos.annoyances
        });
        if (!cosRes.activated) {
          if (deps.stage.rollback) {
            await deps.stage.rollback().catch(() => undefined);
          }
          await clearStagedFromIdb(generationId);
          journal.state = 'IDLE';
          journal.failureCategory = 'ACTIVATION_FAILED';
          journal.lastError = cosRes.error ?? 'cosmetic activation failed';
          return {
            ok: false,
            stage: 'activate',
            error: journal.lastError,
            failureCategory: 'ACTIVATION_FAILED',
            journal
          };
        }
      }
      journal.artifactHashes[cos.targetName] = cos.sha256;
      appliedVersion = cos.version;
    }

    const nextSnapshotMetaVersions: Record<string, number> = {};
    for (const [k, v] of Object.entries(verifiedSnap.meta)) {
      nextSnapshotMetaVersions[k] = v.version;
    }
    const nextTrustedState: TufTrustedState = {
      root: currentRoot,
      timestampVersion: verifiedTs.version,
      snapshotVersion: verifiedSnap.version,
      snapshotMetaVersions: nextSnapshotMetaVersions,
      targetsVersion: verifiedTargets.version
    };

    journal.state = 'COMMITTED';
    journal.lastGoodGenerationId = journal.activeGenerationId;
    journal.activeGenerationId = generationId;
    journal.stagingGenerationId = null;

    return {
      ok: true,
      stage: (stagedPacks.length + stagedCosmetics.length) > 0 ? 'activate' : 'version',
      appliedVersion,
      etag: tsRes.etag ?? deps.etag,
      lastModified: tsRes.lastModified ?? deps.lastModified,
      packagesUpdated: stagedPacks.length + stagedCosmetics.length,
      nextTrustedState,
      journal
    };
  } catch (error) {
    const category = mapTufErrorToCategory(error);
    const msg = error instanceof Error ? error.message : String(error);
    journal.state = 'IDLE';
    journal.failureCategory = category;
    journal.lastError = msg;
    const stage: UpdateOutcome['stage'] =
      category === 'SIGNATURE_REJECTED' ? 'signature'
        : category === 'HASH_MISMATCH' || category === 'SIZE_MISMATCH' ? 'hash'
          : category === 'ROLLBACK_REJECTED' ? 'version'
            : category === 'NETWORK_ERROR' ? 'network'
              : 'metadata';
    return {
      ok: false,
      stage,
      error: msg,
      failureCategory: category,
      journal
    };
  }
}
