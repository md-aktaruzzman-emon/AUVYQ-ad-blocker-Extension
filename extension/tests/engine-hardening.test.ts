import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validateSelector } from '../core/cosmetic-engine/packs.js';
import { parseFilterList } from '../core/rule-parser/parser.js';
import { compileRules } from '../core/rule-compiler/compiler.js';
import { compileFilters } from '../tools/compile-filters.mjs';

describe('Engine Hardening — TDD Regression Suite for Parser, Cosmetic & DNR Compiler', () => {
  it('accepts valid CSS child combinator (>) selectors in packs.ts while blocking dangerous tokens', () => {
    expect(validateSelector('.feed > .sponsored-card').valid).toBe(true);
    expect(validateSelector('div#main > section > .ad-unit').valid).toBe(true);
    expect(validateSelector('#teaser1[style^="width:autopx;"]').valid).toBe(true);
    expect(validateSelector('.ad<script>').valid).toBe(false);
    expect(validateSelector('div{color:red}').valid).toBe(false);
    expect(validateSelector('div; .injected').valid).toBe(false);
    expect(validateSelector('div[style*="url(http://evil)"]').valid).toBe(false);
  });

  it('parses regex rules ending with $/ without splitting inside the regex pattern', () => {
    const rules = parseFilterList('/^https:\\/\\/ads\\.example\\.com\\/$/', 'regex-test');
    expect(rules.length).toBe(1);
    expect(rules[0]?.network?.pattern.regex).toBe('^https:\\/\\/ads\\.example\\.com\\/$');
  });

  it('compiles non-regex ABP patterns to native urlFilter (not scarce regexFilter quota) and supports 1p/3p options', () => {
    const irs = parseFilterList([
      '/ads.js$script,3p',
      '||cdn.example.com/tracker/pixel.gif$image,1p'
    ].join('\n'), 'urlfilter-test');
    expect(irs.length).toBe(2);
    expect(irs[0]?.network?.match.thirdParty).toBe(true);
    expect(irs[1]?.network?.match.thirdParty).toBe(false);

    const pack = compileRules(irs);
    const all = pack.dnrRules.ads as Array<{ condition: { urlFilter?: string; regexFilter?: string; domainType?: string } }>;
    expect(all.length).toBe(2);
    expect(all.some((r) => r.condition.regexFilter !== undefined)).toBe(false);
    expect(all.some((r) => r.condition.urlFilter === '/ads.js' && r.condition.domainType === 'thirdParty')).toBe(true);
    expect(all.some((r) => r.condition.urlFilter === '||cdn.example.com/tracker/pixel.gif' && r.condition.domainType === 'firstParty')).toBe(true);
  });

  it('strictly rejects unknown network options in compileFilters instead of silently stripping them into overbroad rules', () => {
    const workDir = mkdtempSync(path.join(tmpdir(), 'auvyq-opt-reject-'));
    try {
      mkdirSync(path.join(workDir, 'vendor/lists'), { recursive: true });
      writeFileSync(path.join(workDir, 'vendor/lists/easylist.txt'), [
        '||cdn.example.com^$unknownoption',
        '||site.example^$redirect=noop.mp4',
        '||video.example^$mp4',
        '||valid-ad.example^',
        '||post-tracker.example/beacon$method=post'
      ].join('\n'), 'utf8');
      writeFileSync(path.join(workDir, 'vendor/lists/peter-lowe.txt'), '', 'utf8');
      writeFileSync(path.join(workDir, 'vendor/lists/easyprivacy.txt'), '', 'utf8');
      writeFileSync(path.join(workDir, 'vendor/lists/annoyances.txt'), '', 'utf8');

      const meta = compileFilters(workDir) as {
        statistics: {
          unsupportedSkipped: number;
          totalCompiledDnrRules: number;
        };
      };
      expect(meta.statistics.unsupportedSkipped).toBe(3);
      expect(meta.statistics.totalCompiledDnrRules).toBe(2);
      const compiled = JSON.parse(readFileSync(path.join(workDir, 'rules', 'easylist.json'), 'utf8')) as Array<{
        condition: { urlFilter?: string; requestMethods?: string[] };
      }>;
      const postRule = compiled.find((r) => r.condition.urlFilter === '||post-tracker.example/beacon');
      expect(postRule?.condition.requestMethods).toEqual(['post']);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('handles negated resource types (~script), valid DNR hosts (IP/port fallback), subdomain collapse, and negated cosmetic domains cleanly', () => {
    const workDir = mkdtempSync(path.join(tmpdir(), 'auvyq-hardening-'));
    try {
      mkdirSync(path.join(workDir, 'vendor/lists'), { recursive: true });
      writeFileSync(path.join(workDir, 'vendor/lists/easylist.txt'), [
        '||tracker.example^',
        '||sub.tracker.example^',
        '||192.0.2.10^',
        '||port.example:8080^',
        '||partial.example^$~script,~xmlhttprequest',
        '~trusted.example##.promo-box',
        'news.example,~archive.news.example##.ad-slot'
      ].join('\n'), 'utf8');
      writeFileSync(path.join(workDir, 'vendor/lists/peter-lowe.txt'), '', 'utf8');
      writeFileSync(path.join(workDir, 'vendor/lists/easyprivacy.txt'), '', 'utf8');
      writeFileSync(path.join(workDir, 'vendor/lists/annoyances.txt'), '', 'utf8');

      compileFilters(workDir);
      const compiled = JSON.parse(readFileSync(path.join(workDir, 'rules', 'easylist.json'), 'utf8')) as Array<{
        condition: {
          requestDomains?: string[];
          urlFilter?: string;
          excludedResourceTypes?: string[];
          resourceTypes?: string[];
        };
      }>;
      const specific = JSON.parse(readFileSync(path.join(workDir, 'data', 'cosmetic', 'specific.json'), 'utf8')) as Record<string, string[]>;

      // Pure domain bucket collapsed sub.tracker.example into tracker.example and excluded main_frame
      const trackerRule = compiled.find((r) => r.condition.requestDomains?.includes('tracker.example'));
      expect(trackerRule).toBeDefined();
      expect(trackerRule?.condition.requestDomains).not.toContain('sub.tracker.example');
      expect(trackerRule?.condition.resourceTypes).not.toContain('main_frame');

      // IP and port hosts must never leak into requestDomains (Chrome DNR rejects them)
      for (const r of compiled) {
        for (const d of r.condition.requestDomains ?? []) {
          expect(d).not.toMatch(/192\.0\.2\.10|:/);
        }
      }

      // Negated resource types mapped to excludedResourceTypes
      const exclRule = compiled.find((r) => r.condition.requestDomains?.includes('partial.example'));
      expect(exclRule?.condition.excludedResourceTypes).toEqual(['script', 'xmlhttprequest']);

      // Negated cosmetic domains must never become literal "~domain" keys in specific.json
      expect(Object.keys(specific).some((k) => k.startsWith('~'))).toBe(false);
      expect(specific['news.example']).toBeDefined();
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
