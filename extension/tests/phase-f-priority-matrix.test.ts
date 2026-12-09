import { describe, it, expect } from 'vitest';
import { parseFilterList } from '../core/rule-parser/parser.js';
import { compileRules } from '../core/rule-compiler/compiler.js';
import { compileUserRule } from '../core/rule-manager/rule-manager.js';
import { PRIORITY_RANGES } from '../platform-chrome/dnr-adapter/adapter.js';
import { MASTER_ALLOW_RULE_ID } from '../platform-chrome/lifecycle/lifecycle.js';

type DnrRule = chrome.declarativeNetRequest.Rule;

const ACTION_PRECEDENCE: Record<string, number> = {
  allow: 4,
  allowAllRequests: 4,
  block: 3,
  upgradeScheme: 2,
  redirect: 1,
  modifyHeaders: 0
};

/**
 * Models Chrome's documented DNR evaluation order within a single extension:
 * 1. Higher developer-defined priority wins.
 * 2. At equal priority, action precedence applies:
 *    allow / allowAllRequests > block > upgradeScheme > redirect.
 * 3. Static, dynamic, and session rulesets are evaluated together on the same priority scale.
 * 4. modifyHeaders rules are evaluated separately (request-stage & response-stage) unless
 *    a higher-or-equal priority allow / allowAllRequests rule matches.
 */
function evaluateDnrConflict(matchingRules: DnrRule[]): {
  winningAction: string | null;
  winningRule: DnrRule | null;
  modifyHeadersApplied: DnrRule[];
  isDeterministic: boolean;
} {
  if (matchingRules.length === 0) {
    return { winningAction: null, winningRule: null, modifyHeadersApplied: [], isDeterministic: true };
  }

  const nonModifyRules = matchingRules.filter((r) => r.action.type !== 'modifyHeaders');
  const modifyRules = matchingRules.filter((r) => r.action.type === 'modifyHeaders');

  const sorted = nonModifyRules.slice().sort((a, b) => {
    const pDiff = (b.priority ?? 1) - (a.priority ?? 1);
    if (pDiff !== 0) return pDiff;
    return (ACTION_PRECEDENCE[b.action.type] ?? 0) - (ACTION_PRECEDENCE[a.action.type] ?? 0);
  });

  const winner = sorted[0] ?? null;
  const topPriority = winner?.priority ?? 0;
  const topActionPrec = winner ? (ACTION_PRECEDENCE[winner.action.type] ?? 0) : -1;

  // Deterministic if no two rules tie on both priority and action precedence with different actions
  const tiedTop = sorted.filter(
    (r) => (r.priority ?? 1) === topPriority && (ACTION_PRECEDENCE[r.action.type] ?? 0) === topActionPrec
  );
  const isDeterministic = tiedTop.length <= 1 || new Set(tiedTop.map((r) => r.action.type)).size === 1;

  // Chrome applies matching modifyHeaders rules unless a higher-or-equal priority allow/allowAllRequests wins
  const allowBlockedModify =
    winner !== null &&
    (winner.action.type === 'allow' || winner.action.type === 'allowAllRequests');

  const modifyHeadersApplied = allowBlockedModify
    ? modifyRules.filter((m) => (m.priority ?? 1) > topPriority)
    : modifyRules;

  return {
    winningAction: winner?.action.type ?? null,
    winningRule: winner,
    modifyHeadersApplied,
    isDeterministic
  };
}

