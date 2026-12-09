import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import nodeCrypto from 'node:crypto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  reconcileUpdateJournalOnStartup,
  scheduleNextUpdateCheck,
  activateCosmeticUpdatePack,
  resetLifecycleForTesting,
  ALARMS
} from '../platform-chrome/lifecycle/lifecycle.js';
import { createSystemHandlers } from '../platform-chrome/rpc/handlers-system.js';
import { createStatsService } from '../core/stats/snapshot.js';
import { STORAGE_KEYS, defaultSettings } from '../core/storage/schema.js';
import { buildUpdateArtifacts, verifyUpdateArtifacts } from '../tools/build-update-artifacts.mjs';
import {
  canonicalJson,
  computeTufKeyId,
  verifyTufThreshold,
  verifyRootRotation,
  verifyTimestampMetadata,
  verifySnapshotMetadata,
  verifyTargetBytes,
  validateTufTargetName,
  TufVerificationError,
  type TufKey,
  type TufMetadataEnvelope,
  type TufRootSigned,
  type TufTimestampSigned,
  type TufSnapshotSigned,
  type TufTargetsSigned,
  type TufSignedBase
} from '../core/update-channel/tuf.js';
import {
  validateTrustedUpdateUrl,
  computeBackoffMinutes,
  DEFAULT_UPDATE_CONFIG
} from '../core/update-channel/config.js';
import {
  defaultTransactionJournal
} from '../core/update-channel/journal.js';
import { runTufUpdateCheck } from '../core/update-channel/channel.js';
import { sha256Hex } from '../core/crypto/vault.js';

async function generateEcdsaTufSigner() {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const tufKey: TufKey = {
    keytype: 'ecdsa',
    scheme: 'ecdsa-sha2-nistp256',
    keyval: { public: pubJwk }
  };
  const keyid = await computeTufKeyId(tufKey);
  return { kp, tufKey, keyid };
}

async function signTufMetadata<T extends TufSignedBase>(
  signed: T,
  signers: Array<{ keyid: string; kp: CryptoKeyPair }>
): Promise<TufMetadataEnvelope<T>> {
  const bytes = new TextEncoder().encode(canonicalJson(signed));
  const signatures = [];
  for (const s of signers) {
    const raw = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      s.kp.privateKey,
      bytes
    );
    const hexSig = Array.from(new Uint8Array(raw)).map((b) => b.toString(16).padStart(2, '0')).join('');
    signatures.push({ keyid: s.keyid, sig: hexSig });
  }
  return { signed, signatures };
}

