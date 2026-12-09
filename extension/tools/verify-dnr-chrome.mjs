/*
 * Phase F.1 Real-Browser Chrome DNR Verification & Compatibility Matrix.
 * Launches Playwright Chromium / Chrome for Testing with extension/dist loaded
 * in an isolated temporary profile and verifies:
 *   1. Runtime chrome.declarativeNetRequest constants & browser version.
 *   2. GET_DIAGNOSTICS.dnr live telemetry.
 *   3. MASTER_ALLOW_RULE_ID (urlFilter: '|http') matching via testMatchOutcome().
 *   4. All 16 rule priority & action conflict scenarios via testMatchOutcome().
 *   5. Custom rules, site pause/resume, atomic failure preservation, isRegexSupported().
 *   6. Quota boundary probe (5,001 rules on Chrome 120 vs 5,100 safe rules on 121+).
 *   7. Real local HTTP request blocking vs first-party allow.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

function parseArgExe() {
  const arg = process.argv.find((a) => a.startsWith('--exe='));
  return arg ? arg.slice('--exe='.length) : undefined;
}

function resolveChromiumExe() {
  const cliExe = parseArgExe();
  if (cliExe && fs.existsSync(cliExe)) return cliExe;
  if (process.env.PLAYWRIGHT_CHROMIUM_EXE && fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXE)) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXE;
  }
  const cacheRoot = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.cache'), 'ms-playwright');
  if (fs.existsSync(cacheRoot)) {
    const dirs = fs.readdirSync(cacheRoot)
      .filter((d) => d.startsWith('chromium-') && !d.includes('headless'))
      .sort()
      .reverse();
    for (const d of dirs) {
      const winExe = path.join(cacheRoot, d, 'chrome-win64', 'chrome.exe');
      const linuxExe = path.join(cacheRoot, d, 'chrome-linux', 'chrome');
      if (fs.existsSync(winExe)) return winExe;
      if (fs.existsSync(linuxExe)) return linuxExe;
    }
  }
  return chromium.executablePath();
}

function startLocalTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (req.url === '/ads.js') {
        res.setHeader('Content-Type', 'application/javascript');
        res.end('window.__adLoaded = true;');
        return;
      }
      res.end(`<!doctype html><html><body>
        <h1>AUVYQ DNR Test</h1>
        <script src="http://doubleclick.net/ads.js" onerror="window.__adBlocked=true"></script>
      </body></html>`);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : 0 });
    });
  });
}

async function main() {
  assert(fs.existsSync(path.join(distDir, 'manifest.json')), 'dist/manifest.json missing; run npm run build first');
  const exe = resolveChromiumExe();
  assert(fs.existsSync(exe), `Chromium executable not found at ${exe}`);

  const runBench = process.argv.includes('--bench');
  const runQuotaProbe = !process.argv.includes('--skip-quota-probe');
  const { server, port } = await startLocalTestServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auvyq-phase-f-'));
  let context;

  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      executablePath: exe,
      headless: true,
      args: [
        '--headless=new',
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`
      ]
    });

    let sw = context.serviceWorkers()[0];
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 20000 });
    const extId = new URL(sw.url()).host;

    const dash = await context.newPage();
    await dash.goto(`chrome-extension://${extId}/ui/dashboard/dashboard.html`);

    // Wait deterministically for SW lifecycle initialization to finish (enabledRulesets populated)
    await dash.waitForFunction(async () => {
      const resp = await chrome.runtime.sendMessage({ v: 1, requestId: 'init-wait', type: 'GET_DIAGNOSTICS' }).catch(() => null);
      return Boolean(resp?.success && Array.isArray(resp.data?.enabledRulesets) && resp.data.enabledRulesets.length > 0);
    }, { timeout: 15000 });

    const baseReport = await dash.evaluate(async () => {
      const dnr = chrome.declarativeNetRequest;
      const runtimeConstants = {
        MAX_NUMBER_OF_DYNAMIC_RULES: dnr.MAX_NUMBER_OF_DYNAMIC_RULES ?? null,
        MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: dnr.MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES ?? null,
        MAX_NUMBER_OF_SESSION_RULES: dnr.MAX_NUMBER_OF_SESSION_RULES ?? null,
        MAX_NUMBER_OF_UNSAFE_SESSION_RULES: dnr.MAX_NUMBER_OF_UNSAFE_SESSION_RULES ?? null,
        MAX_NUMBER_OF_STATIC_RULESETS: dnr.MAX_NUMBER_OF_STATIC_RULESETS ?? null,
        MAX_NUMBER_OF_ENABLED_STATIC_RULESETS: dnr.MAX_NUMBER_OF_ENABLED_STATIC_RULESETS ?? null,
        GUARANTEED_MINIMUM_STATIC_RULES: dnr.GUARANTEED_MINIMUM_STATIC_RULES ?? null,
        MAX_NUMBER_OF_REGEX_RULES: dnr.MAX_NUMBER_OF_REGEX_RULES ?? null
      };

      const availableStaticRuleCount = typeof dnr.getAvailableStaticRuleCount === 'function'
        ? await dnr.getAvailableStaticRuleCount()
        : null;

      const t0 = performance.now();
      const diagResp = await chrome.runtime.sendMessage({ v: 1, requestId: 'phase-f-diag', type: 'GET_DIAGNOSTICS' });
      const diagnostics = diagResp?.data ?? diagResp;
      const diagnosticsMs = Math.round((performance.now() - t0) * 100) / 100;

      const regexValid = typeof dnr.isRegexSupported === 'function'
        ? await dnr.isRegexSupported({ regex: '^https?://ads\\.example\\.com/', isCaseSensitive: false })
        : null;
      const regexInvalid = typeof dnr.isRegexSupported === 'function'
        ? await dnr.isRegexSupported({ regex: '(?=lookahead)bad', isCaseSensitive: false })
        : null;

      const matchAd = await dnr.testMatchOutcome({
        url: 'https://doubleclick.net/ads.js',
        type: 'script',
        initiator: 'https://news.example.com'
      });
      const matchSafe = await dnr.testMatchOutcome({
        url: 'https://accounts.google.com/signin',
        type: 'main_frame',
        initiator: 'https://accounts.google.com'
      });

      // Verify MASTER_ALLOW_RULE_ID (30000, urlFilter: '|http') in real Chrome DNR
      await chrome.runtime.sendMessage({
        v: 1, requestId: 'master-off', type: 'SET_SETTINGS', payload: { masterEnabled: false }
      });
      const masterHttp = await dnr.testMatchOutcome({ url: 'http://doubleclick.net/ads.js', type: 'script', initiator: 'https://news.example' });
      const masterHttps = await dnr.testMatchOutcome({ url: 'https://doubleclick.net/ads.js', type: 'script', initiator: 'https://news.example' });
      const masterFtp = await dnr.testMatchOutcome({ url: 'ftp://files.example/ads.js', type: 'other', initiator: 'https://news.example' });
      const masterWs = await dnr.testMatchOutcome({ url: 'ws://socket.example/ads', type: 'websocket', initiator: 'https://news.example' });
      const masterEmbedded = await dnr.testMatchOutcome({ url: 'data:text/plain,http://doubleclick.net/ads.js', type: 'other', initiator: 'https://news.example' });
      await chrome.runtime.sendMessage({
        v: 1, requestId: 'master-on', type: 'SET_SETTINGS', payload: { masterEnabled: true }
      });

      return {
        userAgent: navigator.userAgent,
        runtimeConstants,
        availableStaticRuleCount,
        diagnostics,
        diagnosticsMs,
        regexValid,
        regexInvalid,
        matchAdCount: matchAd.matchedRules.length,
        matchSafeCount: matchSafe.matchedRules.length,
        masterAllowCheck: {
          httpMatched30000: masterHttp.matchedRules.some((r) => r.ruleId === 30000),
          httpsMatched30000: masterHttps.matchedRules.some((r) => r.ruleId === 30000),
          ftpMatched30000: masterFtp.matchedRules.some((r) => r.ruleId === 30000),
          wsMatched30000: masterWs.matchedRules.some((r) => r.ruleId === 30000),
          dataEmbeddedMatched30000: masterEmbedded.matchedRules.some((r) => r.ruleId === 30000)
        }
      };
    });

    // Real-browser 16-scenario DNR Priority Matrix via testMatchOutcome()
    const priorityMatrix = await dash.evaluate(async () => {
      const dnr = chrome.declarativeNetRequest;
      const results = {};

      async function withTempRules(dynRules, sesRules, fn) {
        const dynIds = dynRules.map((r) => r.id);
        const sesIds = sesRules.map((r) => r.id);
        if (dynRules.length) await dnr.updateDynamicRules({ removeRuleIds: dynIds, addRules: dynRules });
        if (sesRules.length) await dnr.updateSessionRules({ removeRuleIds: sesIds, addRules: sesRules });
        try {
          return await fn();
        } finally {
          if (dynIds.length) await dnr.updateDynamicRules({ removeRuleIds: dynIds });
          if (sesIds.length) await dnr.updateSessionRules({ removeRuleIds: sesIds });
        }
      }

      const r = (id, priority, type, urlFilter = '||prio-test.example^', extra = {}) => ({
        id,
        priority,
        action: type === 'redirect'
          ? { type: 'redirect', redirect: { extensionPath: '/resources/1x1.gif' } }
          : type === 'modifyHeaders'
            ? { type: 'modifyHeaders', responseHeaders: [{ header: 'X-Auvyq-Test', operation: 'remove' }] }
            : { type },
        condition: { urlFilter, ...extra }
      });

      const matchId = async (url = 'https://prio-test.example/script.js', type = 'script', initiator = 'https://site.example') => {
        const out = await dnr.testMatchOutcome({ url, type, initiator });
        return out.matchedRules.map((m) => m.ruleId);
      };

      // 1. Normal block (1000) vs normal allow (7000)
      results['1_normal_block_vs_allow'] = await withTempRules(
        [r(45001, 1000, 'block'), r(45002, 7000, 'allow')], [], () => matchId()
      );
      // 2. Important block (7500) vs normal allow (7000)
      results['2_important_block_vs_normal_allow'] = await withTempRules(
        [r(45003, 7500, 'block'), r(45004, 7000, 'allow')], [], () => matchId()
      );
      // 3. Important allow (7750) vs normal block (1000)
      results['3_important_allow_vs_normal_block'] = await withTempRules(
        [r(45005, 1000, 'block'), r(45006, 7750, 'allow')], [], () => matchId()
      );
      // 4. Important allow (7750) vs important block (7500)
      results['4_important_allow_vs_important_block'] = await withTempRules(
        [r(45007, 7500, 'block'), r(45008, 7750, 'allow')], [], () => matchId()
      );
      // 5. User allow (9500) vs normal filter block (1000)
      results['5_user_allow_vs_filter_block'] = await withTempRules(
        [r(45009, 1000, 'block'), r(15001, 9500, 'allow')], [], () => matchId()
      );
      // 6. User block (9000) vs user allow (9500)
      results['6_user_block_vs_user_allow'] = await withTempRules(
        [r(15002, 9000, 'block'), r(15003, 9500, 'allow')], [], () => matchId()
      );
      // 7. Site pause (session 10050) vs important ad block (7500)
      results['7_site_pause_vs_ad_block'] = await withTempRules(
        [r(45010, 7500, 'block')], [r(10400, 10050, 'allow')], () => matchId()
      );
      // 8. Site pause (session 10050) vs threat block (session 10989)
      results['8_site_pause_vs_threat_block'] = await withTempRules(
        [], [r(10401, 10050, 'allow'), r(10901, 10989, 'block')], () => matchId()
      );
      // 9. Master allow (30000) vs user custom block (9700)
      results['9_master_allow_vs_user_block'] = await withTempRules(
        [r(15004, 9700, 'block')], [r(29999, 30000, 'allow')], () => matchId()
      );
      // 10. Static block (/ads.js, priority 1) vs dynamic allow (7000)
      results['10_static_block_vs_dynamic_allow'] = await withTempRules(
        [r(45011, 7000, 'allow', '||doubleclick.net/ads.js')], [], () => matchId('https://doubleclick.net/ads.js')
      );
      // 11. Dynamic block (7500) vs session allow (10050)
      results['11_dynamic_block_vs_session_allow'] = await withTempRules(
        [r(45012, 7500, 'block')], [r(10402, 10050, 'allow')], () => matchId()
      );
      // 12. Session block (10989) vs user allow (9900)
      results['12_session_block_vs_user_allow'] = await withTempRules(
        [r(15005, 9900, 'allow')], [r(10902, 10989, 'block')], () => matchId()
      );
      // 13. allowAllRequests (10050) vs lower-priority block (1500)
      results['13_allowAllRequests_vs_block'] = await withTempRules(
        [r(45013, 1500, 'block', '||frame-test.example^')],
        [r(10403, 10050, 'allowAllRequests', '||frame-test.example^', { resourceTypes: ['main_frame', 'sub_frame'] })],
        () => matchId('https://frame-test.example/', 'sub_frame')
      );
      // 14. Same-priority action precedence: allow > block > upgradeScheme > redirect
      results['14_equal_prio_allow_gt_block'] = await withTempRules(
        [r(45014, 500, 'block'), r(45015, 500, 'allow')], [], () => matchId()
      );
      results['14b_equal_prio_block_gt_redirect'] = await withTempRules(
        [r(45016, 500, 'redirect'), r(45017, 500, 'block')], [], () => matchId()
      );
      // 15. Cross-ruleset equal priority: static (main.json #13 '/clicktrack', priority 1) vs dynamic (45018, priority 1) -> allow beats block
      results['15_equal_prio_cross_ruleset'] = await withTempRules(
        [r(45018, 1, 'allow', '/clicktrack')], [], () => matchId('https://unrelated-static-test.invalid/clicktrack')
      );
      // 16. modifyHeaders suppressed by higher allow (10050)
      results['16_modifyHeaders_suppressed_by_allow'] = await withTempRules(
        [r(45019, 1000, 'modifyHeaders')], [r(10404, 10050, 'allow')], () => matchId()
      );

      return results;
    });

    // Atomic failure preservation & site pause/resume & custom rule lifecycle
    const recoveryAndLifecycle = await dash.evaluate(async () => {
      const dnr = chrome.declarativeNetRequest;
      const beforeDyn = await dnr.getDynamicRules();
      let atomicPreserved = false;
      try {
        await dnr.updateDynamicRules({
          addRules: [{ id: -5, priority: 1, action: { type: 'block' }, condition: { urlFilter: '||bad.test^' } }]
        });
      } catch {
        const afterDyn = await dnr.getDynamicRules();
        atomicPreserved = afterDyn.length === beforeDyn.length;
      }

      // Pause & resume site via RPC
      await chrome.runtime.sendMessage({
        v: 1, requestId: 'pause-1', type: 'SET_SITE_PAUSED', payload: { host: 'pause-test.example', paused: true }
      });
      const sesPaused = await dnr.getSessionRules();
      const pauseMatch = await dnr.testMatchOutcome({
        url: 'https://doubleclick.net/ads.js',
        type: 'script',
        initiator: 'https://pause-test.example'
      });
      await chrome.runtime.sendMessage({
        v: 1, requestId: 'pause-0', type: 'SET_SITE_PAUSED', payload: { host: 'pause-test.example', paused: false }
      });
      const sesResumed = await dnr.getSessionRules();

      // Custom rule add & remove via RPC
      const addCustom = await chrome.runtime.sendMessage({
        v: 1, requestId: 'cr-add', type: 'ADD_CUSTOM_RULE', payload: { type: 'network', rawText: '||custom-dnr-test.example^' }
      });
      const customMatch = await dnr.testMatchOutcome({
        url: 'https://custom-dnr-test.example/ad.js',
        type: 'script',
        initiator: 'https://news.example'
      });
      const customId = addCustom?.data?.rule?.id;
      if (customId) {
        await chrome.runtime.sendMessage({
          v: 1, requestId: 'cr-del', type: 'DELETE_CUSTOM_RULE', payload: { id: customId }
        });
      }

      return {
        atomicPreserved,
        sessionRulesWhilePaused: sesPaused.length,
        pauseMatchedAllow: pauseMatch.matchedRules.some((m) => m.ruleId >= 10000 && m.ruleId <= 10499),
        sessionRulesAfterResume: sesResumed.length,
        customRuleBlocked: customMatch.matchedRules.some((m) => m.ruleId >= 10000 && m.ruleId <= 19999)
      };
    });

    // Quota boundary probe (safe dynamic rules: 5,001 vs 5,100)
    let quotaProbe = null;
    if (runQuotaProbe) {
      quotaProbe = await dash.evaluate(async () => {
        const dnr = chrome.declarativeNetRequest;
        const existingCount = (await dnr.getDynamicRules()).length;
        const testIds = Array.from({ length: 5100 }, (_, i) => 50000 + i);
        const testRules = testIds.map((id) => ({
          id,
          priority: 100,
          action: { type: 'block' },
          condition: { urlFilter: `||q${id}.invalid^` }
        }));
        let installed5100 = false;
        let errorMsg = null;
        try {
          await dnr.updateDynamicRules({ addRules: testRules });
          installed5100 = true;
        } catch (err) {
          errorMsg = err instanceof Error ? err.message : String(err);
        } finally {
          await dnr.updateDynamicRules({ removeRuleIds: testIds }).catch(() => undefined);
        }
        return { existingCount, attemptedAdd: testRules.length, installed5100, errorMsg };
      });
    }

    // Real HTTP blocking test on local server
    const webPage = await context.newPage();
    await webPage.goto(`http://127.0.0.1:${port}/`);
    await webPage.waitForTimeout(300);
    const adBlockedInBrowser = await webPage.evaluate(() => Boolean(window.__adBlocked));
    await webPage.close();

    // Assert all real-browser invariants
    assert(baseReport.diagnostics?.dnr, 'GET_DIAGNOSTICS must include dnr object');
    assert.equal(baseReport.regexValid?.isSupported, true, 'valid RE2 regex must be supported');
    assert.equal(baseReport.regexInvalid?.isSupported, false, 'lookahead regex must be rejected');
    assert((baseReport.matchAdCount ?? 0) > 0, 'testMatchOutcome should match ad script');
    assert.equal(baseReport.matchSafeCount, 0, 'testMatchOutcome should not block accounts.google.com');

    assert.equal(baseReport.masterAllowCheck.httpMatched30000, true, 'MASTER_ALLOW must match http://');
    assert.equal(baseReport.masterAllowCheck.httpsMatched30000, true, 'MASTER_ALLOW must match https://');
    assert.equal(baseReport.masterAllowCheck.ftpMatched30000, false, 'MASTER_ALLOW must not match ftp://');
    assert.equal(baseReport.masterAllowCheck.wsMatched30000, false, 'MASTER_ALLOW must not match ws://');
    assert.equal(baseReport.masterAllowCheck.dataEmbeddedMatched30000, false, 'MASTER_ALLOW must not match embedded http in data:');

    assert.deepEqual(priorityMatrix['1_normal_block_vs_allow'], [45002]);
    assert.deepEqual(priorityMatrix['2_important_block_vs_normal_allow'], [45003]);
    assert.deepEqual(priorityMatrix['3_important_allow_vs_normal_block'], [45006]);
    assert.deepEqual(priorityMatrix['4_important_allow_vs_important_block'], [45008]);
    assert.deepEqual(priorityMatrix['5_user_allow_vs_filter_block'], [15001]);
    assert.deepEqual(priorityMatrix['6_user_block_vs_user_allow'], [15003]);
    assert.deepEqual(priorityMatrix['7_site_pause_vs_ad_block'], [10400]);
    assert.deepEqual(priorityMatrix['8_site_pause_vs_threat_block'], [10901]);
    assert.deepEqual(priorityMatrix['9_master_allow_vs_user_block'], [29999]);
    assert.deepEqual(priorityMatrix['10_static_block_vs_dynamic_allow'], [45011]);
    assert.deepEqual(priorityMatrix['11_dynamic_block_vs_session_allow'], [10402]);
    assert.deepEqual(priorityMatrix['12_session_block_vs_user_allow'], [10902]);
    assert.deepEqual(priorityMatrix['13_allowAllRequests_vs_block'], [10403]);
    assert.deepEqual(priorityMatrix['14_equal_prio_allow_gt_block'], [45015]);
    assert.deepEqual(priorityMatrix['14b_equal_prio_block_gt_redirect'], [45017]);
    assert.deepEqual(priorityMatrix['15_equal_prio_cross_ruleset'], [45018]);
    assert.deepEqual(priorityMatrix['16_modifyHeaders_suppressed_by_allow'], [10404]);

    assert.equal(recoveryAndLifecycle.atomicPreserved, true, 'failed updateDynamicRules must preserve existing rules');
    assert.equal(recoveryAndLifecycle.pauseMatchedAllow, true, 'site pause must allow requests');
    assert.equal(recoveryAndLifecycle.sessionRulesAfterResume, 0, 'site resume must clear session rules');
    assert.equal(recoveryAndLifecycle.customRuleBlocked, true, 'custom rule must block matching request');
    assert.equal(adBlockedInBrowser, true, 'real browser page must block http://doubleclick.net/ads.js');

    if (quotaProbe) {
      const browserMajor = Number((baseReport.userAgent.match(/(?:Chrome|HeadlessChrome)\/(\d+)\./) || [])[1] || 0);
      const expectsLargeQuota = (baseReport.runtimeConstants.MAX_NUMBER_OF_DYNAMIC_RULES ?? 0) >= 30000 && browserMajor >= 121;
      if (expectsLargeQuota) {
        assert.equal(quotaProbe.installed5100, true, 'Chrome 121+ must allow >5,000 safe dynamic rules');
        assert.equal(baseReport.diagnostics.dnr.capabilityMode, 'chrome-121-plus', 'Chrome 121+ must resolve chrome-121-plus');
      } else {
        assert.equal(quotaProbe.installed5100, false, 'Chrome 120 must enforce 5,000 dynamic rule ceiling');
        assert.equal(baseReport.diagnostics.dnr.capabilityMode, 'chrome-120', 'Chrome 120 must resolve chrome-120');
        assert.equal(baseReport.diagnostics.dnr.dynamicRulesMax, 5000, 'Chrome 120 must cap dynamicRulesMax at 5000');
      }
    }

    const output = {
      ...baseReport,
      priorityMatrixVerified: Object.keys(priorityMatrix).length,
      recoveryAndLifecycle,
      quotaProbe,
      adBlockedInBrowser
    };
    console.log(JSON.stringify(output, null, 2));

    if (runBench) {
      const benchBundle = await build({
        stdin: {
          contents: `
            import { resolveDnrCapabilities } from './platform-chrome/dnr-adapter/capabilities.js';
            import { validateDnrRulesBatch, allocateDynamicBudget } from './core/quota-manager/quota.js';
            import { classifyDnrError } from './platform-chrome/dnr-adapter/errors.js';
            const dnr = { MAX_NUMBER_OF_DYNAMIC_RULES: 30000, MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: 5000 };
            const t0 = performance.now();
            for (let i = 0; i < 1000; i++) resolveDnrCapabilities({ dnr, userAgent: 'Chrome/158.0.0.0' });
            const capResolveAvgMs = (performance.now() - t0) / 1000;
            const rules = Array.from({ length: 10000 }, (_, i) => ({
              id: 20000 + i, priority: 1000, action: { type: 'block' }, condition: { urlFilter: '||ex' + i + '.test^' }
            }));
            const t1 = performance.now();
            validateDnrRulesBatch(rules, { maxTotal: 29500, maxUnsafe: 4500, maxRegex: 900 });
            const batchValidate10kMs = performance.now() - t1;
            const caps = resolveDnrCapabilities({ dnr });
            const cands = rules.map((r, i) => ({ key: 'k' + i, score: 0.5, category: 'ads', rule: r, cosmeticFallback: null }));
            const t2 = performance.now();
            allocateDynamicBudget({ userRules: [], packCandidates: cands, capabilities: caps });
            const allocateBudget10kMs = performance.now() - t2;
            const t3 = performance.now();
            for (let i = 0; i < 1000; i++) classifyDnrError(new Error('Number of dynamic rules exceeded'));
            const errorClassifyAvgMs = (performance.now() - t3) / 1000;
            export const metrics = {
              capResolveAvgMs: +capResolveAvgMs.toFixed(4),
              batchValidate10kMs: +batchValidate10kMs.toFixed(2),
              allocateBudget10kMs: +allocateBudget10kMs.toFixed(2),
              errorClassifyAvgMs: +errorClassifyAvgMs.toFixed(4)
            };
          `,
          resolveDir: rootDir,
          loader: 'ts'
        },
        bundle: true,
        write: false,
        format: 'esm'
      });
      const benchUrl = `data:text/javascript;base64,${Buffer.from(benchBundle.outputFiles[0].text).toString('base64')}`;
      const { metrics } = await import(benchUrl);
      console.log('MICRO_BENCHMARKS:', JSON.stringify(metrics));
    }
  } finally {
    if (context) await context.close().catch(() => undefined);
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('VERIFY DNR CHROME FAILED:', err);
  process.exit(1);
});