describe('Phase F — Static, Dynamic, Session & Custom Rule Conflict Matrix (16 Scenarios)', () => {
  it('1. Normal block vs normal allow: normal allow wins', () => {
    const pack = compileRules(parseFilterList('||ad.example^\n@@||ad.example^', 't1'));
    const res = evaluateDnrConflict([...pack.dnrRules.ads, ...pack.dnrRules.trackers] as DnrRule[]);
    expect(res.winningAction).toBe('allow');
  });

  it('2. Important block vs normal allow: $important block wins', () => {
    const pack = compileRules(parseFilterList('||ad.example^$important\n@@||ad.example^', 't2'));
    const res = evaluateDnrConflict([...pack.dnrRules.ads, ...pack.dnrRules.trackers] as DnrRule[]);
    expect(res.winningAction).toBe('block');
  });

  it('3. Important allow vs normal block: @@$important allow wins', () => {
    const pack = compileRules(parseFilterList('||ad.example^\n@@||ad.example^$important', 't3'));
    const res = evaluateDnrConflict([...pack.dnrRules.ads, ...pack.dnrRules.trackers] as DnrRule[]);
    expect(res.winningAction).toBe('allow');
  });

  it('4. Important allow vs important block: @@$important allow wins', () => {
    const pack = compileRules(parseFilterList('||ad.example^$important\n@@||ad.example^$important', 't4'));
    const res = evaluateDnrConflict([...pack.dnrRules.ads, ...pack.dnrRules.trackers] as DnrRule[]);
    expect(res.winningAction).toBe('allow');
  });

  it('5. User allowlist vs normal filter block: user allowlist wins', () => {
    const pack = compileRules(parseFilterList('||ad.example^', 't5'));
    const userAllow = compileUserRule('@@||ad.example^', 10001)!;
    const res = evaluateDnrConflict([...(pack.dnrRules.ads as DnrRule[]), userAllow]);
    expect(res.winningAction).toBe('allow');
    expect(res.winningRule?.id).toBe(10001);
  });

  it('6. User blocklist vs user allowlist: user allowlist (9500) beats user blocklist (9000)', () => {
    const userBlock = compileUserRule('||ad.example^', 10001)!;
    const userAllow = compileUserRule('@@||ad.example^', 10002)!;
    const res = evaluateDnrConflict([userBlock, userAllow]);
    expect(res.winningAction).toBe('allow');
    expect(res.winningRule?.id).toBe(10002);
  });

  it('7. Site pause vs normal ad block: site pause (10050) beats ad block', () => {
    const pack = compileRules(parseFilterList('||ad.example^$important', 't7'));
    const sitePause: DnrRule = {
      id: 10000,
      priority: PRIORITY_RANGES.userSession.min + 50,
      action: { type: 'allow' },
      condition: { initiatorDomains: ['news.example'] }
    };
    const res = evaluateDnrConflict([...(pack.dnrRules.ads as DnrRule[]), sitePause]);
    expect(res.winningAction).toBe('allow');
    expect(res.winningRule?.id).toBe(10000);
  });

  it('8. Site pause vs threat protection: threat block (10989) beats site pause (10050)', () => {
    const sitePause: DnrRule = {
      id: 10000,
      priority: PRIORITY_RANGES.userSession.min + 50,
      action: { type: 'allow' },
      condition: { initiatorDomains: ['phish.example'] }
    };
    const threatBlock: DnrRule = {
      id: 10500,
      priority: PRIORITY_RANGES.userSession.max - 10,
      action: { type: 'block' },
      condition: { requestDomains: ['phish.example'] }
    };
    const res = evaluateDnrConflict([sitePause, threatBlock]);
    expect(res.winningAction).toBe('block');
    expect(res.winningRule?.id).toBe(10500);
  });

  it('9. Master protection disable vs user custom rules: master allow (30000) beats user custom block (9000..9700)', () => {
    const userImpBlock = compileUserRule('||tracker.example^$important', 10001)!;
    const masterAllow: DnrRule = {
      id: MASTER_ALLOW_RULE_ID,
      priority: 30000,
      action: { type: 'allow' },
      condition: { urlFilter: '|http' }
    };
    const res = evaluateDnrConflict([userImpBlock, masterAllow]);
    expect(res.winningAction).toBe('allow');
    expect(res.winningRule?.id).toBe(MASTER_ALLOW_RULE_ID);
  });

  it('10. Static block (priority 1) vs dynamic allow (7000): dynamic allow wins', () => {
    const staticBlock: DnrRule = {
      id: 1,
      priority: 1,
      action: { type: 'block' },
      condition: { urlFilter: '/ads.js' }
    };
    const dynamicAllow: DnrRule = {
      id: 20001,
      priority: 7000,
      action: { type: 'allow' },
      condition: { urlFilter: '/ads.js' }
    };
    const res = evaluateDnrConflict([staticBlock, dynamicAllow]);
    expect(res.winningAction).toBe('allow');
    expect(res.winningRule?.id).toBe(20001);
  });

  it('11. Dynamic block (1000..7749) vs session allow (10050): session allow wins', () => {
    const dynamicBlock: DnrRule = {
      id: 20002,
      priority: 7500,
      action: { type: 'block' },
      condition: { urlFilter: '||cdn.example^' }
    };
    const sessionAllow: DnrRule = {
      id: 10010,
      priority: PRIORITY_RANGES.userSession.min + 50,
      action: { type: 'allow' },
      condition: { initiatorDomains: ['app.example'] }
    };
    const res = evaluateDnrConflict([dynamicBlock, sessionAllow]);
    expect(res.winningAction).toBe('allow');
  });

  it('12. Session block (10989) vs user allow (9500..9900): session threat block wins', () => {
    const userAllow = compileUserRule('@@||malicious.example^$important', 10001)!;
    const sessionBlock: DnrRule = {
      id: 10510,
      priority: PRIORITY_RANGES.userSession.max - 10,
      action: { type: 'block' },
      condition: { requestDomains: ['malicious.example'] }
    };
    const res = evaluateDnrConflict([userAllow, sessionBlock]);
    expect(res.winningAction).toBe('block');
    expect(res.winningRule?.id).toBe(10510);
  });

  it('13. allowAllRequests inheritance within frame hierarchies outranks lower-priority subresource blocks', () => {
    const allowFrameTree: DnrRule = {
      id: 10020,
      priority: PRIORITY_RANGES.userSession.min + 50,
      action: { type: 'allowAllRequests' },
      condition: { requestDomains: ['trusted-frame.example'], resourceTypes: ['main_frame', 'sub_frame'] }
    };
    const subresourceBlock: DnrRule = {
      id: 20050,
      priority: 1500,
      action: { type: 'block' },
      condition: { urlFilter: '||subresource.example^' }
    };
    const res = evaluateDnrConflict([subresourceBlock, allowFrameTree]);
    expect(res.winningAction).toBe('allowAllRequests');
  });

  it('14. Equal-priority action precedence: allow/allowAllRequests > block > upgradeScheme > redirect', () => {
    const redirect: DnrRule = { id: 1, priority: 100, action: { type: 'redirect', redirect: { extensionPath: '/resources/1x1.gif' } }, condition: { urlFilter: '||x.test^' } };
    const upgrade: DnrRule = { id: 2, priority: 100, action: { type: 'upgradeScheme' }, condition: { urlFilter: '||x.test^' } };
    const block: DnrRule = { id: 3, priority: 100, action: { type: 'block' }, condition: { urlFilter: '||x.test^' } };
    const allow: DnrRule = { id: 4, priority: 100, action: { type: 'allow' }, condition: { urlFilter: '||x.test^' } };

    expect(evaluateDnrConflict([redirect, upgrade]).winningAction).toBe('upgradeScheme');
    expect(evaluateDnrConflict([redirect, upgrade, block]).winningAction).toBe('block');
    expect(evaluateDnrConflict([redirect, upgrade, block, allow]).winningAction).toBe('allow');
  });

  it('15. Disjoint priority ranges prevent ambiguous cross-tier ties across static, dynamic, and session rules', () => {
    expect(PRIORITY_RANGES.bundledStatic.max).toBeLessThan(PRIORITY_RANGES.listDynamic.min);
    expect(PRIORITY_RANGES.listDynamic.max).toBeLessThan(PRIORITY_RANGES.hotfix.min);
    expect(PRIORITY_RANGES.hotfix.max).toBeLessThan(PRIORITY_RANGES.userCustom.min);
    expect(PRIORITY_RANGES.userCustom.max).toBeLessThan(PRIORITY_RANGES.userSession.min);

    const staticRule: DnrRule = { id: 1, priority: 4, action: { type: 'redirect', redirect: { extensionPath: '/resources/1x1.gif' } }, condition: { urlFilter: '||x.test^' } };
    const dynamicRule: DnrRule = { id: 20001, priority: 1000, action: { type: 'block' }, condition: { urlFilter: '||x.test^' } };
    const sessionRule: DnrRule = { id: 10000, priority: 10050, action: { type: 'allow' }, condition: { urlFilter: '||x.test^' } };

    const res = evaluateDnrConflict([staticRule, dynamicRule, sessionRule]);
    expect(res.isDeterministic).toBe(true);
    expect(res.winningRule?.id).toBe(10000);
  });

  it('16. modifyHeaders interaction: suppressed by equal/higher allow or allowAllRequests, applied when higher priority', () => {
    const lowModify: DnrRule = {
      id: 20090,
      priority: 1000,
      action: { type: 'modifyHeaders', responseHeaders: [{ header: 'Set-Cookie', operation: 'remove' }] },
      condition: { urlFilter: '||site.example^' }
    };
    const siteAllow: DnrRule = {
      id: 10000,
      priority: 10050,
      action: { type: 'allow' },
      condition: { initiatorDomains: ['site.example'] }
    };
    const higherModify: DnrRule = {
      id: 10990,
      priority: 10990,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'X-Custom', operation: 'remove' }] },
      condition: { urlFilter: '||site.example^' }
    };

    const suppressed = evaluateDnrConflict([lowModify, siteAllow]);
    expect(suppressed.modifyHeadersApplied).toEqual([]);

    const higherApplied = evaluateDnrConflict([lowModify, siteAllow, higherModify]);
    expect(higherApplied.modifyHeadersApplied.map((r) => r.id)).toEqual([10990]);
  });
});
