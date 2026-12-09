import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseFilterList, diagnoseUnsupportedRule } from '../core/rule-parser/parser.js';
import { compileRules } from '../core/rule-compiler/compiler.js';

interface StaticDnrRule {
  id: number;
  priority: number;
  action: { type: string };
  condition: {
    urlFilter?: string;
    regexFilter?: string;
    requestDomains?: string[];
    initiatorDomains?: string[];
    resourceTypes?: string[];
    excludedResourceTypes?: string[];
    domainType?: string;
  };
}

function loadAllCompiledStaticRules(rulesDir: string): StaticDnrRule[] {
  const files = [
    'main.json', 'easylist.json', 'easylist-extra.json',
    'easyprivacy.json', 'easyprivacy-extra.json', 'easyprivacy-extra2.json',
    'annoyances.json', 'ads-trackers.json', 'telemetry.json', 'telemetry-2.json'
  ];
  const all: StaticDnrRule[] = [];
  for (const f of files) {
    const p = path.join(rulesDir, f);
    if (fs.existsSync(p)) {
      all.push(...(JSON.parse(fs.readFileSync(p, 'utf8')) as StaticDnrRule[]));
    }
  }
  return all;
}

function matchesStaticRule(
  rule: StaticDnrRule,
  url: string,
  host: string,
  resourceType: string,
  isThirdParty: boolean
): boolean {
  const c = rule.condition;
  if (c.domainType === 'thirdParty' && !isThirdParty) return false;
  if (c.domainType === 'firstParty' && isThirdParty) return false;
  if (c.initiatorDomains && c.initiatorDomains.length > 0) return false;
  if (c.resourceTypes && !c.resourceTypes.includes(resourceType)) return false;
  if (c.excludedResourceTypes && c.excludedResourceTypes.includes(resourceType)) return false;
  if (c.requestDomains?.some((d) => host === d || host.endsWith(`.${d}`))) return true;
  if (c.urlFilter) {
    const pat = c.urlFilter;
    let reSrc = '';
    let i = 0;
    if (pat.startsWith('||')) { reSrc = '^[a-z][a-z0-9+.-]*://([^/?#]+\\.)?'; i = 2; }
    else if (pat.startsWith('|')) { reSrc = '^'; i = 1; }
    for (; i < pat.length; i++) {
      const ch = pat[i]!;
      if (ch === '^') reSrc += '(?:[^a-zA-Z0-9_.-]|$)';
      else if (ch === '*') reSrc += '.*';
      else if (ch === '|' && i === pat.length - 1) reSrc += '$';
      else reSrc += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    if (new RegExp(reSrc, 'i').test(url)) return true;
  }
  if (c.regexFilter && new RegExp(c.regexFilter).test(url)) return true;
  return false;
}

describe('Phase 8 Local Regression Fixture — Real-World Ad/Tracker/FP Matrix', () => {
  const extensionDir = path.resolve(__dirname, '..');
  const staticRules = loadAllCompiledStaticRules(path.join(extensionDir, 'rules'));
  const genericCss = fs.readFileSync(path.join(extensionDir, 'data/cosmetic/generic.css'), 'utf8');
  const injectorCode = fs.readFileSync(path.join(extensionDir, 'content/cosmetic-injector.js'), 'utf8');

  it('1-2. blocks known ad hosts & previously missed real-world tracker/telemetry hosts', () => {
    const expectedBlockedHosts = [
      'pagead2.googlesyndication.com',
      'adtago.s3.amazonaws.com',
      'analytics.google.com',
      'click.googleanalytics.com',
      'freshmarketer.com',
      'notify.bugsnag.com',
      'browser.sentry-cdn.com',
      'pixel.facebook.com',
      'an.facebook.com',
      'ads-api.twitter.com',
      'ads.pinterest.com',
      'events.reddit.com',
      'ads.youtube.com',
      'log.byteoversea.com',
      'ads.yahoo.com',
      'appmetrica.yandex.ru',
      'iot-eu-logser.realme.com',
      'api.ad.xiaomi.com',
      'adsfs.oppomobile.com',
      'grs.hicloud.com',
      'samsungads.com',
      'metrics.icloud.com'
    ];
    for (const host of expectedBlockedHosts) {
      const url = `https://${host}/fakepage.html`;
      const hit = staticRules.some((r) => r.action.type === 'block' && matchesStaticRule(r, url, host, 'xmlhttprequest', true));
      expect(hit, `Expected host to be blocked by compiled rulesets: ${host}`).toBe(true);
    }
  });

  it('3 & 9. preserves allowed first-party requests and critical auth/payment/CDN/cloud false-positive controls', () => {
    const safeCases = [
      { url: 'https://adblock.turtlecute.org/js/index.js', host: 'adblock.turtlecute.org', type: 'script', thirdParty: false },
      { url: 'https://accounts.google.com/o/oauth2/v2/auth', host: 'accounts.google.com', type: 'main_frame', thirdParty: false },
      { url: 'https://checkout.stripe.com/c/pay/cs_test', host: 'checkout.stripe.com', type: 'main_frame', thirdParty: false },
      { url: 'https://s3.amazonaws.com/docs/public-report.pdf', host: 's3.amazonaws.com', type: 'main_frame', thirdParty: false },
      { url: 'https://cdn.jsdelivr.net/npm/vue@3.3.4/dist/vue.global.prod.js', host: 'cdn.jsdelivr.net', type: 'script', thirdParty: true },
      { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', host: 'www.youtube.com', type: 'main_frame', thirdParty: false }
    ];
    for (const req of safeCases) {
      const hit = staticRules.some((r) => r.action.type === 'block' && matchesStaticRule(r, req.url, req.host, req.type, req.thirdParty));
      expect(hit, `False positive on safe request: ${req.url}`).toBe(false);
    }
  });

  it('4-5. enforces $important block > normal allow and @@$important allow > $important block priority ordering', () => {
    const irs = parseFilterList([
      '||conflict.test^',
      '@@||conflict.test^',
      '||conflict.test^$important',
      '@@||conflict.test^$important'
    ].join('\n'), 'prio');
    const pack = compileRules(irs);
    const rules = pack.dnrRules.ads as StaticDnrRule[];
    const normalAllow = rules.find((r) => r.action.type === 'allow' && r.priority < 7750)!;
    const importantBlock = rules.find((r) => r.action.type === 'block' && r.priority >= 7500)!;
    const importantAllow = rules.find((r) => r.action.type === 'allow' && r.priority >= 7750)!;
    expect(importantBlock.priority).toBeGreaterThan(normalAllow.priority);
    expect(importantAllow.priority).toBeGreaterThan(importantBlock.priority);
  });

  it('6. blocks ad script requests regardless of first-party test placement', () => {
    for (const url of ['https://example.org/js/widget/ads.js', 'https://example.org/js/pagead/show.js', 'https://example.org/js/pagead.js']) {
      const host = new URL(url).hostname;
      const blocked = staticRules.some((r) => r.action.type === 'block' && matchesStaticRule(r, url, host, 'script', false));
      expect(blocked, `Expected ad script to be blocked: ${url}`).toBe(true);
    }
  });

  it('7-8. includes static and dynamic cosmetic ad-container selectors cleanly without root overblocking', () => {
    expect(injectorCode).toContain("'.adsbox'");
    expect(injectorCode).toContain("'.ad-unit'");
    expect(injectorCode).toContain("'.ad-zone'");
    expect(injectorCode).toContain("'.ad-space'");
    expect(genericCss).toContain('.ad-banner{display:none !important}');
    expect(genericCss).not.toMatch(/^body\{/m);
    expect(genericCss).not.toMatch(/^html\{/m);
    expect(genericCss).not.toMatch(/^\*\{/m);
  });

  it('10. cleanly rejects unsupported filter syntax without throwing or creating empty rules', () => {
    expect(diagnoseUnsupportedRule('||site.example^$popup')).toBe('unsupported-option:popup');
    expect(diagnoseUnsupportedRule('||site.example^$csp=script-src')).toBe('unsupported-option:csp=script-src');
    expect(diagnoseUnsupportedRule('/(?<=lookbehind)ad/')).toBe('invalid-pattern-or-syntax');
    expect(diagnoseUnsupportedRule('||site.example^$unknownoption')).toBe('unsupported-option:unknownoption');
  });
});