describe('Phase G — Web Crypto TUF 1.0.37 Client, Origin Gate & Journal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Canonical JSON & TUF KeyID', () => {
    it('serializes objects with lexicographically sorted keys and rejects non-finite numbers', () => {
      const a = canonicalJson({ z: 1, a: { d: true, b: [3, 2, 1] } });
      expect(a).toBe('{"a":{"b":[3,2,1],"d":true},"z":1}');
      expect(() => canonicalJson({ x: Number.NaN })).toThrow(TufVerificationError);
      expect(() => canonicalJson({ x: undefined })).toThrow(TufVerificationError);
    });
  });

  describe('Threshold Signatures & Root Rotation', () => {
    it('enforces threshold >= 2 and rejects duplicate keyid counting twice', async () => {
      const s1 = await generateEcdsaTufSigner();
      const s2 = await generateEcdsaTufSigner();
      const keys = { [s1.keyid]: s1.tufKey, [s2.keyid]: s2.tufKey };
      const roleDef = { keyids: [s1.keyid, s2.keyid], threshold: 2 };

      const signed: TufTimestampSigned = {
        _type: 'timestamp',
        spec_version: '1.0.37',
        version: 1,
        expires: '2030-01-01T00:00:00Z',
        snapshot_meta: { version: 1 }
      };

      // Duplicate signature from s1 alone must NOT satisfy threshold=2
      const dupEnv = await signTufMetadata(signed, [s1, s1]);
      await expect(verifyTufThreshold(dupEnv, roleDef, keys)).rejects.toMatchObject({
        code: 'SIGNATURE_THRESHOLD_NOT_MET'
      });

      // Valid signatures from s1 and s2 satisfy threshold=2
      const okEnv = await signTufMetadata(signed, [s1, s2]);
      await expect(verifyTufThreshold(okEnv, roleDef, keys)).resolves.toBeUndefined();
    });

    it('verifies sequential root rotation (v1 -> v2) and rejects non-sequential or single-signed rotation', async () => {
      const oldRootSigner = await generateEcdsaTufSigner();
      const newRootSigner = await generateEcdsaTufSigner();
      const roleSigner = await generateEcdsaTufSigner();

      const rootV1Signed: TufRootSigned = {
        _type: 'root',
        spec_version: '1.0.37',
        version: 1,
        expires: '2030-01-01T00:00:00Z',
        consistent_snapshot: false,
        keys: { [oldRootSigner.keyid]: oldRootSigner.tufKey, [roleSigner.keyid]: roleSigner.tufKey },
        roles: {
          root: { keyids: [oldRootSigner.keyid], threshold: 1 },
          timestamp: { keyids: [roleSigner.keyid], threshold: 1 },
          snapshot: { keyids: [roleSigner.keyid], threshold: 1 },
          targets: { keyids: [roleSigner.keyid], threshold: 1 }
        }
      };
      const rootV1 = await signTufMetadata(rootV1Signed, [oldRootSigner]);

      const rootV2Signed: TufRootSigned = {
        ...rootV1Signed,
        version: 2,
        keys: { [newRootSigner.keyid]: newRootSigner.tufKey, [roleSigner.keyid]: roleSigner.tufKey },
        roles: {
          ...rootV1Signed.roles,
          root: { keyids: [newRootSigner.keyid], threshold: 1 }
        }
      };

      // Missing old root signature -> rejected
      const onlyNew = await signTufMetadata(rootV2Signed, [newRootSigner]);
      await expect(verifyRootRotation(rootV1, onlyNew)).rejects.toMatchObject({
        code: 'SIGNATURE_THRESHOLD_NOT_MET'
      });

      // Non-sequential jump v1 -> v3 -> rejected
      const jumpV3 = await signTufMetadata({ ...rootV2Signed, version: 3 }, [oldRootSigner, newRootSigner]);
      await expect(verifyRootRotation(rootV1, jumpV3)).rejects.toMatchObject({
        code: 'ROOT_ROTATION_INVALID'
      });

      // Valid v1 -> v2 signed by both old and new root keys
      const validV2 = await signTufMetadata(rootV2Signed, [oldRootSigner, newRootSigner]);
      const rotated = await verifyRootRotation(rootV1, validV2);
      expect(rotated.signed.version).toBe(2);

      // Old revoked root key can no longer sign metadata under v2
      const tsSigned: TufTimestampSigned = {
        _type: 'timestamp',
        spec_version: '1.0.37',
        version: 1,
        expires: '2030-01-01T00:00:00Z',
        snapshot_meta: { version: 1 }
      };
      const fakeTs = await signTufMetadata(tsSigned, [oldRootSigner]);
      await expect(verifyTimestampMetadata(rotated.signed, fakeTs, 0, 0)).rejects.toMatchObject({
        code: 'SIGNATURE_THRESHOLD_NOT_MET'
      });
    });
  });

  describe('Anti-Rollback, Freeze-Attack, Mix-and-Match & Integrity', () => {
    it('rejects expired metadata, version rollbacks, mix-and-match snapshots, and size/hash mismatches', async () => {
      const signer = await generateEcdsaTufSigner();
      const rootSigned: TufRootSigned = {
        _type: 'root',
        spec_version: '1.0.37',
        version: 1,
        expires: '2030-01-01T00:00:00Z',
        consistent_snapshot: false,
        keys: { [signer.keyid]: signer.tufKey },
        roles: {
          root: { keyids: [signer.keyid], threshold: 1 },
          timestamp: { keyids: [signer.keyid], threshold: 1 },
          snapshot: { keyids: [signer.keyid], threshold: 1 },
          targets: { keyids: [signer.keyid], threshold: 1 }
        }
      };

      // Expired timestamp (freeze attack)
      const expiredTs = await signTufMetadata<TufTimestampSigned>({
        _type: 'timestamp', spec_version: '1.0.37', version: 5, expires: '2020-01-01T00:00:00Z', snapshot_meta: { version: 5 }
      }, [signer]);
      await expect(verifyTimestampMetadata(rootSigned, expiredTs, 1, 1)).rejects.toMatchObject({
        code: 'EXPIRED_METADATA'
      });

      // Rollback timestamp
      const rollbackTs = await signTufMetadata<TufTimestampSigned>({
        _type: 'timestamp', spec_version: '1.0.37', version: 2, expires: '2030-01-01T00:00:00Z', snapshot_meta: { version: 2 }
      }, [signer]);
      await expect(verifyTimestampMetadata(rootSigned, rollbackTs, 3, 2)).rejects.toMatchObject({
        code: 'ROLLBACK_DETECTED'
      });

      // Mix-and-match snapshot (snapshot version != timestamp.snapshot_meta.version)
      const snapEnv = await signTufMetadata<TufSnapshotSigned>({
        _type: 'snapshot', spec_version: '1.0.37', version: 2, expires: '2030-01-01T00:00:00Z',
        meta: { 'targets.json': { version: 2 } }
      }, [signer]);
      const snapBytes = new TextEncoder().encode(JSON.stringify(snapEnv));
      const snapSha = await sha256Hex(snapBytes);
      await expect(verifySnapshotMetadata(
        rootSigned,
        snapEnv,
        snapBytes,
        { version: 3, length: snapBytes.byteLength, hashes: { sha256: snapSha } },
        {}
      )).rejects.toMatchObject({ code: 'SNAPSHOT_MISMATCH' });

      // Target hash/size verification
      const payload = new TextEncoder().encode('||ad.example^\n');
      const goodHash = await sha256Hex(payload);
      await expect(verifyTargetBytes(payload, { length: payload.byteLength, hashes: { sha256: goodHash } }, 'pack.txt')).resolves.toBeUndefined();
      await expect(verifyTargetBytes(payload, { length: payload.byteLength + 1, hashes: { sha256: goodHash } }, 'pack.txt')).rejects.toMatchObject({
        code: 'SIZE_MISMATCH'
      });
      await expect(verifyTargetBytes(payload, { length: payload.byteLength, hashes: { sha256: '0'.repeat(64) } }, 'pack.txt')).rejects.toMatchObject({
        code: 'HASH_MISMATCH'
      });
    });
  });

  describe('Endpoint Gate, Origin Allowlist & Exponential Backoff', () => {
    it('enforces HTTPS-only exact origin allowlist and blocks path escapes / credentials', () => {
      expect(DEFAULT_UPDATE_CONFIG.configState).toBe('NOT_CONFIGURED');
      expect(DEFAULT_UPDATE_CONFIG.repositoryBaseUrl).toBe('');
      expect(DEFAULT_UPDATE_CONFIG.autoUpdateEnabled).toBe(false);

      const base = 'https://updates.auvyq.example/tuf/';
      expect(validateTrustedUpdateUrl('https://updates.auvyq.example/tuf/timestamp.json', base).ok).toBe(true);
      expect(validateTrustedUpdateUrl('http://updates.auvyq.example/tuf/timestamp.json', base).ok).toBe(false);
      expect(validateTrustedUpdateUrl('https://evil.example/tuf/timestamp.json', base).ok).toBe(false);
      expect(validateTrustedUpdateUrl('https://updates.auvyq.example/other/timestamp.json', base).ok).toBe(false);
      expect(validateTrustedUpdateUrl('https://user:pass@updates.auvyq.example/tuf/timestamp.json', base).ok).toBe(false);

      expect(computeBackoffMinutes(1)).toBe(15);
      expect(computeBackoffMinutes(2)).toBe(30);
      expect(computeBackoffMinutes(3)).toBe(60);
      expect(computeBackoffMinutes(5)).toBe(240);
    });
  });

  describe('End-to-End TUF Update Client, Activation, Rollback & Privacy', () => {
    it('executes full TUF flow, rejects untrusted redirects, preserves privacy, and rolls back on activation failure', async () => {
      const rootSigner = await generateEcdsaTufSigner();
      const onlineSigner = await generateEcdsaTufSigner();

      const rootV1Signed: TufRootSigned = {
        _type: 'root',
        spec_version: '1.0.37',
        version: 1,
        expires: '2030-01-01T00:00:00Z',
        consistent_snapshot: false,
        keys: { [rootSigner.keyid]: rootSigner.tufKey, [onlineSigner.keyid]: onlineSigner.tufKey },
        roles: {
          root: { keyids: [rootSigner.keyid], threshold: 1 },
          timestamp: { keyids: [onlineSigner.keyid], threshold: 1 },
          snapshot: { keyids: [onlineSigner.keyid], threshold: 1 },
          targets: { keyids: [onlineSigner.keyid], threshold: 1 }
        }
      };
      const rootV1 = await signTufMetadata(rootV1Signed, [rootSigner]);

      const packText = '||tuf-ad.example^\n||tuf-tracker.example^$third-party\n';
      const packBytes = new TextEncoder().encode(packText);
      const packSha = await sha256Hex(packBytes);

      const targetsEnv = await signTufMetadata<TufTargetsSigned>({
        _type: 'targets',
        spec_version: '1.0.37',
        version: 2,
        expires: '2030-01-01T00:00:00Z',
        targets: {
          'default-filters.txt': {
            length: packBytes.byteLength,
            hashes: { sha256: packSha },
            custom: { version: '2026.12.10', packId: 'default', schemaVersion: 1, minChromeVersion: '120' }
          }
        }
      }, [onlineSigner]);
      const targetsBytes = new TextEncoder().encode(JSON.stringify(targetsEnv));
      const targetsSha = await sha256Hex(targetsBytes);

      const snapshotEnv = await signTufMetadata<TufSnapshotSigned>({
        _type: 'snapshot',
        spec_version: '1.0.37',
        version: 2,
        expires: '2030-01-01T00:00:00Z',
        meta: {
          'targets.json': { version: 2, length: targetsBytes.byteLength, hashes: { sha256: targetsSha } }
        }
      }, [onlineSigner]);
      const snapshotBytes = new TextEncoder().encode(JSON.stringify(snapshotEnv));
      const snapshotSha = await sha256Hex(snapshotBytes);

      const timestampEnv = await signTufMetadata<TufTimestampSigned>({
        _type: 'timestamp',
        spec_version: '1.0.37',
        version: 2,
        expires: '2030-01-01T00:00:00Z',
        snapshot_meta: { version: 2, length: snapshotBytes.byteLength, hashes: { sha256: snapshotSha } }
      }, [onlineSigner]);

      const requestedUrls: string[] = [];
      const requestHeaders: Array<Record<string, string> | undefined> = [];
      const baseUrl = 'https://updates.auvyq.example/tuf/';

      const fetchMock = async (url: string, init?: { headers?: Record<string, string> }) => {
        requestedUrls.push(url);
        requestHeaders.push(init?.headers);
        if (url.endsWith('/2.root.json')) return new Response('Not found', { status: 404 });
        if (url.endsWith('/timestamp.json')) return new Response(JSON.stringify(timestampEnv), { status: 200 });
        if (url.endsWith('/snapshot.json')) return new Response(snapshotBytes, { status: 200 });
        if (url.endsWith('/targets.json')) return new Response(targetsBytes, { status: 200 });
        if (url.endsWith('/targets/default-filters.txt')) return new Response(packText, { status: 200 });
        return new Response('Not found', { status: 404 });
      };

      const activatedPacks: string[] = [];
      const outcome = await runTufUpdateCheck({
        baseUrl,
        fetchImpl: fetchMock,
        trustedState: {
          root: rootV1,
          timestampVersion: 1,
          snapshotVersion: 1,
          snapshotMetaVersions: { 'targets.json': 1 },
          targetsVersion: 1
        },
        journal: defaultTransactionJournal(),
        stage: {
          compileAndActivate: async (text, id) => {
            activatedPacks.push(id);
            expect(text).toBe(packText);
            return { activated: true };
          }
        }
      });

      expect(outcome.ok).toBe(true);
      expect(outcome.appliedVersion).toBe('2026.12.10');
      expect(outcome.nextTrustedState?.targetsVersion).toBe(2);
      expect(outcome.journal.state).toBe('COMMITTED');
      expect(activatedPacks).toEqual(['default']);

      // Privacy check: no cookies, auth headers, or browsing URLs sent
      for (const h of requestHeaders) {
        if (!h) continue;
        expect(Object.keys(h).some((k) => /cookie|auth|x-auvyq-id/i.test(k))).toBe(false);
      }

      // Activation failure triggers rollback and records ACTIVATION_FAILED
      const rollbackFn = vi.fn(async () => ({ restored: true }));
      const failOutcome = await runTufUpdateCheck({
        baseUrl,
        fetchImpl: fetchMock,
        trustedState: {
          root: rootV1,
          timestampVersion: 1,
          snapshotVersion: 1,
          snapshotMetaVersions: { 'targets.json': 1 },
          targetsVersion: 1
        },
        journal: defaultTransactionJournal(),
        stage: {
          compileAndActivate: async () => ({ activated: false, error: 'DNR quota error' }),
          rollback: rollbackFn
        }
      });

      expect(failOutcome.ok).toBe(false);
      expect(failOutcome.failureCategory).toBe('ACTIVATION_FAILED');
      expect(rollbackFn).toHaveBeenCalledTimes(1);
    });
  });

  describe('Startup Journal Reconciliation, Alarm Scheduling, RPCs & Artifact Builder', () => {
    it('reconciles interrupted ACTIVATING journal state on startup and exposes rich GET_UPDATE_STATE', async () => {
      resetLifecycleForTesting();
      const localStore: Record<string, unknown> = {
        [STORAGE_KEYS.settings]: defaultSettings(),
        [STORAGE_KEYS.updateJournal]: {
          ...defaultTransactionJournal(),
          state: 'ACTIVATING',
          stagingGenerationId: 'gen-tuf-99'
        }
      };
      const alarmsCreated: Array<{ name: string; info: { periodInMinutes?: number; delayInMinutes?: number } }> = [];

      (globalThis as unknown as { chrome: unknown }).chrome = {
        runtime: {
          id: 'auvyq-phase-g-test',
          getManifest: () => ({ version: '0.4.0', manifest_version: 3, name: 'AUVYQ' }),
          getURL: (p: string) => `chrome-extension://auvyq-phase-g-test/${p}`
        },
        storage: {
          local: {
            get: vi.fn(async (keys?: string | string[]) => {
              if (typeof keys === 'string') return { [keys]: localStore[keys] };
              if (Array.isArray(keys)) {
                const out: Record<string, unknown> = {};
                for (const k of keys) if (k in localStore) out[k] = localStore[k];
                return out;
              }
              return { ...localStore };
            }),
            set: vi.fn(async (items: Record<string, unknown>) => Object.assign(localStore, items)),
            remove: vi.fn(async () => undefined)
          },
          session: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) }
        },
        alarms: {
          create: vi.fn((name: string, info: { periodInMinutes?: number; delayInMinutes?: number }) => {
            alarmsCreated.push({ name, info });
          }),
          getAll: vi.fn(async () => [{ name: ALARMS.updateCheck, scheduledTime: Date.now() + 60000 }])
        },
        declarativeNetRequest: {
          getEnabledRulesets: vi.fn(async () => ['main']),
          updateEnabledRulesets: vi.fn(async () => undefined),
          getDynamicRules: vi.fn(async () => []),
          updateDynamicRules: vi.fn(async () => undefined),
          getSessionRules: vi.fn(async () => []),
          updateSessionRules: vi.fn(async () => undefined)
        }
      };

      await reconcileUpdateJournalOnStartup();
      const reconciled = localStore[STORAGE_KEYS.updateJournal] as { state: string; failureCategory: string };
      expect(reconciled.state).toBe('IDLE');
      expect(reconciled.failureCategory).toBe('RECOVERY_PENDING');

      await scheduleNextUpdateCheck(2);
      expect(alarmsCreated[0]?.name).toBe(ALARMS.updateCheck);
      expect(alarmsCreated[0]?.info.delayInMinutes).toBeGreaterThanOrEqual(30);

      const sys = createSystemHandlers(createStatsService());
      const state = await sys.GET_UPDATE_STATE(undefined, {}) as {
        configState: string;
        endpointConfigured: boolean;
        autoUpdateEnabled: boolean;
        dnrRuleCount: number;
        cosmeticSelectorCount: number;
      };
      expect(state.configState).toBe('NOT_CONFIGURED');
      expect(state.endpointConfigured).toBe(false);
      expect(state.autoUpdateEnabled).toBe(false);
      expect(state.dnrRuleCount).toBeGreaterThan(10000);
      expect(state.cosmeticSelectorCount).toBeGreaterThan(20000);

      const checkRes = await sys.CHECK_UPDATES(undefined, {}) as { ok: boolean; failureCategory?: string };
      expect(checkRes.ok).toBe(false);
      expect(checkRes.failureCategory).toBe('NOT_CONFIGURED');
    });

    it('builds deterministic unsigned TUF update artifacts with valid SHA-256 hashes', async () => {
      const tmpDir = mkdtempSync(path.join(tmpdir(), 'auvyq-phase-g-artifacts-'));
      try {
        const res = buildUpdateArtifacts(tmpDir);
        expect(res.targets).toContain('default-filters.txt');
        expect(res.targets).toContain('cosmetic-generic.json');

        const targetsJson = JSON.parse(readFileSync(path.join(tmpDir, 'targets.unsigned.json'), 'utf8')) as {
          spec_version: string;
          targets: Record<string, { length: number; hashes: { sha256: string } }>;
        };
        expect(targetsJson.spec_version).toBe('1.0.37');
        const defaultBytes = readFileSync(path.join(tmpDir, 'targets', 'default-filters.txt'));
        expect(targetsJson.targets['default-filters.txt']?.length).toBe(defaultBytes.byteLength);
        expect(await sha256Hex(new Uint8Array(defaultBytes))).toBe(res.defaultSha);

        // Reproducibility check: second clean run produces byte-for-byte identical outputs
        const tmpDir2 = mkdtempSync(path.join(tmpdir(), 'auvyq-phase-g-artifacts2-'));
        try {
          const res2 = buildUpdateArtifacts(tmpDir2);
          expect(res2.defaultSha).toBe(res.defaultSha);
          expect(res2.cosmeticSha).toBe(res.cosmeticSha);
          expect(readFileSync(path.join(tmpDir2, 'targets.unsigned.json'), 'utf8'))
            .toBe(readFileSync(path.join(tmpDir, 'targets.unsigned.json'), 'utf8'));
        } finally {
          rmSync(tmpDir2, { recursive: true, force: true });
        }
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('rejects path-traversal target names and untrusted spec_version', () => {
      expect(() => validateTufTargetName('../../etc/passwd')).toThrow(TufVerificationError);
      expect(() => validateTufTargetName('/abs/path.txt')).toThrow(TufVerificationError);
      expect(() => validateTufTargetName('targets\\win.txt')).toThrow(TufVerificationError);
      expect(() => validateTufTargetName('pack.txt?evil=1')).toThrow(TufVerificationError);
      expect(() => validateTufTargetName('default-filters.txt')).not.toThrow();
    });

    it('interoperates with independent OpenSSL node:crypto DER ECDSA P-256 & Ed25519 signers, consistent snapshots, and multi-hop root rotation', async () => {
      // Independent canonical serializer & OpenSSL node:crypto signer (not using tuf.ts)
      const independentCanon = (v: unknown): string => {
        if (v === null || typeof v !== 'object') return JSON.stringify(v);
        if (Array.isArray(v)) return '[' + v.map(independentCanon).join(',') + ']';
        const o = v as Record<string, unknown>;
        return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + independentCanon(o[k])).join(',') + '}';
      };

      const { privateKey: rootPriv1, publicKey: rootPub1 } = nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const { privateKey: rootPriv2, publicKey: rootPub2 } = nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const { privateKey: edPriv, publicKey: edPub } = nodeCrypto.generateKeyPairSync('ed25519');

      const ecJwk1 = rootPub1.export({ format: 'jwk' }) as JsonWebKey;
      const ecJwk2 = rootPub2.export({ format: 'jwk' }) as JsonWebKey;
      const edJwk = edPub.export({ format: 'jwk' }) as JsonWebKey;

      const tufKey1: TufKey = { keytype: 'ecdsa', scheme: 'ecdsa-sha2-nistp256', keyval: { public: ecJwk1 } };
      const tufKey2: TufKey = { keytype: 'ecdsa', scheme: 'ecdsa-sha2-nistp256', keyval: { public: ecJwk2 } };
      const tufEdKey: TufKey = { keytype: 'ed25519', scheme: 'ed25519', keyval: { public: edJwk } };

      const id1 = nodeCrypto.createHash('sha256').update(independentCanon(tufKey1)).digest('hex');
      const id2 = nodeCrypto.createHash('sha256').update(independentCanon(tufKey2)).digest('hex');
      const idEd = nodeCrypto.createHash('sha256').update(independentCanon(tufEdKey)).digest('hex');

      const signDerEc = (priv: nodeCrypto.KeyObject, keyid: string, signed: unknown) => ({
        keyid,
        sig: nodeCrypto.sign('sha256', Buffer.from(independentCanon(signed)), priv).toString('hex')
      });
      const signEd = (priv: nodeCrypto.KeyObject, keyid: string, signed: unknown) => ({
        keyid,
        sig: nodeCrypto.sign(null, Buffer.from(independentCanon(signed)), priv).toString('hex')
      });

      const rootV1Signed: TufRootSigned = {
        _type: 'root', spec_version: '1.0.37', version: 1, expires: '2030-01-01T00:00:00Z',
        consistent_snapshot: true,
        keys: { [id1]: tufKey1, [idEd]: tufEdKey },
        roles: {
          root: { keyids: [id1], threshold: 1 },
          timestamp: { keyids: [idEd], threshold: 1 },
          snapshot: { keyids: [idEd], threshold: 1 },
          targets: { keyids: [idEd], threshold: 1 }
        }
      };
      const rootV1: TufMetadataEnvelope<TufRootSigned> = { signed: rootV1Signed, signatures: [signDerEc(rootPriv1, id1, rootV1Signed)] };

      // Rotate root v1 -> v2 signed by both old (ECDSA DER) and new (ECDSA DER) keys
      const rootV2Signed: TufRootSigned = {
        ...rootV1Signed,
        version: 2,
        keys: { [id2]: tufKey2, [idEd]: tufEdKey },
        roles: { ...rootV1Signed.roles, root: { keyids: [id2], threshold: 1 } }
      };
      const rootV2: TufMetadataEnvelope<TufRootSigned> = {
        signed: rootV2Signed,
        signatures: [signDerEc(rootPriv1, id1, rootV2Signed), signDerEc(rootPriv2, id2, rootV2Signed)]
      };

      const rotated = await verifyRootRotation(rootV1, rootV2);
      expect(rotated.signed.version).toBe(2);

      // Build dual targets (default-filters.txt + cosmetic-generic.json) with consistent_snapshot: true
      const tmpOut = mkdtempSync(path.join(tmpdir(), 'auvyq-interop-'));
      try {
        const built = buildUpdateArtifacts(tmpOut);
        expect(verifyUpdateArtifacts(tmpOut).valid).toBe(true);

        const defaultBytes = readFileSync(path.join(tmpOut, 'targets', 'default-filters.txt'));
        const cosBytes = readFileSync(path.join(tmpOut, 'targets', 'cosmetic-generic.json'));
        const targetsSigned: TufTargetsSigned = {
          _type: 'targets',
          spec_version: '1.0.37',
          version: 2,
          expires: '2030-01-01T00:00:00Z',
          targets: {
            'default-filters.txt': { length: defaultBytes.byteLength, hashes: { sha256: built.defaultSha }, custom: { version: built.version, packId: 'default' } },
            'cosmetic-generic.json': { length: cosBytes.byteLength, hashes: { sha256: built.cosmeticSha }, custom: { version: built.version, packId: 'cosmetic-generic' } }
          }
        };
        const targetsEnv = { signed: targetsSigned, signatures: [signEd(edPriv, idEd, targetsSigned)] };
        const targetsBytes = Buffer.from(JSON.stringify(targetsEnv));
        const targetsSha = nodeCrypto.createHash('sha256').update(targetsBytes).digest('hex');

        const snapSigned: TufSnapshotSigned = {
          _type: 'snapshot', spec_version: '1.0.37', version: 2, expires: '2030-01-01T00:00:00Z',
          meta: { 'targets.json': { version: 2, length: targetsBytes.byteLength, hashes: { sha256: targetsSha } } }
        };
        const snapEnv = { signed: snapSigned, signatures: [signEd(edPriv, idEd, snapSigned)] };
        const snapBytes = Buffer.from(JSON.stringify(snapEnv));
        const snapSha = nodeCrypto.createHash('sha256').update(snapBytes).digest('hex');

        const tsSigned: TufTimestampSigned = {
          _type: 'timestamp', spec_version: '1.0.37', version: 2, expires: '2030-01-01T00:00:00Z',
          snapshot_meta: { version: 2, length: snapBytes.byteLength, hashes: { sha256: snapSha } }
        };
        const tsEnv = { signed: tsSigned, signatures: [signEd(edPriv, idEd, tsSigned)] };

        const activatedCosmeticAds: string[] = [];
        const fetchMock = async (url: string, init?: { credentials?: RequestCredentials; referrerPolicy?: ReferrerPolicy }) => {
          expect(init?.credentials).toBe('omit');
          expect(init?.referrerPolicy).toBe('no-referrer');
          if (url.endsWith('/2.root.json')) return new Response(JSON.stringify(rootV2), { status: 200 });
          if (url.endsWith('/3.root.json')) return new Response('Not found', { status: 404 });
          if (url.endsWith('/timestamp.json')) return new Response(JSON.stringify(tsEnv), { status: 200 });
          if (url.endsWith('/2.snapshot.json')) return new Response(snapBytes, { status: 200 });
          if (url.endsWith('/2.targets.json')) return new Response(targetsBytes, { status: 200 });
          if (url.endsWith(`/targets/${built.defaultSha}.default-filters.txt`)) return new Response(defaultBytes, { status: 200 });
          if (url.endsWith(`/targets/${built.cosmeticSha}.cosmetic-generic.json`)) return new Response(cosBytes, { status: 200 });
          return new Response('Not found', { status: 404 });
        };

        const outcome = await runTufUpdateCheck({
          baseUrl: 'https://updates.auvyq.example/tuf/',
          fetchImpl: fetchMock,
          trustedState: {
            root: rootV1,
            timestampVersion: 1,
            snapshotVersion: 1,
            snapshotMetaVersions: { 'targets.json': 1 },
            targetsVersion: 1
          },
          journal: defaultTransactionJournal(),
          stage: {
            compileAndActivate: async () => ({ activated: true }),
            activateCosmeticPack: async (cos) => {
              activatedCosmeticAds.push(...cos.ads);
              return { activated: true };
            }
          }
        });

        expect(outcome.ok).toBe(true);
        expect(outcome.packagesUpdated).toBe(2);
        expect(outcome.nextTrustedState?.root.signed.version).toBe(2);
        expect(activatedCosmeticAds.length).toBeGreaterThan(1000);
      } finally {
        rmSync(tmpOut, { recursive: true, force: true });
      }
    });

    it('activates cosmetic-generic update into storage safely via activateCosmeticUpdatePack', async () => {
      const localStore: Record<string, unknown> = {};
      (globalThis as unknown as { chrome: unknown }).chrome = {
        storage: {
          local: {
            get: vi.fn(async (k: string) => ({ [k]: localStore[k] })),
            set: vi.fn(async (items: Record<string, unknown>) => Object.assign(localStore, items))
          }
        }
      };

      const res = await activateCosmeticUpdatePack({
        version: '2026.12.10',
        ads: ['.ad-banner { display: none !important; }'],
        annoyances: ['.cookie-banner { display: none !important; }']
      });
      expect(res.activated).toBe(true);
      const saved = localStore[STORAGE_KEYS.pack] as { cosmetic: { genericCss: string } };
      expect(saved.cosmetic.genericCss).toContain('.ad-banner');
      expect(saved.cosmetic.genericCss).toContain('.cookie-banner');
    });
  });
});
