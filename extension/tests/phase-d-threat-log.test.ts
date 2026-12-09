import { describe, it, expect, vi, beforeEach } from 'vitest';
import { assessNavigation, logThreat } from '../platform-chrome/threat-manager/manager.js';
import { STORAGE_KEYS, defaultSettings } from '../core/storage/schema.js';
import { LIMITS } from '../core/validation/schemas.js';
import type { RiskResult, ThreatLogEntry } from '../types/schemas.js';

function installThreatChromeMock() {
  const localStore: Record<string, unknown> = {};
  const sessionStore: Record<string, unknown> = {};
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: localStore[key] })),
        set: vi.fn(async (patch: Record<string, unknown>) => {
          Object.assign(localStore, patch);
        })
      },
      session: {
        get: vi.fn(async (key: string) => ({ [key]: sessionStore[key] })),
        set: vi.fn(async (patch: Record<string, unknown>) => {
          Object.assign(sessionStore, patch);
        }),
        remove: vi.fn(async (key: string) => {
          delete sessionStore[key];
        })
      }
    },
    tabs: {
      sendMessage: vi.fn(async () => undefined)
    }
  };
  return { localStore, sessionStore };
}

describe('Phase D (Task D2) — Duplicate Threat Warning Deduplication & State Transitions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('D2.1: deduplicates repeated identical warned records across reloads / SPA navigation without inflating threat stats', async () => {
    const { localStore } = installThreatChromeMock();
    const recordStats = vi.fn(async () => undefined);
    const settings = defaultSettings();

    // phishing-apple-verify.com is a confirmed malicious domain -> triggers warning
    await assessNavigation(55, 'https://phishing-apple-verify.com/login?step=1', settings, recordStats);
    await assessNavigation(55, 'https://phishing-apple-verify.com/login?step=2', settings, recordStats);
    await assessNavigation(55, 'https://phishing-apple-verify.com/login?step=3', settings, recordStats);

    const log = (localStore[STORAGE_KEYS.threatLog] ?? []) as ThreatLogEntry[];
    expect(log.length).toBe(1);
    expect(recordStats).toHaveBeenCalledTimes(1);
    // Must store sanitized host only, never query/path PII
    expect(log[0]?.host).toBe('phishing-apple-verify.com');
  });

  it('D2.2: preserves distinct state transitions and severity/reason escalations cleanly', async () => {
    const { localStore } = installThreatChromeMock();
    const recordStats = vi.fn(async () => undefined);

    const medRisk: RiskResult = {
      score: 48,
      severity: 'medium',
      reasons: ['Unusual domain structure'],
      confidence: 0.72
    };
    const escalatedRisk: RiskResult = {
      score: 92,
      severity: 'high',
      reasons: ['Confirmed threat intelligence match'],
      confidence: 0.98
    };

    await logThreat('escalate.example', medRisk, 'warned', recordStats);
    // Same severity & reason immediately -> suppressed
    await logThreat('escalate.example', medRisk, 'warned', recordStats);
    // Escalated severity + reason -> logged!
    await logThreat('escalate.example', escalatedRisk, 'warned', recordStats);
    // User decision -> logged!
    await logThreat('escalate.example', escalatedRisk, 'blocked', recordStats);

    const log = (localStore[STORAGE_KEYS.threatLog] ?? []) as ThreatLogEntry[];
    expect(log.length).toBe(3);
    expect(log.map((e) => e.action)).toEqual(['blocked', 'warned', 'warned']);
    expect(recordStats).toHaveBeenCalledTimes(3);
  });

  it('D2.3/D2.4: enforces bounded retention cap and re-logs after deduplication window expires', async () => {
    const { localStore } = installThreatChromeMock();
    const expiredWarn: ThreatLogEntry = {
      time: Date.now() - 15 * 60 * 1000,
      severity: 'medium',
      host: 'stale-warn.example',
      reason: 'Suspicious domain',
      action: 'warned'
    };
    const filler: ThreatLogEntry[] = Array.from({ length: LIMITS.threatLogEntries + 25 }, (_, idx) => ({
      time: Date.now() - (idx + 100) * 1000,
      severity: 'low',
      host: `hist-${idx}.example`,
      reason: 'Historical warning',
      action: 'warned'
    }));
    localStore[STORAGE_KEYS.threatLog] = [expiredWarn, ...filler];

    const medRisk: RiskResult = {
      score: 48,
      severity: 'medium',
      reasons: ['Suspicious domain'],
      confidence: 0.72
    };
    const appended = await logThreat('stale-warn.example', medRisk, 'warned');
    expect(appended).toBe(true);
    const updated = localStore[STORAGE_KEYS.threatLog] as ThreatLogEntry[];
    expect(updated.length).toBe(LIMITS.threatLogEntries);
    expect(updated[0]?.host).toBe('stale-warn.example');
  });
});
