/*
 * Repeatable External Ad-Blocking Benchmark for AUVYQ (adblock.turtlecute.org).
 * Launches an isolated Playwright Chromium profile with extension/dist loaded,
 * verifies AUVYQ state & enabled static rulesets, runs the live benchmark,
 * and records exact blocked/unblocked counts, category results, and console errors.
 *
 * Usage:
 *   node tools/benchmark-turtlecute.mjs [--out=path/to/report.json]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

function resolveChromiumExe() {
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

export async function runTurtlecuteBenchmark(options = {}) {
  assert(fs.existsSync(path.join(distDir, 'manifest.json')), 'dist/manifest.json missing; run npm run build first');
  const exe = resolveChromiumExe();
  assert(fs.existsSync(exe), `Chromium executable not found at ${exe}`);

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auvyq-turtlecute-'));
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
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    const extId = new URL(sw.url()).host;

    // Allow lifecycle ensureInitialized + ruleset sync to settle
    await new Promise((r) => setTimeout(r, 2000));

    const dash = await context.newPage();
    await dash.goto(`chrome-extension://${extId}/ui/dashboard/dashboard.html`);
    const extensionState = await dash.evaluate(async () => {
      const enabledRulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
      const dynamicRules = await chrome.declarativeNetRequest.getDynamicRules();
      const sessionRules = await chrome.declarativeNetRequest.getSessionRules();
      const { settings } = await chrome.storage.local.get('settings');
      const manifest = chrome.runtime.getManifest();
      const hasHostAccess = await chrome.permissions.contains({ origins: ['https://adblock.turtlecute.org/*'] });
      return {
        extensionVersion: manifest.version,
        userAgent: navigator.userAgent,
        enabledRulesets,
        dynamicRulesCount: dynamicRules.length,
        sessionRulesCount: sessionRules.length,
        masterEnabled: settings?.masterEnabled ?? true,
        modules: settings?.modules ?? null,
        hasHostAccess
      };
    });
    await dash.close();

    assert.equal(extensionState.masterEnabled, true, 'AUVYQ master switch must be enabled before benchmarking');
    assert.equal(extensionState.hasHostAccess, true, 'AUVYQ must have host permission for adblock.turtlecute.org');
    assert(extensionState.enabledRulesets.length >= 4, 'Expected active DNR static rulesets');

    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 1000 });

    const reqFailed = [];
    const responses = [];
    const consoleErrors = [];
    const pageErrors = [];

    page.on('requestfailed', (req) => {
      reqFailed.push({
        url: req.url(),
        resourceType: req.resourceType(),
        errorText: req.failure()?.errorText || 'unknown'
      });
    });
    page.on('response', (res) => {
      responses.push({
        url: res.url(),
        status: res.status(),
        resourceType: res.request().resourceType()
      });
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('ERR_BLOCKED_BY_CLIENT')) consoleErrors.push(text);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('https://adblock.turtlecute.org/', { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => {
      const el = document.getElementById('adb_test_r');
      return /Total:\s*\d+/i.test(el?.textContent || '');
    }, { timeout: 60000 });
    await page.waitForTimeout(1000);

    const results = await page.evaluate(() => {
      const summaryText = (document.getElementById('adb_test_r')?.textContent || '').trim();
      const m = summaryText.match(/Total:\s*(\d+)\s+(\d+)\s+blocked\s+(\d+)\s+not blocked/i);
      const total = m ? Number(m[1]) : 0;
      const blocked = m ? Number(m[2]) : 0;
      const notBlocked = m ? Number(m[3]) : 0;

      const cosmetic = {
        staticBlocked: document.getElementById('ct_static')?.classList.contains('_bg-green') ?? false,
        dynamicBlocked: document.getElementById('ct_dynamic')?.classList.contains('_bg-green') ?? false
      };
      const adScripts = {
        adsJsBlocked: document.getElementById('sfa_1')?.classList.contains('_bg-green') ?? false,
        pageadJsBlocked: document.getElementById('sfa_2')?.classList.contains('_bg-green') ?? false
      };

      const categories = {};
      const unblockedHosts = [];
      for (const grid of document.querySelectorAll('#test > .grid')) {
        const catId = grid.id || 'unknown';
        let catBlocked = 0;
        let catTotal = 0;
        const groups = {};
        for (const card of grid.querySelectorAll('.test')) {
          const grpId = card.id || 'unknown';
          const items = [];
          for (const row of card.querySelectorAll(':scope > div > div')) {
            const host = row.querySelector('span')?.textContent?.trim() || '';
            if (!host) continue;
            // green check icon draws a checkmark path with M9 12l2 2 4-4
            const paths = Array.from(row.querySelectorAll('svg path'));
            const isBlocked = paths.some((p) => (p.getAttribute('d') || '').includes('M9 12l2 2 4-4'));
            catTotal++;
            if (isBlocked) catBlocked++;
            else unblockedHosts.push({ category: catId, group: grpId, host });
            items.push({ host, blocked: isBlocked });
          }
          groups[grpId] = items;
        }
        categories[catId] = { blocked: catBlocked, total: catTotal, groups };
      }

      return { summaryText, total, blocked, notBlocked, cosmetic, adScripts, categories, unblockedHosts };
    });

    const blockedByAuvyqNetwork = reqFailed.filter((r) => r.errorText === 'net::ERR_BLOCKED_BY_CLIENT').length;
    const nonClientErrors = reqFailed.filter((r) => r.errorText !== 'net::ERR_BLOCKED_BY_CLIENT');

    const report = {
      capturedAt: new Date().toISOString(),
      extensionState,
      scorePct: results.total > 0 ? Number(((results.blocked / results.total) * 100).toFixed(2)) : 0,
      results,
      networkTelemetry: {
        blockedByClientRequests: blockedByAuvyqNetwork,
        nonClientNetworkFailures: nonClientErrors,
        totalSucceededResponses: responses.length
      },
      unexpectedConsoleErrors: consoleErrors,
      pageErrors
    };

    if (options.outPath) {
      fs.mkdirSync(path.dirname(options.outPath), { recursive: true });
      fs.writeFileSync(options.outPath, JSON.stringify(report, null, 2), 'utf8');
    }

    if (options.screenshotPath) {
      fs.mkdirSync(path.dirname(options.screenshotPath), { recursive: true });
      await page.screenshot({ path: options.screenshotPath, fullPage: true });
    }

    return report;
  } finally {
    if (context) await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && process.argv[1].endsWith('benchmark-turtlecute.mjs')) {
  const outArg = process.argv.find((a) => a.startsWith('--out='));
  const shotArg = process.argv.find((a) => a.startsWith('--screenshot='));
  runTurtlecuteBenchmark({
    outPath: outArg ? path.resolve(outArg.slice(6)) : undefined,
    screenshotPath: shotArg ? path.resolve(shotArg.slice(13)) : undefined
  })
    .then((report) => {
      console.log(`TURTLECUTE_BENCHMARK: ${report.results.blocked}/${report.results.total} (${report.scorePct}%) | Not blocked: ${report.results.notBlocked}`);
      console.log(`Cosmetic: static=${report.results.cosmetic.staticBlocked} dynamic=${report.results.cosmetic.dynamicBlocked} | Scripts: ads.js=${report.results.adScripts.adsJsBlocked} pagead.js=${report.results.adScripts.pageadJsBlocked}`);
      console.log(`Network ERR_BLOCKED_BY_CLIENT: ${report.networkTelemetry.blockedByClientRequests} | Non-AUVYQ failures: ${report.networkTelemetry.nonClientNetworkFailures.length}`);
      if (report.results.unblockedHosts.length > 0) {
        console.log('Unblocked hosts:', report.results.unblockedHosts);
      }
    })
    .catch((err) => {
      console.error('TURTLECUTE_BENCHMARK_FAILED:', err);
      process.exitCode = 1;
    });
}
