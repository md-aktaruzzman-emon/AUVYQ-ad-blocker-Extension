import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { compileFilters } from '../tools/compile-filters.mjs';

describe('Phase D (Task D5) — Expanded Filter-List Validation & Conversion Reporting', () => {
  const extensionDir = resolve(__dirname, '..');

  it('D5.1: records complete provenance, license, maintainer, verification timestamp, and updateStrategy in vendor/sources.json', () => {
    const sources = JSON.parse(readFileSync(resolve(extensionDir, 'vendor/sources.json'), 'utf8')) as {
      version: string;
      sources: Array<{
        id: string;
        maintainer?: string;
        verifiedAt?: string;
        updateStrategy?: string;
        license: string;
        upstreamUrl: string;
      }>;
    };

    for (const src of sources.sources) {
      expect(src.upstreamUrl.startsWith('https://')).toBe(true);
      expect(typeof src.maintainer).toBe('string');
      expect((src.maintainer ?? '').length).toBeGreaterThan(2);
      expect(typeof src.verifiedAt).toBe('string');
      expect(typeof src.updateStrategy).toBe('string');
    }
  });

  it('D5.3: compileFilters enforces RE2 safety, reports unsupported syntax conversions explicitly, and tracks Chrome DNR quota headroom', () => {
    const workDir = mkdtempSync(resolve(tmpdir(), 'auvyq-filter-d5-'));
    try {
      mkdirSync(resolve(workDir, 'vendor/lists'), { recursive: true });
      writeFileSync(
        resolve(workDir, 'vendor/lists/easylist.txt'),
        [
          '||good-ad.example^',
          '||imp-ad.example^$important',
          '/(?<=lookbehind)bad-regex/',
          '||unsupported-csp.example^$csp=script-src',
          'example.com#@#.whitelist-cosmetic:has-text(Sponsored)'
        ].join('\n'),
        'utf8'
      );
      writeFileSync(resolve(workDir, 'vendor/lists/peter-lowe.txt'), '', 'utf8');
      writeFileSync(resolve(workDir, 'vendor/lists/easyprivacy.txt'), '', 'utf8');
      writeFileSync(resolve(workDir, 'vendor/lists/annoyances.txt'), '', 'utf8');

      const meta = compileFilters(workDir) as {
        statistics: {
          unsupportedSkipped: number;
          unsupportedBreakdown: Record<string, number>;
          importantRulesCount?: number;
          dnrQuota?: { guaranteedStaticLimit: number; used: number; remaining: number };
        };
      };

      expect(meta.statistics.unsupportedSkipped).toBe(3);
      expect(meta.statistics.unsupportedBreakdown['regex:invalid-re2']).toBe(1);
      expect(meta.statistics.unsupportedBreakdown['option:csp']).toBe(1);
      expect(meta.statistics.unsupportedBreakdown['cosmetic:exception-unsupported']).toBe(1);
      expect(meta.statistics.importantRulesCount).toBe(1);
      expect(meta.statistics.dnrQuota?.guaranteedStaticLimit).toBe(30000);
      expect(meta.statistics.dnrQuota?.used).toBe(2);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
