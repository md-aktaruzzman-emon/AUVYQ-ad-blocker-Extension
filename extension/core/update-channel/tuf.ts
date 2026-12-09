/*
 * Web Crypto TUF 1.0.37 verification client for MV3 Service Workers.
 *
 * Zero Node.js dependencies (uses globalThis.crypto.subtle + TextEncoder).
 * Implements:
 *   - OLPC / TUF Canonical JSON serialization
 *   - TUF keyid derivation (sha256 of canonical key JSON)
 *   - ECDSA P-256 (ecdsa-sha2-nistp256) & Ed25519 signature verification
 *   - Threshold signature verification with unique-keyid enforcement
 *   - Sequential root rotation (v+1 verified by old & new root thresholds)
 *   - Timestamp, Snapshot, and Targets verification with expiry, anti-rollback,
 *     freeze-attack, mix-and-match, and target hash/length checks.
 */
import { sha256Hex } from '../crypto/vault.js';
import { derToRawSignature } from './channel.js';

export type TufRoleName = 'root' | 'timestamp' | 'snapshot' | 'targets';

export interface TufKey {
  keytype: 'ecdsa' | 'ed25519';
  scheme: 'ecdsa-sha2-nistp256' | 'ed25519';
  keyval: {
    public: JsonWebKey | string;
  };
}

export interface TufRoleDef {
  keyids: string[];
  threshold: number;
}

export interface TufSignature {
  keyid: string;
  sig: string; // hex or base64
}

export interface TufSignedBase {
  _type: TufRoleName;
  spec_version: string;
  version: number;
  expires: string;
}

export interface TufRootSigned extends TufSignedBase {
  _type: 'root';
  consistent_snapshot: boolean;
  keys: Record<string, TufKey>;
  roles: Record<TufRoleName, TufRoleDef>;
}

export interface TufMetaInfo {
  version: number;
  length?: number;
  hashes?: {
    sha256?: string;
    [alg: string]: string | undefined;
  };
}

export interface TufTimestampSigned extends TufSignedBase {
  _type: 'timestamp';
  snapshot_meta: TufMetaInfo;
}

export interface TufSnapshotSigned extends TufSignedBase {
  _type: 'snapshot';
  meta: Record<string, TufMetaInfo>;
}

export interface TufTargetEntry {
  length: number;
  hashes: {
    sha256: string;
    [alg: string]: string | undefined;
  };
  custom?: {
    version?: string;
    packId?: string;
    schemaVersion?: number;
    minChromeVersion?: string;
    [key: string]: unknown;
  };
}

export interface TufTargetsSigned extends TufSignedBase {
  _type: 'targets';
  targets: Record<string, TufTargetEntry>;
}

export interface TufMetadataEnvelope<T extends TufSignedBase = TufSignedBase> {
  signed: T;
  signatures: TufSignature[];
}

export interface TufTrustedState {
  root: TufMetadataEnvelope<TufRootSigned>;
  timestampVersion: number;
  snapshotVersion: number;
  snapshotMetaVersions: Record<string, number>;
  targetsVersion: number;
}

export type TufErrorCode =
  | 'INVALID_CANONICAL_JSON'
  | 'INVALID_SCHEMA'
  | 'SIGNATURE_THRESHOLD_NOT_MET'
  | 'EXPIRED_METADATA'
  | 'ROLLBACK_DETECTED'
  | 'ROOT_ROTATION_INVALID'
  | 'SNAPSHOT_MISMATCH'
  | 'TARGETS_MISMATCH'
  | 'HASH_MISMATCH'
  | 'SIZE_MISMATCH';

export class TufVerificationError extends Error {
  readonly code: TufErrorCode;
  constructor(code: TufErrorCode, message: string) {
    super(message);
    this.name = 'TufVerificationError';
    this.code = code;
  }
}

/**
 * Deterministic Canonical JSON serializer per TUF / OLPC specification.
 * Rejects non-finite numbers, undefined values, and unsupported types.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TufVerificationError('INVALID_CANONICAL_JSON', 'Non-finite number in canonical JSON');
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const val = obj[key];
      if (val === undefined) {
        throw new TufVerificationError('INVALID_CANONICAL_JSON', `Undefined property "${key}" in canonical JSON`);
      }
      parts.push(`${JSON.stringify(key)}:${canonicalJson(val)}`);
    }
    return `{${parts.join(',')}}`;
  }
  throw new TufVerificationError('INVALID_CANONICAL_JSON', `Unsupported type "${typeof value}" in canonical JSON`);
}

/** Computes TUF keyid = SHA-256 hex of the canonical key JSON. */
export async function computeTufKeyId(key: TufKey): Promise<string> {
  return sha256Hex(new TextEncoder().encode(canonicalJson(key)));
}

