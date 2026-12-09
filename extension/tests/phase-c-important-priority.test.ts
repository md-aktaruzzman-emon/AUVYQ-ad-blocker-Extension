import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseFilterList, parseFilterListWithStats, diagnoseUnsupportedRule } from '../core/rule-parser/parser.js';
import { compileRules } from '../core/rule-compiler/compiler.js';
import { PRIORITY_RANGES } from '../platform-chrome/dnr-adapter/adapter.js';
import { compileUserRule } from '../core/rule-manager/rule-manager.js';
import { compileFilters } from '../tools/compile-filters.mjs';

describe('Phase C (Task C2) — $important Filter Priority & DNR Precedence', () => {
  it('C2.2: preserves $important metadata in FilterIR without colliding on canonicalKey deduplication', () => {
    const list = [
      '||ad-important.example^',
      '||ad-important.example^$important',
      '@@||ad-important.example^$important'
    ].join('\n');

    const res = parseFilterListWithStats(list, 'important-parse');
    expect(res.rules.length).toBe(3);

    const normalBlock = res.rules.find((r) => r.network?.action === 'block' && r.network?.important !== true);
    const impBlock = res.rules.find((r) => r.network?.action === 'block' && r.network?.important === true);
    const impAllow = res.rules.find((r) => r.network?.action === 'allow' && r.network?.important === true);

    expect(normalBlock).toBeDefined();
    expect(impBlock).toBeDefined();
    expect(impAllow).toBeDefined();
  });

  it('C2.3: enforces exact 4-tier precedence in compiled DNR rules: normal block < normal allow < $important block < @@$important allow', () => {
    const list = [
      '||conflict.example^',
      '@@||conflict.example^',
      '||conflict.example^$important',
      '@@||conflict.example^$important'
    ].join('\n');

    const irs = parseFilterList(list, 'precedence-test');
    const pack = compileRules(irs);

    const allRules = [...pack.dnrRules.ads, ...pack.dnrRules.trackers] as Array<{
      id: number;
      priority: number;
      action: { type: string };
      condition: Record<string, unknown>;
    }>;
    expect(allRules.length).toBe(4);

    const blocks = allRules.filter((r) => r.action.type === 'block').sort((a, b) => a.priority - b.priority);
    const allows = allRules.filter((r) => r.action.type === 'allow').sort((a, b) => a.priority - b.priority);

    const normalBlock = blocks[0];
    const importantBlock = blocks[1];
    const normalAllow = allows[0];
    const importantAllow = allows[1];

    expect(normalBlock.priority).toBeGreaterThanOrEqual(PRIORITY_RANGES.listDynamic.min);
    expect(normalBlock.priority).toBeLessThanOrEqual(6999);

    expect(normalAllow.priority).toBeGreaterThanOrEqual(7000);
    expect(normalAllow.priority).toBeLessThan(importantBlock.priority);

    expect(importantBlock.priority).toBeGreaterThan(normalAllow.priority);
    expect(importantBlock.priority).toBeLessThan(importantAllow.priority);

    expect(importantAllow.priority).toBeLessThanOrEqual(PRIORITY_RANGES.listDynamic.max);
  });

  it('C2.3b: assigns higher priority within user custom rules range (9000-9999) when $important is supplied', () => {
    const normalBlock = compileUserRule('||custom.example^', 10001);
    const normalAllow = compileUserRule('@@||custom.example^', 10002);
    const impBlock = compileUserRule('||custom.example^$important', 10003);
    const impAllow = compileUserRule('@@||custom.example^$important', 10004);

    expect(normalBlock).not.toBeNull();
    expect(normalAllow).not.toBeNull();
    expect(impBlock).not.toBeNull();
    expect(impAllow).not.toBeNull();
    if (!normalBlock || !normalAllow || !impBlock || !impAllow) return;

    const pNormalBlock = normalBlock.priority ?? 0;
    const pNormalAllow = normalAllow.priority ?? 0;
    const pImpBlock = impBlock.priority ?? 0;
    const pImpAllow = impAllow.priority ?? 0;

    expect(pNormalBlock).toBeGreaterThanOrEqual(PRIORITY_RANGES.userCustom.min);
    expect(pNormalBlock).toBeLessThan(pNormalAllow);
    expect(pNormalAllow).toBeLessThan(pImpBlock);
    expect(pImpBlock).toBeLessThan(pImpAllow);
    expect(pImpAllow).toBeLessThanOrEqual(PRIORITY_RANGES.userCustom.max);
  });

  it('C2.4: handles domain-specific $important rules, removeparam $important, and reports explicit unsupported diagnostics', () => {
    const list = [
      '||tracker.example^$domain=news.example',
      '||tracker.example^$important,domain=news.example',
      '||tracker.example^$removeparam=fbclid,important',
      '@@||tracker.example^$domain=news.example'
    ].join('\n');
    const pack = compileRules(parseFilterList(list, 'domain-conflict'));
    const allRules = [...pack.dnrRules.ads, ...pack.dnrRules.trackers] as Array<{
      priority: number;
      action: { type: string };
      condition: { requestDomains?: string[] };
    }>;
    expect(allRules.length).toBe(4);
    const allowRule = allRules.find((r) => r.action.type === 'allow')!;
    const importantBlockOrRedirect = allRules.filter((r) => r.action.type !== 'allow' && r.priority >= 7500);
    expect(importantBlockOrRedirect.length).toBe(2);
    for (const r of importantBlockOrRedirect) {
      expect(r.priority).toBeGreaterThan(allowRule.priority);
    }

    expect(diagnoseUnsupportedRule('example.com#@#.ad')).toBe('cosmetic-exception-unsupported');
    expect(diagnoseUnsupportedRule('||ad.test^$popup')).toBe('unsupported-option:popup');
    expect(diagnoseUnsupportedRule('||ad.test^$removeparam=*')).toBe('invalid-pattern-or-syntax');
    expect(diagnoseUnsupportedRule('||ad.test^$important')).toBeNull();
  });

  it('C2.4b: static compiler assigns 4-tier priorities (1 < 2 < 3 < 4) within bundledStatic bounds', () => {
    const workDir = mkdtempSync(path.join(tmpdir(), 'auvyq-important-static-'));
    try {
      mkdirSync(path.join(workDir, 'vendor', 'lists'), { recursive: true });
      writeFileSync(
        path.join(workDir, 'vendor', 'lists', 'easylist.txt'),
        [
          '||static-conflict.example^',
          '@@||static-conflict.example^',
          '||static-conflict.example^$important',
          '@@||static-conflict.example^$important'
        ].join('\n'),
        'utf8'
      );
      writeFileSync(path.join(workDir, 'vendor', 'lists', 'peter-lowe.txt'), '', 'utf8');
      writeFileSync(path.join(workDir, 'vendor', 'lists', 'easyprivacy.txt'), '', 'utf8');
      writeFileSync(path.join(workDir, 'vendor', 'lists', 'annoyances.txt'), '', 'utf8');

      compileFilters(workDir);
      const compiled = JSON.parse(readFileSync(path.join(workDir, 'rules', 'easylist.json'), 'utf8')) as Array<{
        priority: number;
        action: { type: string };
      }>;
      expect(compiled.map((r) => ({ type: r.action.type, priority: r.priority }))).toEqual([
        { type: 'block', priority: 1 },
        { type: 'allow', priority: 2 },
        { type: 'block', priority: 3 },
        { type: 'allow', priority: 4 }
      ]);
      for (const r of compiled) {
        expect(r.priority).toBeGreaterThanOrEqual(PRIORITY_RANGES.bundledStatic.min);
        expect(r.priority).toBeLessThanOrEqual(PRIORITY_RANGES.bundledStatic.max);
      }
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
