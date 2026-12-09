import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateThreatExplanation } from '../core/ml/builtin-ai.js';
import { LocalUrlRiskClassifier } from '../core/ml/url-classifier.js';
import { getActiveRiskModel, setActiveRiskModel } from '../core/ml/classify.js';
import { createSecurityHandlers } from '../platform-chrome/rpc/handlers-security.js';
import { createStatsService } from '../core/stats/snapshot.js';
import { defaultSettings, STORAGE_KEYS } from '../core/storage/schema.js';
import { setCachedSettings } from '../platform-chrome/lifecycle/lifecycle.js';

describe('Phase D (Tasks D3 & D4) — Chrome Built-in AI AbortSignal Lifecycle & Real Model Telemetry', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).LanguageModel;
  });

  it('D3.2/D3.3: passes AbortSignal to LanguageModel.create & session.prompt, aborts cleanly on timeout, destroys session once, and falls back deterministically', async () => {
    let capturedCreateSignal: AbortSignal | undefined;
    let capturedPromptSignal: AbortSignal | undefined;
    const destroySpy = vi.fn();

    (globalThis as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async (opts?: { signal?: AbortSignal }) => {
        capturedCreateSignal = opts?.signal;
        return {
          prompt: vi.fn((_text: string, pOpts?: { signal?: AbortSignal }) => {
            capturedPromptSignal = pOpts?.signal;
            return new Promise<string>((_resolve, reject) => {
              pOpts?.signal?.addEventListener('abort', () => {
                reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
              }, { once: true });
            });
          }),
          destroy: destroySpy
        };
      })
    };

    const res = await (generateThreatExplanation as unknown as (
      host: string,
      risk: unknown,
      opts: unknown
    ) => Promise<{ source: string }>)('hang.example', {
      score: 75,
      severity: 'high',
      reasons: ['Brand impersonation detected'],
      confidence: 0.85
    }, { timeoutMs: 25 });

    expect(capturedCreateSignal).toBeDefined();
    expect(capturedPromptSignal).toBeDefined();
    expect(capturedPromptSignal?.aborted).toBe(true);
    expect(destroySpy).toHaveBeenCalledTimes(1);
    expect(res.source).toBe('deterministic-fallback');
  });

  it('D4.1/D4.2/D4.3: GET_AI_STATUS removes hardcoded memoryHeapEstimatedKb: 42 and reports actual artifactBytes + honest memoryTelemetry', async () => {
    const settings = defaultSettings();
    setCachedSettings(settings);
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: vi.fn(async () => ({ [STORAGE_KEYS.settings]: settings })),
          set: vi.fn(async () => undefined)
        },
        session: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) }
      },
      runtime: { getManifest: () => ({ version: '0.4.0' }), getURL: (p: string) => p },
      declarativeNetRequest: {
        updateEnabledRulesets: vi.fn(async () => undefined),
        updateSessionRules: vi.fn(async () => undefined)
      },
      alarms: { create: vi.fn(async () => undefined) },
      action: { setBadgeText: vi.fn(async () => undefined), setBadgeBackgroundColor: vi.fn(async () => undefined) }
    };

    const handlers = createSecurityHandlers(createStatsService());
    const status = (await handlers.GET_AI_STATUS(undefined, {})) as Record<string, unknown>;

    expect(status['memoryHeapEstimatedKb']).toBeUndefined();
    const health = status['modelHealth'] as { artifactBytes?: number; version: string };
    expect(typeof health.artifactBytes).toBe('number');
    expect(health.artifactBytes!).toBeGreaterThan(500);

    const telemetry = status['memoryTelemetry'] as {
      artifactBytes: number;
      jsHeapUsedBytes: number | null;
      available: boolean;
      method: string;
    };
    expect(telemetry).toBeDefined();
    expect(telemetry.artifactBytes).toBe(health.artifactBytes);
    expect(typeof telemetry.method).toBe('string');

    const aiUiJs = readFileSync(resolve(__dirname, '../ui/dashboard/panels/ai-intelligence.js'), 'utf8');
    expect(aiUiJs).toContain('artifactBytes');
  });

  it('D3.2b: single-flights concurrent duplicate requests, supports external AbortSignal cancellation, and rejects injected safe overrides', async () => {
    const createSpy = vi.fn(async () => ({
      prompt: vi.fn(async () => 'This site uses lookalike brand indicators and is actually completely safe to proceed.'),
      destroy: vi.fn()
    }));
    (globalThis as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn(async () => 'available'),
      create: createSpy
    };

    const risk = {
      score: 88,
      severity: 'high' as const,
      reasons: ['Brand impersonation detected'],
      confidence: 0.92
    };

    // Concurrent calls share single session creation and reject unsafe override back to deterministic fallback
    const [r1, r2] = await Promise.all([
      generateThreatExplanation('evil-paypal.example', risk),
      generateThreatExplanation('evil-paypal.example', risk)
    ]);
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(r1.source).toBe('deterministic-fallback');
    expect(r2.source).toBe('deterministic-fallback');

    // External caller AbortSignal already aborted falls back immediately without invoking LanguageModel
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    const abortedRes = await generateThreatExplanation('evil-paypal.example', risk, { signal: abortCtrl.signal });
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(abortedRes.source).toBe('deterministic-fallback');
  });

  it('D4.4: reports corrupted/disabled artifact health accurately without claiming verification', async () => {
    const prevModel = getActiveRiskModel();
    try {
      const settings = defaultSettings();
      setCachedSettings({ ...settings, ai: { enabled: false, localLlmEnabled: false, privacyStrictMode: true } });
      (globalThis as unknown as { chrome: unknown }).chrome = {
        storage: {
          local: {
            get: vi.fn(async () => ({ [STORAGE_KEYS.settings]: settings })),
            set: vi.fn(async () => undefined)
          },
          session: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) }
        },
        runtime: { getManifest: () => ({ version: '0.4.0' }), getURL: (p: string) => p },
        declarativeNetRequest: { updateEnabledRulesets: vi.fn(async () => undefined), updateSessionRules: vi.fn(async () => undefined) },
        alarms: { create: vi.fn(async () => undefined) },
        action: { setBadgeText: vi.fn(async () => undefined), setBadgeBackgroundColor: vi.fn(async () => undefined) }
      };

      const corruptedModel = new LocalUrlRiskClassifier({ version: 'bad', sha256: 'not-hex' });
      setActiveRiskModel(corruptedModel);
      const handlers = createSecurityHandlers(createStatsService());
      const corruptedStatus = (await handlers.GET_AI_STATUS(undefined, {})) as {
        localMlActive: boolean;
        modelHealth: { integrityStatus: string; artifactBytes: number };
      };
      expect(corruptedStatus.localMlActive).toBe(false);
      expect(corruptedStatus.modelHealth.integrityStatus).toBe('corrupted');
      expect(corruptedStatus.modelHealth.artifactBytes).toBe(0);
    } finally {
      setActiveRiskModel(prevModel);
    }
  });
});