function decodeSignatureBytes(sig: string): Uint8Array | null {
  if (typeof sig !== 'string' || sig.length === 0) return null;
  // Hex string (even length, hex chars only)
  if (/^[0-9a-f]+$/i.test(sig) && sig.length % 2 === 0) {
    const bytes = new Uint8Array(sig.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Number.parseInt(sig.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  }
  // Base64 fallback
  try {
    return Uint8Array.from(atob(sig), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function verifyRoleSignature(
  key: TufKey,
  payloadBytes: Uint8Array,
  sigStr: string
): Promise<boolean> {
  const sigBytes = decodeSignatureBytes(sigStr);
  if (!sigBytes) return false;

  try {
    if (key.keytype === 'ecdsa' && key.scheme === 'ecdsa-sha2-nistp256') {
      const pub = key.keyval.public;
      if (!pub || typeof pub !== 'object' || 'd' in pub) return false;
      const cryptoKey = await crypto.subtle.importKey(
        'jwk',
        { ...pub, key_ops: ['verify'], ext: true },
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );
      const rawSig = derToRawSignature(sigBytes);
      return await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        cryptoKey,
        rawSig as unknown as BufferSource,
        payloadBytes as unknown as BufferSource
      );
    }

    if (key.keytype === 'ed25519' && key.scheme === 'ed25519') {
      const pub = key.keyval.public;
      if (!pub || typeof pub !== 'object' || 'd' in pub) return false;
      const cryptoKey = await crypto.subtle.importKey(
        'jwk',
        { ...pub, key_ops: ['verify'], ext: true },
        { name: 'Ed25519' },
        false,
        ['verify']
      );
      return await crypto.subtle.verify(
        { name: 'Ed25519' },
        cryptoKey,
        sigBytes as unknown as BufferSource,
        payloadBytes as unknown as BufferSource
      );
    }
  } catch {
    return false;
  }
  return false;
}

export function validateTufTargetName(targetName: string): void {
  if (
    typeof targetName !== 'string' ||
    targetName.length === 0 ||
    targetName.length > 256 ||
    targetName.startsWith('/') ||
    targetName.includes('\\') ||
    targetName.includes('..') ||
    targetName.includes('?') ||
    targetName.includes('#') ||
    /[\x00-\x1f\x7f]/.test(targetName)
  ) {
    throw new TufVerificationError('INVALID_SCHEMA', `Unsafe TUF target name rejected: ${String(targetName).slice(0, 64)}`);
  }
}

/**
 * Verifies that `envelope` meets `roleDef.threshold` distinct valid signatures
 * from keys authorized in `keys` and listed in `roleDef.keyids`.
 */
export async function verifyTufThreshold(
  envelope: TufMetadataEnvelope,
  roleDef: TufRoleDef,
  keys: Record<string, TufKey>
): Promise<void> {
  if (!envelope || typeof envelope !== 'object' || !envelope.signed || !Array.isArray(envelope.signatures)) {
    throw new TufVerificationError('INVALID_SCHEMA', 'Malformed TUF metadata envelope');
  }
  if (typeof envelope.signed.spec_version !== 'string' || !/^1\./.test(envelope.signed.spec_version)) {
    throw new TufVerificationError('INVALID_SCHEMA', 'Unsupported TUF spec_version');
  }
  if (!Number.isInteger(envelope.signed.version) || envelope.signed.version < 1) {
    throw new TufVerificationError('INVALID_SCHEMA', 'TUF metadata version must be a positive integer');
  }
  if (!Number.isInteger(roleDef.threshold) || roleDef.threshold < 1) {
    throw new TufVerificationError('INVALID_SCHEMA', 'Invalid TUF role threshold');
  }

  const authorizedKeyIds = new Set(roleDef.keyids);
  const payloadBytes = new TextEncoder().encode(canonicalJson(envelope.signed));
  const verifiedKeyIds = new Set<string>();

  for (const sigEntry of envelope.signatures) {
    if (!sigEntry || typeof sigEntry.keyid !== 'string' || typeof sigEntry.sig !== 'string') continue;
    if (!authorizedKeyIds.has(sigEntry.keyid)) continue;
    if (verifiedKeyIds.has(sigEntry.keyid)) continue; // Duplicate keyid cannot count twice

    const key = keys[sigEntry.keyid];
    if (!key) continue;

    const valid = await verifyRoleSignature(key, payloadBytes, sigEntry.sig);
    if (valid) {
      verifiedKeyIds.add(sigEntry.keyid);
      if (verifiedKeyIds.size >= roleDef.threshold) {
        return;
      }
    }
  }

  throw new TufVerificationError(
    'SIGNATURE_THRESHOLD_NOT_MET',
    `Role ${envelope.signed._type} threshold ${roleDef.threshold} not met (valid unique signatures: ${verifiedKeyIds.size})`
  );
}

export function assertNotExpired(expiresIso: string, nowMs = Date.now(), roleName = 'metadata'): void {
  const parsed = Date.parse(expiresIso);
  if (!Number.isFinite(parsed)) {
    throw new TufVerificationError('INVALID_SCHEMA', `Invalid expires timestamp on ${roleName}`);
  }
  if (parsed <= nowMs) {
    throw new TufVerificationError('EXPIRED_METADATA', `TUF ${roleName} metadata expired at ${expiresIso}`);
  }
}

/**
 * Verifies a sequential root rotation (newRoot.signed.version === prevRoot.signed.version + 1)
 * against BOTH the previous root's keys/threshold and the new root's keys/threshold.
 */
export async function verifyRootRotation(
  prevRoot: TufMetadataEnvelope<TufRootSigned>,
  nextRoot: TufMetadataEnvelope<TufRootSigned>,
  nowMs = Date.now()
): Promise<TufMetadataEnvelope<TufRootSigned>> {
  if (nextRoot.signed?._type !== 'root') {
    throw new TufVerificationError('INVALID_SCHEMA', 'Expected _type "root"');
  }
  const expectedVersion = prevRoot.signed.version + 1;
  if (nextRoot.signed.version !== expectedVersion) {
    throw new TufVerificationError(
      'ROOT_ROTATION_INVALID',
      `Root version must advance sequentially from ${prevRoot.signed.version} to ${expectedVersion}, got ${nextRoot.signed.version}`
    );
  }

  // Verify against previous root's root role
  await verifyTufThreshold(nextRoot, prevRoot.signed.roles.root, prevRoot.signed.keys);
  // Verify against new root's root role
  await verifyTufThreshold(nextRoot, nextRoot.signed.roles.root, nextRoot.signed.keys);
  assertNotExpired(nextRoot.signed.expires, nowMs, 'root');
  return nextRoot;
}

export async function verifyTimestampMetadata(
  trustedRoot: TufRootSigned,
  timestamp: TufMetadataEnvelope<TufTimestampSigned>,
  prevTimestampVersion: number,
  prevSnapshotVersion: number,
  nowMs = Date.now()
): Promise<TufTimestampSigned> {
  if (timestamp.signed?._type !== 'timestamp') {
    throw new TufVerificationError('INVALID_SCHEMA', 'Expected _type "timestamp"');
  }
  await verifyTufThreshold(timestamp, trustedRoot.roles.timestamp, trustedRoot.keys);
  assertNotExpired(timestamp.signed.expires, nowMs, 'timestamp');

  if (!Number.isInteger(timestamp.signed.version) || timestamp.signed.version < prevTimestampVersion) {
    throw new TufVerificationError(
      'ROLLBACK_DETECTED',
      `Timestamp version rollback: ${timestamp.signed.version} < ${prevTimestampVersion}`
    );
  }
  const snapMeta = timestamp.signed.snapshot_meta;
  if (!snapMeta || !Number.isInteger(snapMeta.version) || snapMeta.version < prevSnapshotVersion) {
    throw new TufVerificationError(
      'ROLLBACK_DETECTED',
      `Timestamp snapshot_meta version rollback: ${snapMeta?.version} < ${prevSnapshotVersion}`
    );
  }
  return timestamp.signed;
}

export async function verifySnapshotMetadata(
  trustedRoot: TufRootSigned,
  snapshot: TufMetadataEnvelope<TufSnapshotSigned>,
  snapshotRawBytes: Uint8Array,
  expectedFromTimestamp: TufMetaInfo,
  prevSnapshotMetaVersions: Record<string, number>,
  nowMs = Date.now()
): Promise<TufSnapshotSigned> {
  if (snapshot.signed?._type !== 'snapshot') {
    throw new TufVerificationError('INVALID_SCHEMA', 'Expected _type "snapshot"');
  }
  if (typeof expectedFromTimestamp.length === 'number' && snapshotRawBytes.byteLength !== expectedFromTimestamp.length) {
    throw new TufVerificationError('SIZE_MISMATCH', 'Snapshot byte length mismatch vs timestamp');
  }
  if (expectedFromTimestamp.hashes?.sha256) {
    const actualHash = await sha256Hex(snapshotRawBytes);
    if (actualHash !== expectedFromTimestamp.hashes.sha256) {
      throw new TufVerificationError('HASH_MISMATCH', 'Snapshot SHA-256 mismatch vs timestamp');
    }
  }

  await verifyTufThreshold(snapshot, trustedRoot.roles.snapshot, trustedRoot.keys);
  assertNotExpired(snapshot.signed.expires, nowMs, 'snapshot');

  if (snapshot.signed.version !== expectedFromTimestamp.version) {
    throw new TufVerificationError(
      'SNAPSHOT_MISMATCH',
      `Snapshot version ${snapshot.signed.version} !== timestamp.snapshot_meta.version ${expectedFromTimestamp.version}`
    );
  }

  for (const [roleFile, prevVer] of Object.entries(prevSnapshotMetaVersions)) {
    const nextMeta = snapshot.signed.meta[roleFile];
    if (!nextMeta || nextMeta.version < prevVer) {
      throw new TufVerificationError(
        'ROLLBACK_DETECTED',
        `Snapshot meta "${roleFile}" version rollback: ${nextMeta?.version} < ${prevVer}`
      );
    }
  }

  return snapshot.signed;
}

export async function verifyTargetsMetadata(
  trustedRoot: TufRootSigned,
  targets: TufMetadataEnvelope<TufTargetsSigned>,
  targetsRawBytes: Uint8Array,
  snapshot: TufSnapshotSigned,
  prevTargetsVersion: number,
  nowMs = Date.now()
): Promise<TufTargetsSigned> {
  if (targets.signed?._type !== 'targets') {
    throw new TufVerificationError('INVALID_SCHEMA', 'Expected _type "targets"');
  }
  const expectedMeta = snapshot.meta['targets.json'];
  if (!expectedMeta) {
    throw new TufVerificationError('TARGETS_MISMATCH', 'Snapshot does not list targets.json');
  }
  if (typeof expectedMeta.length === 'number' && targetsRawBytes.byteLength !== expectedMeta.length) {
    throw new TufVerificationError('SIZE_MISMATCH', 'Targets byte length mismatch vs snapshot');
  }
  if (expectedMeta.hashes?.sha256) {
    const actualHash = await sha256Hex(targetsRawBytes);
    if (actualHash !== expectedMeta.hashes.sha256) {
      throw new TufVerificationError('HASH_MISMATCH', 'Targets SHA-256 mismatch vs snapshot');
    }
  }

  await verifyTufThreshold(targets, trustedRoot.roles.targets, trustedRoot.keys);
  assertNotExpired(targets.signed.expires, nowMs, 'targets');

  if (targets.signed.version !== expectedMeta.version) {
    throw new TufVerificationError(
      'TARGETS_MISMATCH',
      `Targets version ${targets.signed.version} !== snapshot targets.json version ${expectedMeta.version}`
    );
  }
  if (targets.signed.version < prevTargetsVersion) {
    throw new TufVerificationError(
      'ROLLBACK_DETECTED',
      `Targets version rollback: ${targets.signed.version} < ${prevTargetsVersion}`
    );
  }

  return targets.signed;
}

export async function verifyTargetBytes(
  targetBytes: Uint8Array,
  expectedTarget: TufTargetEntry,
  targetName: string
): Promise<void> {
  if (targetBytes.byteLength !== expectedTarget.length) {
    throw new TufVerificationError(
      'SIZE_MISMATCH',
      `Target "${targetName}" size ${targetBytes.byteLength} !== expected ${expectedTarget.length}`
    );
  }
  const actualSha256 = await sha256Hex(targetBytes);
  if (actualSha256 !== expectedTarget.hashes.sha256) {
    throw new TufVerificationError(
      'HASH_MISMATCH',
      `Target "${targetName}" SHA-256 mismatch`
    );
  }
}
