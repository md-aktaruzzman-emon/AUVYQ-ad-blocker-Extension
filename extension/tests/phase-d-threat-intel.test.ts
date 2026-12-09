import { describe, it, expect, vi, beforeEach } from 'vitest';
import { sha256Hex } from '../core/crypto/vault.js';
import { runUpdateCheck, signatureMessage } from '../core/update-channel/channel.js';
import { feedDigest, validateThreatFeed } from '../core/threat-intelligence/feed-validator.js';
import {
  checkMaliciousIntelligence,
  hydrateThreatFeedFromStorage,
  installVerifiedThreatFeed,
  resetThreatFeedForTesting,
  getThreatFeedMetadata
} from '../core/threat-intelligence/intel.js';
import { STORAGE_KEYS } from '../core/storage/schema.js';

async function generateEcdsaPair() {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { privateKey: pair.privateKey, pubJwk };
}

async function signMessage(privateKey: CryptoKey, message: string): Promise<string> {
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(message)
  );
  return Buffer.from(sig).toString('base64');
}

describe('Phase D (Task D1) — Threat Intelligence Feed Validation & Runtime Integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetThreatFeedForTesting();
  });

  it('D1.1/D1.2: rejects untrusted feed source names and executable strings inside threat feed entries', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    const badSource = {
      schema: 1,
      version: 2,
      source: 'untrusted-random-blog.example',
      issuedAt: '2026-12-09T10:00:00Z',
      expiresAt: '2026-12-16T10:00:00Z',
      sha256: 'a'.repeat(64),
      signature: 'sig',
      entries: [{ domain: 'evil-phish-test.xyz', addedAt: '2026-12-09T09:00:00Z' }]
    };
    const res = validateThreatFeed(badSource, null, now);
    expect(res.ok).toBe(false);
    expect(res.errors.join(' ')).toMatch(/source|allowlist/i);

    const execPayload = {
      schema: 1,
      version: 2,
      source: 'auvyq-threat-intel',
      issuedAt: '2026-12-09T10:00:00Z',
      expiresAt: '2026-12-16T10:00:00Z',
      sha256: 'a'.repeat(64),
      signature: 'sig',
      entries: [{ domain: '<script>alert(1)</script>.com', addedAt: '2026-12-09T09:00:00Z' }]
    };
    const resExec = validateThreatFeed(execPayload, null, now);
    expect(resExec.ok).toBe(false);
  });

  it('D1.2/D1.4: wires signed threat-feed packages cleanly through runUpdateCheck so checkMaliciousIntelligence immediately recognizes new verified domains', async () => {
    const { privateKey, pubJwk } = await generateEcdsaPair();
    const feedBody = {
      schema: 1,
      version: 2026120902,
      source: 'auvyq-threat-intel',
      issuedAt: new Date(Date.now() - 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      sha256: '',
      signature: '',
      entries: [
        { domain: 'phase-d-verified-scam.example', addedAt: new Date(Date.now() - 120_000).toISOString(), category: 'phishing' }
      ]
    };
    feedBody.sha256 = await feedDigest(feedBody);
    feedBody.signature = await signMessage(
      privateKey,
      signatureMessage('threat-feed', String(feedBody.version), feedBody.sha256)
    );

    const feedJsonText = JSON.stringify(feedBody);
    const pkgSha = await sha256Hex(new TextEncoder().encode(feedJsonText));
    const manifestVersion = '0.5.0';
    const pkgSig = await signMessage(privateKey, signatureMessage('threat-feed', manifestVersion, pkgSha));

    const manifestJson = JSON.stringify({
      version: manifestVersion,
      createdAt: new Date().toISOString(),
      packages: [
        {
          id: 'threat-feed',
          url: 'https://updates.auvyq.example/threat-feed.json',
          sha256: pkgSha,
          signature: pkgSig
        }
      ]
    });

    const outcome = await runUpdateCheck({
      currentVersion: '0.4.0',
      endpoint: 'https://updates.auvyq.example/manifest.json',
      verifyKeyJwk: pubJwk,
      fetchImpl: async (url) => {
        if (url.endsWith('manifest.json')) return new Response(manifestJson, { status: 200 });
        return new Response(feedJsonText, { status: 200 });
      },
      stage: {
        compileAndActivate: async () => ({ activated: true })
      }
    });

    expect(outcome.ok).toBe(true);
    const lookup = checkMaliciousIntelligence('login.phase-d-verified-scam.example');
    expect(lookup.isKnownMalicious).toBe(true);
    expect(lookup.matchedDomain).toBe('phase-d-verified-scam.example');
    expect(getThreatFeedMetadata().dynamicCount).toBe(1);

    // Corrupted/tampered subsequent feed update must roll back cleanly, keeping previous good feed active
    const badUpdate = await installVerifiedThreatFeed({
      ...feedBody,
      version: feedBody.version + 1,
      entries: [{ domain: 'should-not-apply.example', addedAt: new Date().toISOString() }]
    }, { signingKey: pubJwk, persist: false });
    expect(badUpdate.applied).toBe(false);
    expect(badUpdate.rolledBack).toBe(true);
    expect(checkMaliciousIntelligence('phase-d-verified-scam.example').isKnownMalicious).toBe(true);
    expect(checkMaliciousIntelligence('should-not-apply.example').isKnownMalicious).toBe(false);
  });

  it('D1.3b: hydrates persisted threat feed cleanly on startup and discards expired feeds from storage', async () => {
    const store: Record<string, unknown> = {
      [STORAGE_KEYS.threatFeed]: {
        version: 50,
        source: 'auvyq-threat-intel',
        issuedAt: '2026-12-09T00:00:00Z',
        expiresAt: '2099-01-01T00:00:00Z',
        domains: ['hydrated-phish.example', 'google.com'] // protected top-domain filtered during hydration
      }
    };
    const removeSpy = vi.fn(async (k: string) => {
      delete store[k];
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: vi.fn(async (k: string) => ({ [k]: store[k] })),
          remove: removeSpy
        }
      }
    };

    expect(await hydrateThreatFeedFromStorage(new Date('2026-12-09T12:00:00Z'))).toBe(true);
    expect(checkMaliciousIntelligence('hydrated-phish.example').isKnownMalicious).toBe(true);
    expect(checkMaliciousIntelligence('google.com').isKnownMalicious).toBe(false);

    // Expired stored snapshot triggers removal & clean reset to bundled baseline only
    resetThreatFeedForTesting();
    store[STORAGE_KEYS.threatFeed] = {
      version: 50,
      source: 'auvyq-threat-intel',
      issuedAt: '2020-01-01T00:00:00Z',
      expiresAt: '2020-02-01T00:00:00Z',
      domains: ['expired-phish.example']
    };
    expect(await hydrateThreatFeedFromStorage(new Date('2026-12-09T12:00:00Z'))).toBe(false);
    expect(removeSpy).toHaveBeenCalledWith(STORAGE_KEYS.threatFeed);
    expect(checkMaliciousIntelligence('expired-phish.example').isKnownMalicious).toBe(false);
  });
});
