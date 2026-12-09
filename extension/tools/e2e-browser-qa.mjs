/*
 * AUVYQ End-to-End Chromium Extension Verification & Accessibility Audit.
 * Loads extension/dist into Playwright Chromium and verifies:
 *   - Service worker boot & RPC execution across all UI surfaces
 *   - Offscreen encrypted backup export/import round-trip (dist/offscreen.html)
 *   - Popup sub-600px vertical fit, zero horizontal overflow, 200% text zoom
 *   - Dashboard 9 panels, light & dark themes, mobile 375px & desktop 1440px, whitelist, custom rules, URL ML inspector
 *   - axe-core WCAG 2.2 AA contrast/a11y checks in both dark & light themes across extension pages
 *   - Site privacy report ?host= & Threat Warning interstitial continue/return flows
 *   - Real webpage cosmetic hiding, pause no-flash, cookie consent auto-decline + opt-out, and element picker Esc cleanup
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const axePath = path.join(rootDir, 'node_modules', 'axe-core', 'axe.min.js');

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

function startFixtureServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (req.url?.startsWith('/consent')) {
        res.end(`<!doctype html><html><body>
          <div id="cmp-consent-prompt" style="width:400px;height:120px;background:#222;color:#fff;">
            Cookie consent banner
            <button id="cmp-reject-btn" onclick="window.__rejected=true;document.getElementById('cmp-consent-prompt').style.display='none';">Reject All</button>
          </div>
          <main id="app-content">Legitimate Site Content</main>
        </body></html>`);
        return;
      }
      res.end(`<!doctype html><html><body>
        <div id="div-gpt-ad-1" class="ad-banner" style="width:300px;height:250px;">Ad slot</div>
        <article id="real-article"><h1>Trusted Content</h1><p>Readable body text.</p></article>
      </body></html>`);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : 0 });
    });
  });
}

async function runAxe(page, label) {
  await page.waitForTimeout(550);
  const results = await page.evaluate(async () => {
    return window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }
    });
  });
  const criticalOrSerious = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  if (criticalOrSerious.length > 0) {
    const summary = criticalOrSerious.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(',')).join(' | ')}`).join('\n');
    throw new Error(`axe-core violations on ${label}:\n${summary}`);
  }
}

async function verifyOnboarding(context, extUrl, attachErrorCollectors) {
  const obPage = await context.newPage();
  attachErrorCollectors(obPage, 'onboarding');
  await obPage.setViewportSize({ width: 1280, height: 800 });
  await obPage.goto(extUrl('ui/onboarding/onboarding.html'));
  await obPage.waitForSelector('#step-1.active');
  const stepIndicatorText = await obPage.textContent('#step-indicator');
  assert.equal(stepIndicatorText?.trim(), 'Step 1 of 3');
  const obDotsRect = await obPage.locator('.progress').boundingBox();
  assert(obDotsRect && obDotsRect.y + obDotsRect.height <= 800, `Onboarding dots clipped at y=${obDotsRect?.y}`);
  await runAxe(obPage, 'onboarding-step1');
  await obPage.click('[data-next="2"]');
  await obPage.waitForSelector('#step-2.active');
  await obPage.keyboard.press('ArrowDown');
  await obPage.click('[data-next="3"]');
  await obPage.waitForSelector('#step-3.active');
  const [newDashFromOb] = await Promise.all([
    context.waitForEvent('page'),
    obPage.click('#finish')
  ]);
  await newDashFromOb.waitForLoadState('domcontentloaded');
  await newDashFromOb.close();
  await obPage.close();
}

async function verifyPopup(context, extUrl, attachErrorCollectors) {
  const popup = await context.newPage();
  attachErrorCollectors(popup, 'popup');
  await popup.setViewportSize({ width: 365, height: 600 });
  await popup.goto(extUrl('ui/popup/popup.html'));
  await popup.waitForSelector('#master-switch[aria-checked="true"]');
  const popupBox = await popup.evaluate(() => ({
    scrollHeight: document.documentElement.scrollHeight,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    version: document.getElementById('brand-version')?.textContent?.trim(),
    footerVisible: (() => {
      const r = document.querySelector('.popup-footer')?.getBoundingClientRect();
      return Boolean(r && r.bottom <= 600);
    })()
  }));
  assert(popupBox.version?.startsWith('v0.4.'), `Expected popup version v0.4.x, got ${popupBox.version}`);
  assert(popupBox.scrollWidth <= popupBox.clientWidth, `Popup horizontal overflow: ${popupBox.scrollWidth} > ${popupBox.clientWidth}`);
  assert(popupBox.scrollHeight <= 600, `Popup vertical overflow: ${popupBox.scrollHeight} > 600px`);
  assert(popupBox.footerVisible, 'Popup footer must remain visible above 600px fold');

  const initialTheme = await popup.evaluate(() => document.documentElement.getAttribute('data-theme') || 'dark');
  const toggledTheme = initialTheme === 'dark' ? 'light' : 'dark';
  await runAxe(popup, `popup-${initialTheme}`);

  await popup.click('#theme-toggle-btn');
  await popup.waitForFunction((expected) => document.documentElement.getAttribute('data-theme') === expected, toggledTheme);
  await runAxe(popup, `popup-${toggledTheme}`);

  await popup.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  const zoomOverflow = await popup.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert.equal(zoomOverflow, false, 'Popup must not overflow horizontally at 200% zoom');
  await popup.click('#theme-toggle-btn');
  await popup.close();
}

async function verifyDashboard(context, extUrl, userDataDir, attachErrorCollectors) {
  const dash = await context.newPage();
  attachErrorCollectors(dash, 'dashboard');
  await dash.setViewportSize({ width: 1440, height: 900 });
  await dash.goto(extUrl('ui/dashboard/dashboard.html'));
  await dash.waitForSelector('#about-static-rules', { state: 'attached' });
  await dash.waitForFunction(() => {
    const txt = document.getElementById('about-static-rules')?.textContent || '';
    const m = txt.match(/(\d+)/);
    return m !== null && Number(m[1]) >= 815;
  });

  const domNestingOk = await dash.evaluate(() => (
    Boolean(document.getElementById('panel-threats')?.contains(document.getElementById('ai-inspect-btn'))) &&
    Boolean(document.getElementById('panel-reports')?.contains(document.getElementById('open-site-report'))) &&
    Boolean(document.getElementById('panel-settings')?.contains(document.getElementById('backup-export'))) &&
    Boolean(document.getElementById('panel-about')?.contains(document.getElementById('about-static-rules')))
  ));
  assert.equal(domNestingOk, true, 'Dashboard sections have unexpected DOM panel nesting');

  const heroChecks = await dash.evaluate(() => ({
    pillWidth: document.getElementById('overview-state')?.getBoundingClientRect().width ?? 0,
    metaWidth: document.querySelector('.hero-meta')?.getBoundingClientRect().width ?? 0
  }));
  assert(heroChecks.pillWidth < heroChecks.metaWidth * 0.5, `Protected pill stretched (${heroChecks.pillWidth} vs ${heroChecks.metaWidth})`);

  const sections = ['overview', 'protection', 'activity', 'custom-rules', 'cookies', 'threats', 'reports', 'settings', 'about'];
  for (const sec of sections) {
    await dash.click(`.auvyq-nav-item[data-section="${sec}"]`);
    await dash.waitForSelector(`#panel-${sec}.active`);
    const ov = await dash.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(ov, false, `Dashboard desktop horizontal overflow on panel ${sec}`);
  }

  await dash.click('.auvyq-nav-item[data-section="threats"]');
  await dash.waitForFunction(() => {
    const txt = document.getElementById('ai-model-telemetry')?.textContent || '';
    return txt.includes('2.1.0-int8-lr') && txt.includes('KB artifact');
  });
  await dash.fill('#ai-inspect-input', 'https://paypal-security-update.xyz/login?token=secret12345');
  await dash.click('#ai-inspect-btn');
  await dash.waitForSelector('#ai-inspect-result.is-visible .ai-result-box');
  await dash.waitForFunction(() => (document.getElementById('ai-inspect-result')?.textContent || '').includes('param(s) scrubbed'));

  await dash.click('.auvyq-nav-item[data-section="activity"]');
  await dash.waitForSelector('#ai-privacy-advisor-card');

  await dash.click('.auvyq-nav-item[data-section="custom-rules"]');
  await dash.waitForSelector('#ai-fp-diagnostics-card');
  await dash.fill('#custom-rule-pattern', '.e2e-test-banner');
  await dash.click('#save-custom-rule-btn');
  await dash.waitForFunction(() => document.getElementById('custom-rules-list')?.textContent?.includes('.e2e-test-banner'));

  // Export + Import encrypted backup via offscreen.html
  await dash.click('.auvyq-nav-item[data-section="settings"]');
  await dash.fill('#backup-password', 'StrongTestPass123!');
  const [dl1] = await Promise.all([dash.waitForEvent('download'), dash.click('#backup-export')]);
  const backupFilePath = path.join(userDataDir, 'test-backup.auvyq');
  await dl1.saveAs(backupFilePath);
  assert(fs.statSync(backupFilePath).size > 32, 'Encrypted backup file should not be empty');
  await dash.waitForFunction(() => document.getElementById('backup-status')?.textContent === 'Backup exported.');

  await dash.setInputFiles('#backup-file', backupFilePath);
  await dash.waitForFunction(() => (document.getElementById('backup-status')?.textContent || '').startsWith('Backup imported ('));

  // Run WCAG 2.2 AA audit in both light and dark themes across primary interactive panels
  for (const theme of ['light', 'dark']) {
    await dash.click('.auvyq-nav-item[data-section="settings"]');
    await dash.selectOption('#theme-select', theme);
    await dash.waitForFunction((t) => document.documentElement.getAttribute('data-theme') === t, theme);
    for (const panel of ['overview', 'activity', 'custom-rules', 'threats', 'cookies', 'settings']) {
      await dash.click(`.auvyq-nav-item[data-section="${panel}"]`);
      await dash.waitForSelector(`#panel-${panel}.active`);
      await runAxe(dash, `dashboard-${panel}-${theme}`);
    }
  }

  // Toggle AI opt-out switch cleanly in Settings and restore
  await dash.click('.auvyq-nav-item[data-section="settings"]');
  await dash.click('#ai-enabled-switch');
  await dash.waitForSelector('#ai-enabled-switch[aria-checked="false"]');
  await dash.click('#ai-enabled-switch');
  await dash.waitForSelector('#ai-enabled-switch[aria-checked="true"]');

  // Mobile 375x812 gauge containment check
  await dash.click('.auvyq-nav-item[data-section="overview"]');
  await dash.setViewportSize({ width: 375, height: 812 });
  const mobileCheck = await dash.evaluate(() => {
    const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    const card = document.querySelector('.privacy-overview-card')?.getBoundingClientRect();
    const gauge = document.querySelector('.privacy-card-gauge')?.getBoundingClientRect();
    return {
      overflow,
      gaugeContained: Boolean(card && gauge && gauge.right <= card.right + 1)
    };
  });
  assert.equal(mobileCheck.overflow, false, 'Dashboard 375px mobile overflow detected');
  assert.equal(mobileCheck.gaugeContained, true, 'Dashboard 375px .privacy-card-gauge overflows card border');
  return dash;
}

async function verifyReportAndThreatInterstitial(context, extUrl, dash, port, attachErrorCollectors) {
  const reportPage = await context.newPage();
  attachErrorCollectors(reportPage, 'report');
  await reportPage.goto(extUrl('ui/site-report/report.html?host=example.com'));
  await reportPage.waitForFunction(() => document.getElementById('report-host')?.textContent?.trim() === 'example.com');
  await runAxe(reportPage, 'site-report');
  await reportPage.close();

  const threatTab = await context.newPage();
  attachErrorCollectors(threatTab, 'threat-warning');
  const returnUrl = `http://127.0.0.1:${port}/?safe=1`;
  // Use a non-HTTP(S) URL while seeding session threat state so async assessNavigation
  // on http://127.0.0.1 cannot race and clear tabThreats:${tabId} before warning.html loads.
  const seedUrl = 'about:blank?auvyq-threat-seed=1';
  await threatTab.goto(seedUrl);
  const targetTabId = await dash.evaluate(async ({ expectedSeedUrl, targetReturnUrl }) => {
    const tabs = await chrome.tabs.query({});
    const match = tabs.find((t) => t.url === expectedSeedUrl);
    if (!match?.id) throw new Error('threat test tab not found');
    const state = {
      host: '127.0.0.1',
      url: targetReturnUrl,
      risk: { score: 80, severity: 'high', reasons: ['Brand lookalike test signal'], confidence: 0.9 },
      stage: 'warned'
    };
    await chrome.storage.session.set({ [`tabThreats:${match.id}`]: JSON.stringify(state) });
    return match.id;
  }, { expectedSeedUrl: seedUrl, targetReturnUrl: returnUrl });

  await threatTab.goto(extUrl(`ui/threat-warning/warning.html?tabId=${targetTabId}&intent=continue`));
  await threatTab.waitForFunction(() => document.getElementById('tw-host')?.textContent?.trim() === '127.0.0.1');
  await runAxe(threatTab, 'threat-warning');
  await threatTab.click('#tw-continue');
  await threatTab.waitForURL((u) => u.href === returnUrl);
  await threatTab.close();
}

async function verifyWebFlows(context, dash, port) {
  // 1. Cosmetic hiding + Pause no-flash + Element Picker Esc cleanup
  const webPage = await context.newPage();
  await webPage.goto(`http://127.0.0.1:${port}/`);
  await webPage.waitForTimeout(300);
  const adHidden = await webPage.evaluate(() => getComputedStyle(document.getElementById('div-gpt-ad-1')).display === 'none');
  assert.equal(adHidden, true, 'Ad element must be hidden cosmetically on active sites');

  const webTabId = await dash.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url === u)?.id;
  }, `http://127.0.0.1:${port}/`);

  await dash.evaluate(async (tid) => {
    await chrome.runtime.sendMessage({ v: 1, type: 'START_ELEMENT_PICKER', requestId: 'e2e-picker', payload: { tabId: tid } });
  }, webTabId);
  await webPage.waitForSelector('#auvyq-element-picker-host', { state: 'attached' });
  await webPage.keyboard.press('Escape');
  await webPage.waitForFunction(() => document.getElementById('auvyq-element-picker-host') === null);

  await dash.evaluate(async () => {
    await chrome.runtime.sendMessage({
      v: 1,
      type: 'SET_SITE_PAUSED',
      requestId: 'e2e-pause',
      payload: { host: '127.0.0.1', paused: true, durationMinutes: 15 }
    });
  });
  await dash.click('.auvyq-nav-item[data-section="settings"]');
  await dash.waitForFunction(() => document.getElementById('whitelist-sites-list')?.textContent?.includes('127.0.0.1'));

  await webPage.reload();
  await webPage.waitForTimeout(300);
  const adVisibleWhenPaused = await webPage.evaluate(() => getComputedStyle(document.getElementById('div-gpt-ad-1')).display !== 'none');
  assert.equal(adVisibleWhenPaused, true, 'Paused host must not hide elements');

  // Unpause & ensure annoyances + autoDeclineCookies are enabled before checking Cookie Consent Assistant
  await dash.evaluate(async () => {
    await chrome.runtime.sendMessage({
      v: 1,
      type: 'SET_SITE_PAUSED',
      requestId: 'e2e-unpause',
      payload: { host: '127.0.0.1', paused: false }
    });
    await chrome.runtime.sendMessage({
      v: 1,
      type: 'SET_SETTINGS',
      requestId: 'e2e-enable-consent',
      payload: { modules: { annoyances: true }, autoDeclineCookies: true }
    });
  });

  // 2. Cookie Consent Auto-Decline + Opt-out verification
  await webPage.goto(`http://127.0.0.1:${port}/consent`);
  await webPage.waitForFunction(() => window.__rejected === true, { timeout: 5000 });

  await dash.evaluate(async () => {
    await chrome.runtime.sendMessage({
      v: 1,
      type: 'SET_SETTINGS',
      requestId: 'e2e-optout-cookie',
      payload: { perSite: { '127.0.0.1': { paused: false, allowlist: [], disableCookieAssistant: true } } }
    });
  });
  await webPage.reload();
  await webPage.waitForTimeout(600);
  const rejectedAfterOptOut = await webPage.evaluate(() => window.__rejected === true);
  assert.equal(rejectedAfterOptOut, false, 'Consent assistant must respect per-site disableCookieAssistant opt-out');
  await webPage.close();
}

async function verifyPhaseBHardening(context, dash, port) {
  // 1. Verify no DOM-event / authNonce leakage or forged scriptlet/FP takeover on web navigation
  const probePage = await context.newPage();
  await probePage.addInitScript(() => {
    window.__capturedEvents = [];
    for (const evName of ['auvyq-scriptlet-ready', 'auvyq-fp-ready', 'auvyq-scriptlets', 'auvyq-fp-config']) {
      document.addEventListener(evName, (ev) => {
        window.__capturedEvents.push({ type: evName, detail: ev?.detail ?? null });
      }, true);
    }
  });
  await probePage.goto(`http://127.0.0.1:${port}/`);
  await probePage.waitForTimeout(250);

  const boundaryAudit = await probePage.evaluate(() => {
    // Attempt forged DOM CustomEvents that legacy pre-Phase-B listeners would accept
    document.dispatchEvent(new CustomEvent('auvyq-scriptlets', {
      detail: { authNonce: 'forged', entries: [{ name: 'set-constant', args: ['__forgedByPage', 'true'] }] }
    }));
    document.dispatchEvent(new CustomEvent('auvyq-fp-config', {
      detail: { authNonce: 'forged', flags: { webgl: false, navigator: false } }
    }));
    return {
      capturedCount: window.__capturedEvents.filter((e) => e.type === 'auvyq-scriptlet-ready' || e.type === 'auvyq-fp-ready').length,
      forgedApplied: '__forgedByPage' in window
    };
  });
  assert.equal(boundaryAudit.capturedCount, 0, 'Extension must never broadcast scriptlet/FP handshake events in page DOM');
  assert.equal(boundaryAudit.forgedApplied, false, 'Forged CustomEvent must not execute scriptlets in MAIN world');
  await probePage.close();

  // 2. Verify Phase C live Chromium cosmetic DOM mutation performance & popup timer snapshot contract
  const perfPage = await context.newPage();
  await perfPage.goto(`http://127.0.0.1:${port}/`);
  await perfPage.waitForTimeout(200);
  const perfResult = await perfPage.evaluate(async () => {
    const start = performance.now();
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 1500; i++) {
      const card = document.createElement('article');
      card.className = 'legit-story';
      card.textContent = `Article ${i}`;
      frag.appendChild(card);
    }
    document.body.appendChild(frag);

    const injectedAds = [];
    for (let b = 0; b < 25; b++) {
      const wrap = document.createElement('section');
      const ad = document.createElement('div');
      ad.className = 'ad-banner dynamic-bench-ad';
      ad.textContent = `Ad ${b}`;
      wrap.appendChild(ad);
      document.body.appendChild(wrap);
      injectedAds.push(ad);
      await new Promise((r) => setTimeout(r, 0));
    }
    await new Promise((r) => requestAnimationFrame(() => r()));
    const elapsedMs = Math.round((performance.now() - start) * 100) / 100;
    const hiddenAds = injectedAds.filter((el) => getComputedStyle(el).display === 'none').length;
    const legitVisible = getComputedStyle(document.querySelector('.legit-story')).display !== 'none';
    return { elapsedMs, hiddenAds, totalAds: injectedAds.length, legitVisible };
  });
  assert.equal(perfResult.hiddenAds, perfResult.totalAds, 'All dynamically inserted nested ad banners must remain hidden');
  assert.equal(perfResult.legitVisible, true, 'Legitimate article nodes must remain visible');

  // Verify live MV3 GET_SNAPSHOT pause countdown timestamp while 127.0.0.1 is the active tab
  await perfPage.bringToFront();
  await dash.evaluate(async () => {
    await chrome.runtime.sendMessage({
      v: 1,
      type: 'SET_SITE_PAUSED',
      requestId: 'phase-c-pause',
      payload: { host: '127.0.0.1', paused: true, durationMinutes: 60 }
    });
  });
  const pausedSnap = await dash.evaluate(async () => chrome.runtime.sendMessage({
    v: 1,
    type: 'GET_SNAPSHOT',
    requestId: 'phase-c-snap-paused'
  }));
  assert.equal(pausedSnap?.success, true);
  assert.equal(pausedSnap?.data?.sitePaused, true, 'GET_SNAPSHOT must reflect paused state on active tab');
  assert.equal(typeof pausedSnap?.data?.pausedUntil, 'number', 'GET_SNAPSHOT must expose numeric pausedUntil timestamp');
  assert(pausedSnap?.data?.remainingSeconds > 3500 && pausedSnap?.data?.remainingSeconds <= 3600,
    `Expected ~3600 remainingSeconds, got ${pausedSnap?.data?.remainingSeconds}`);

  // Resume early and confirm countdown clears cleanly
  await dash.evaluate(async () => {
    await chrome.runtime.sendMessage({
      v: 1,
      type: 'SET_SITE_PAUSED',
      requestId: 'phase-c-resume',
      payload: { host: '127.0.0.1', paused: false }
    });
  });
  const resumedSnap = await dash.evaluate(async () => chrome.runtime.sendMessage({
    v: 1,
    type: 'GET_SNAPSHOT',
    requestId: 'phase-c-snap-resumed'
  }));
  assert.equal(resumedSnap?.data?.sitePaused, false);
  assert.equal(resumedSnap?.data?.pausedUntil, null);
  assert.equal(resumedSnap?.data?.remainingSeconds, null);
  await perfPage.close();

  // Verify Cookie Panel renders clean after unified classifier integration
  await dash.setViewportSize({ width: 1440, height: 900 });
  await dash.click('.auvyq-nav-item[data-section="cookies"]');
  await dash.waitForSelector('#panel-cookies.active');
  console.log(`CHROMIUM_COSMETIC_BENCHMARK_MS=${perfResult.elapsedMs} HIDDEN=${perfResult.hiddenAds}/${perfResult.totalAds}`);

  // 3. Verify two-step Factory Reset modal accessibility, confirmation gating, and full data clearing
  await dash.setViewportSize({ width: 1440, height: 900 });
  await dash.click('.auvyq-nav-item[data-section="settings"]');
  await dash.waitForSelector('#panel-settings.active');
  await dash.click('#clear-data');
  await dash.waitForSelector('#clear-data-dialog.open');

  const gateInitial = await dash.evaluate(() => ({
    checked: Boolean(document.getElementById('confirm-clear-ack')?.checked),
    btnDisabled: Boolean(document.getElementById('confirm-clear-btn')?.disabled),
    hasBreakdown: Boolean(document.querySelector('#clear-data-dialog .clear-reset-breakdown'))
  }));
  assert.equal(gateInitial.checked, false, 'Factory reset acknowledgement checkbox must start unchecked');
  assert.equal(gateInitial.btnDisabled, true, 'Confirm reset button must remain disabled until acknowledgement is checked');
  assert.equal(gateInitial.hasBreakdown, true, 'Factory reset dialog must display affected data categories');

  await runAxe(dash, 'clear-data-dialog');

  await dash.check('#confirm-clear-ack');
  const gateUnlocked = await dash.evaluate(() => Boolean(document.getElementById('confirm-clear-btn')?.disabled));
  assert.equal(gateUnlocked, false, 'Confirm reset button must enable once acknowledgement is checked');

  await dash.click('#confirm-clear-btn');
  await dash.waitForFunction(() => !document.getElementById('clear-data-dialog')?.classList.contains('open'));

  // Verify custom rules and paused host state were genuinely wiped across storage and refreshed UI
  await dash.click('.auvyq-nav-item[data-section="custom-rules"]');
  await dash.waitForSelector('#panel-custom-rules.active');
  const customRulesText = await dash.evaluate(() => document.getElementById('custom-rules-list')?.textContent || '');
  assert.equal(customRulesText.includes('.e2e-test-banner'), false, 'Factory reset must wipe saved custom rules from storage and UI');

  const postResetStorage = await dash.evaluate(async () => {
    const data = await chrome.storage.local.get(['customRules', 'settings', 'auvyq_cosmetic_bypass', 'snapshots', 'siteStats', 'threatLog']);
    return data;
  });
  assert.equal(postResetStorage.customRules, undefined, 'customRules key must be removed on reset');
  assert.equal(postResetStorage.snapshots, undefined, 'snapshots key must be removed on reset');
  assert.equal(postResetStorage.siteStats, undefined, 'siteStats key must be removed on reset');
  assert.equal(postResetStorage.threatLog, undefined, 'threatLog key must be removed on reset');
  assert.deepEqual(postResetStorage.auvyq_cosmetic_bypass, {
    masterEnabled: true,
    cosmeticEnabled: true,
    pausedHosts: []
  }, 'auvyq_cosmetic_bypass must be reset to clean defaults with zero pausedHosts');
  assert.equal(postResetStorage.settings?.preset, 'balanced', 'Settings must restore to balanced default preset');
}

async function main() {
  assert(fs.existsSync(path.join(distDir, 'offscreen.html')), 'dist/offscreen.html must exist before running E2E');
  const exe = resolveChromiumExe();
  assert(fs.existsSync(exe), `Chromium executable not found at ${exe}`);

  const { server, port } = await startFixtureServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auvyq-e2e-'));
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
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 10000 });
    const axeSource = fs.readFileSync(axePath, 'utf8');
    await context.addInitScript({ content: `if (location.protocol === 'chrome-extension:') {\n${axeSource}\n}` });

    const extId = new URL(sw.url()).host;
    const extUrl = (p) => `chrome-extension://${extId}/${p}`;
    const errors = [];
    const attachErrorCollectors = (page, name) => {
      page.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`${name} console.error: ${msg.text()}`);
      });
    };

    await verifyOnboarding(context, extUrl, attachErrorCollectors);
    await verifyPopup(context, extUrl, attachErrorCollectors);
    const dash = await verifyDashboard(context, extUrl, userDataDir, attachErrorCollectors);
    await verifyReportAndThreatInterstitial(context, extUrl, dash, port, attachErrorCollectors);
    await verifyWebFlows(context, dash, port);
    await verifyPhaseBHardening(context, dash, port);

    assert.equal(errors.length, 0, `Unexpected runtime/console errors:\n${errors.join('\n')}`);
    console.log('E2E BROWSER QA PASSED: All surfaces, dark/light axe WCAG 2.2 AA, offscreen backup round-trip, consent opt-out, threat interstitial, element picker, scriptlet boundary, Phase C cosmetic/timer checks, and factory reset verified.');
  } finally {
    if (context) await context.close();
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('E2E BROWSER QA FAILED:', err);
  process.exitCode = 1;
});
