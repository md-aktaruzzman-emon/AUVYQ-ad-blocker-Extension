import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compileFilters } from '../tools/compile-filters.mjs';
import { parseFilterList } from '../core/rule-parser/parser.js';
import { compileRules } from '../core/rule-compiler/compiler.js';
import { validateSelector } from '../core/cosmetic-engine/packs.js';
import { createFilterHandlers } from '../platform-chrome/rpc/handlers-filters.js';
import { createStatsService } from '../core/stats/snapshot.js';
import { STORAGE_KEYS, defaultSettings } from '../core/storage/schema.js';
import { resetLifecycleForTesting } from '../platform-chrome/lifecycle/lifecycle.js';

describe('Phase E — Recovered Filter Syntax, Cosmetic Exceptions, $method & Website Compatibility', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetLifecycleForTesting();
  });

  it('supports native CSS :has(...) and [style*="...;"] attribute selectors while rejecting dangerous CSS/procedural extensions', () => {
    expect(validateSelector('div.card:has(> .adsbygoogle)').valid).toBe(true);
    expect(validateSelector('##teaser1[style^="width:autopx;"]'.slice(2)).valid).toBe(true);
    expect(validateSelector('div; body{display:none}').valid).toBe(false);
    expect(validateSelector('.evil<script>').valid).toBe(false);

    const irs = parseFilterList([
      'pastpapers.co##.MuiBox-root:has(> .adsbygoogle)',
      '###teaser1[style^="width:autopx;"]',
      'discord.com##div:has-text(Sponsored)',
      'example.com##.bad:style(opacity: 0)',
      'example.com##.bad2; .injected'
    ].join('\n'), 'cosmetic-recovery');

    const pack = compileRules(irs);
    expect(pack.cosmetic.genericCss).toContain('#teaser1[style^="width:autopx;"]');
    expect(pack.cosmetic.perDomain['pastpapers.co']?.[0]).toContain(':has(> .adsbygoogle)');
    expect(pack.cosmetic.perDomain['discord.com']).toBeUndefined();
    expect(pack.cosmetic.perDomain['example.com']).toBeUndefined();
  });

  it('compiles $method= and $~method= cleanly to Chrome DNR requestMethods / excludedRequestMethods in both parser and compileFilters', () => {
    const irs = parseFilterList([
      '||telemetry.example/collect$method=post',
      '||api.example/safe-asset$method=~post,script'
    ].join('\n'), 'method-test');
    expect(irs.length).toBe(2);

    const pack = compileRules(irs);
    const rules = pack.dnrRules.ads as Array<{
      condition: { requestMethods?: string[]; excludedRequestMethods?: string[]; resourceTypes?: string[] };
    }>;
    expect(rules.length).toBe(2);
    expect(rules.some((r) => r.condition.requestMethods?.includes('post'))).toBe(true);
    expect(rules.some((r) => r.condition.excludedRequestMethods?.includes('post'))).toBe(true);
  });

  it('preserves generic cosmetic blocking globally while honoring per-domain #@# exceptions and $generichide in compileFilters', () => {
    const workDir = mkdtempSync(path.join(tmpdir(), 'auvyq-phase-e-exc-'));
    try {
      mkdirSync(path.join(workDir, 'vendor/lists'), { recursive: true });
      writeFileSync(path.join(workDir, 'vendor/lists/easylist.txt'), [
        '##.ad-wrapper',
        '##div:has(> .ad-slot)',
        '###banner[style*="width: 100%;"]',
        'ufoevidence.org#@#.ad-wrapper',
        '@@||accounts.google.com^$generichide',
        '@@://127.0.0.1$generichide',
        'void.example/rec$method=post'
      ].join('\n'), 'utf8');
      writeFileSync(path.join(workDir, 'vendor/lists/peter-lowe.txt'), '', 'utf8');
      writeFileSync(path.join(workDir, 'vendor/lists/easyprivacy.txt'), '', 'utf8');
      writeFileSync(path.join(workDir, 'vendor/lists/annoyances.txt'), '', 'utf8');

      const meta = compileFilters(workDir) as unknown as {
        statistics: {
          cosmeticSelectors: { genericUnique: number; domainExceptions: number; generichideHosts: number };
          unsupportedBreakdown: Record<string, number>;
        };
      };

      const genericCss = readFileSync(path.join(workDir, 'data/cosmetic/generic.css'), 'utf8');
      const exceptions = JSON.parse(readFileSync(path.join(workDir, 'data/cosmetic/exceptions.json'), 'utf8')) as Record<string, string[]>;
      const generichide = JSON.parse(readFileSync(path.join(workDir, 'data/cosmetic/generichide.json'), 'utf8')) as string[];

      // .ad-wrapper MUST NOT be stripped globally just because ufoevidence.org excepted it
      expect(genericCss).toContain('.ad-wrapper');
      expect(genericCss).toContain('div:has(> .ad-slot)');
      expect(genericCss).toContain('#banner[style*="width: 100%;"]');
      expect(exceptions['ufoevidence.org']).toContain('.ad-wrapper');
      expect(generichide).toContain('accounts.google.com');
      // Loopback pattern @@://127.0.0.1$generichide must stay out of generichide.json
      expect(generichide).not.toContain('127.0.0.1');
      expect(meta.statistics.cosmeticSelectors.domainExceptions).toBe(1);
      expect(meta.statistics.cosmeticSelectors.generichideHosts).toBe(1);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('filters excepted selectors and respects $generichide per-site in GET_COSMETIC RPC responses', async () => {
    const localStore: Record<string, unknown> = {
      [STORAGE_KEYS.settings]: defaultSettings(),
      [STORAGE_KEYS.pack]: {
        version: 1,
        dnrRules: { hotfix: [], trackers: [], ads: [] },
        cosmetic: {
          genericCss: '.ad-wrapper{display:none !important}\n.banner-ad{display:none !important}',
          perDomain: {
            'accounts.google.com': ['.google-promo-only{display:none !important}']
          }
        },
        scriptletDispatch: {},
        stats: { rulesCompiled: 3, dropped: 0, downgradedToCosmetic: 0 }
      }
    };

    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        id: 'auvyq-cosmetic-e-test',
        getURL: (p: string) => `https://ext.local/${p}`
      },
      storage: {
        local: {
          get: vi.fn(async (k: string) => ({ [k]: localStore[k] })),
          set: vi.fn(async () => undefined)
        },
        session: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) }
      },
      alarms: { create: vi.fn() },
      declarativeNetRequest: { setExtensionActionOptions: vi.fn(async () => undefined), updateEnabledRulesets: vi.fn(async () => undefined), updateSessionRules: vi.fn(async () => undefined) },
      action: { setBadgeText: vi.fn(async () => undefined), setBadgeBackgroundColor: vi.fn(async () => undefined), setTitle: vi.fn(async () => undefined) }
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.endsWith('generic.json')) return new Response(JSON.stringify({ ads: [], annoyances: [] }), { status: 200 });
      if (s.endsWith('specific.json')) return new Response(JSON.stringify({}), { status: 200 });
      if (s.endsWith('exceptions.json')) return new Response(JSON.stringify({ 'ufoevidence.org': ['.ad-wrapper', '.adsbox'] }), { status: 200 });
      if (s.endsWith('generichide.json')) return new Response(JSON.stringify(['accounts.google.com']), { status: 200 });
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    try {
      const handlers = createFilterHandlers(createStatsService());

      // Normal site gets all generic selectors
      const normalResp = await handlers.GET_COSMETIC({ host: 'publisher.example' }, { tab: { id: 1 }, frameId: 0 }) as {
        css: string; exceptedSelectors: string[]; genericHidden: boolean;
      };
      expect(normalResp.css).toContain('.ad-wrapper');
      expect(normalResp.css).toContain('.banner-ad');
      expect(normalResp.genericHidden).toBe(false);

      // Excepted domain gets .banner-ad, omits .ad-wrapper, and reports .adsbox for BUILTIN_SELECTORS filtering
      const excResp = await handlers.GET_COSMETIC({ host: 'www.ufoevidence.org' }, { tab: { id: 2 }, frameId: 0 }) as {
        css: string; exceptedSelectors: string[];
      };
      expect(excResp.css).not.toContain('.ad-wrapper');
      expect(excResp.css).toContain('.banner-ad');
      expect(excResp.exceptedSelectors).toContain('.adsbox');

      // $generichide host skips generic CSS while keeping site-specific cosmetic rules
      const ghResp = await handlers.GET_COSMETIC({ host: 'accounts.google.com' }, { tab: { id: 3 }, frameId: 0 }) as {
        css: string; genericHidden: boolean;
      };
      expect(ghResp.genericHidden).toBe(true);
      expect(ghResp.css).not.toContain('.ad-wrapper');
      expect(ghResp.css).toContain('.google-promo-only');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
