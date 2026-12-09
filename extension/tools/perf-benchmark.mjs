/*
 * AUVYQ Phase E Performance, Resource & Website Compatibility Benchmark.
 * Launches the production extension/dist build in clean Chromium MV3 and
 * measures real bundle footprint, service-worker wake/RPC latencies, DNR
 * quota & ruleset-switching timings, cosmetic/DOM mutation latency, CDP memory
 * usage, and controlled website-compatibility workflows.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { compileFilters } from './compile-filters.mjs';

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

function measureDistFootprint() {
  let totalBytes = 0;
  let fileCount = 0;
  let largestFile = { rel: '', bytes: 0 };
  let sourceMapCount = 0;

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '_metadata') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const size = fs.statSync(full).size;
        const rel = path.relative(distDir, full).replace(/\\/g, '/');
        totalBytes += size;
        fileCount += 1;
        if (rel.endsWith('.map')) sourceMapCount += 1;
        if (size > largestFile.bytes) largestFile = { rel, bytes: size };
      }
    }
  }
  walk(distDir);
  return {
    totalBytes,
    fileCount,
    swBytes: fs.statSync(path.join(distDir, 'sw.js')).size,
    offscreenBytes: fs.statSync(path.join(distDir, 'offscreen.js')).size,
    largestFile,
    sourceMapCount
  };
}

function startCompatServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');

      if (reqUrl.pathname === '/login') {
        res.end(`<!doctype html><html><body>
          <main id="login-card">
            <h1>Account Sign In</h1>
            <form id="login-form" onsubmit="event.preventDefault();window.__loginOk=true;document.getElementById('status').textContent='signed-in';">
              <label>Email <input id="email" type="email" value="user@example.com" /></label>
              <label>Password <input id="password" type="password" value="hunter222" /></label>
              <button id="login-btn" type="submit">Sign In</button>
            </form>
            <div id="status">ready</div>
          </main>
        </body></html>`);
        return;
      }

      if (reqUrl.pathname === '/cart') {
        res.end(`<!doctype html><html><body>
          <main id="checkout-page">
            <h1>Shopping Bag</h1>
            <p id="query-params">${reqUrl.search}</p>
            <div class="product-row" data-sku="sku-100">Privacy Router — $99</div>
            <button id="checkout-btn" type="button" onclick="window.__checkoutOk=true;">Proceed to Checkout</button>
          </main>
        </body></html>`);
        return;
      }

      if (reqUrl.pathname === '/video') {
        res.end(`<!doctype html><html><body>
          <main id="watch-page">
            <div class="player-shell">
              <video id="main-video" width="640" height="360" controls poster="data:image/gif;base64,R0lGODlhAQABAAAAACw="></video>
              <div class="video-controls"><button id="play-toggle">Play</button></div>
            </div>
            <div id="player-ad-slot" class="ytd-action-companion-ad-renderer" style="width:300px;height:60px;">Preroll Banner</div>
          </main>
          <script>
            fetch('https://doubleclick.net/ads.js').then(() => { window.__adLoaded = true; }).catch(() => { window.__adBlocked = true; });
          </script>
        </body></html>`);
        return;
      }

      if (reqUrl.pathname === '/search') {
        res.end(`<!doctype html><html><body>
          <header><form><input id="search-box" type="search" value="${reqUrl.searchParams.get('q') || ''}" /><button id="search-go">Search</button></form></header>
          <section class="search-results">
            <div class="ad-slot" data-sponsored="true" style="height:80px;">Sponsored Top Result</div>
            <article class="search-result"><h2>Organic Result 1</h2><p>Relevant documentation link.</p></article>
            <article class="search-result"><h2>Organic Result 2</h2><p>Independent guide.</p></article>
          </section>
        </body></html>`);
        return;
      }

      if (reqUrl.pathname === '/spa') {
        res.end(`<!doctype html><html><body>
          <nav><button id="nav-next" onclick="history.pushState({}, '', '/spa/feed');var a=document.createElement('div');a.className='ad-banner';a.id='spa-ad';a.style.height='120px';a.textContent='Ad';document.body.appendChild(a);var p=document.createElement('article');p.id='spa-post';p.textContent='SPA Feed Loaded';document.body.appendChild(p);">Next View</button></nav>
          <main id="spa-main"><p>Initial SPA Route</p></main>
        </body></html>`);
        return;
      }

      res.end(`<!doctype html><html><body>
        <article id="news-body">
          <h1>Daily Engineering Dispatch</h1>
          <img id="hero-img" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="320" height="180" alt="Hero diagram" />
          <p>Substantive technical journalism content stays completely visible.</p>
        </article>
        <aside id="sidebar-ad" class="adsbygoogle" style="width:300px;height:250px;">Sidebar Ad</aside>
        <div id="dom-burst-host"></div>
      </body></html>`);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : 0 });
    });
  });
}

async function runBenchmark() {
  assert(fs.existsSync(path.join(distDir, 'manifest.json')), 'dist/manifest.json missing — run npm run build first');

  const compileT0 = performance.now();
  const tempCompileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auvyq-compile-bench-'));
  let compileDurationMs = 0;
  try {
    fs.cpSync(path.join(rootDir, 'vendor'), path.join(tempCompileDir, 'vendor'), { recursive: true });
    fs.cpSync(path.join(rootDir, 'rules', 'main.json'), path.join(tempCompileDir, 'rules', 'main.json'));
    const tStart = performance.now();
    compileFilters(tempCompileDir);
    compileDurationMs = Number((performance.now() - tStart).toFixed(1));
  } finally {
    fs.rmSync(tempCompileDir, { recursive: true, force: true });
  }
  void compileT0;

  const distMetrics = measureDistFootprint();
  const { server, port } = await startCompatServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auvyq-perf-e-'));

  let context;
  try {
    const launchT0 = performance.now();
    context = await chromium.launchPersistentContext(userDataDir, {
      headless: true,
      executablePath: resolveChromiumExe(),
      args: [
        '--headless=new',
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`,
        '--no-sandbox'
      ]
    });

    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    const swBootMs = Number((performance.now() - launchT0).toFixed(1));
    const extId = new URL(sw.url()).host;

    const dashPage = await context.newPage();
    await dashPage.goto(`chrome-extension://${extId}/ui/dashboard/dashboard.html`);

    const rpcBench = await dashPage.evaluate(async () => {
      const call = async (type, payload) => {
        const t0 = performance.now();
        const res = await chrome.runtime.sendMessage({
          v: 1,
          type,
          requestId: `bench-${Math.random().toString(36).slice(2)}`,
          payload
        });
        return { ms: performance.now() - t0, res };
      };

      const diag = await call('GET_DIAGNOSTICS', undefined);
      const cosmeticCold = await call('GET_COSMETIC', { host: 'news.example.com' });
      const cosmeticWarm = await call('GET_COSMETIC', { host: 'news.example.com' });
      const switchBasic = await call('SET_PRESET', { preset: 'basic' });
      const switchStrong = await call('SET_PRESET', { preset: 'strong' });
      const switchBalanced = await call('SET_PRESET', { preset: 'balanced' });

      const availStatic = chrome.declarativeNetRequest.getAvailableStaticRuleCount
        ? await chrome.declarativeNetRequest.getAvailableStaticRuleCount()
        : null;
      const enabledRulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
      const dynamicRules = await chrome.declarativeNetRequest.getDynamicRules();

      return {
        diagnosticsMs: Number(diag.ms.toFixed(2)),
        cosmeticColdMs: Number(cosmeticCold.ms.toFixed(2)),
        cosmeticWarmMs: Number(cosmeticWarm.ms.toFixed(2)),
        presetSwitchMs: {
          toBasic: Number(switchBasic.ms.toFixed(2)),
          toStrong: Number(switchStrong.ms.toFixed(2)),
          toBalanced: Number(switchBalanced.ms.toFixed(2))
        },
        availStatic,
        enabledRulesetCount: enabledRulesets.length,
        dynamicRuleCount: dynamicRules.length
      };
    });

    // Website compatibility + DOM performance + CDP memory benchmark
    const cdp = await context.newCDPSession(dashPage);
    await cdp.send('Performance.enable');
    const cdpMetrics = await cdp.send('Performance.getMetrics');
    const heapMetric = cdpMetrics.metrics.find((m) => m.name === 'JSHeapUsedSize');

    const page = await context.newPage();
    const compat = {};

    // 1. News article + 50-node dynamic MutationObserver burst timing
    const navT0 = performance.now();
    await page.goto(`http://127.0.0.1:${port}/article`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(300);
    const articleNavMs = Number((performance.now() - navT0).toFixed(1));
    const articleCheck = await page.evaluate(async () => {
      const adHidden = getComputedStyle(document.getElementById('sidebar-ad')).display === 'none';
      const bodyVisible = getComputedStyle(document.getElementById('news-body')).display !== 'none';
      const imgOk = document.getElementById('hero-img').complete && document.getElementById('hero-img').width === 320;
      const host = document.getElementById('dom-burst-host');
      const burstT0 = performance.now();
      for (let i = 0; i < 50; i++) {
        const d = document.createElement('div');
        d.className = i % 2 === 0 ? 'ad-banner' : 'story-card';
        d.textContent = i % 2 === 0 ? `Ad ${i}` : `Story ${i}`;
        d.style.height = '40px';
        host.appendChild(d);
      }
      await new Promise((r) => setTimeout(r, 120));
      const hiddenAds = Array.from(host.querySelectorAll('.ad-banner')).filter((n) => getComputedStyle(n).display === 'none').length;
      const visibleStories = Array.from(host.querySelectorAll('.story-card')).filter((n) => getComputedStyle(n).display !== 'none').length;
      return {
        adHidden,
        bodyVisible,
        imgOk,
        burstMs: Number((performance.now() - burstT0).toFixed(1)),
        hiddenAds,
        visibleStories
      };
    });
    assert.equal(articleCheck.adHidden, true);
    assert.equal(articleCheck.bodyVisible, true);
    assert.equal(articleCheck.imgOk, true);
    assert.equal(articleCheck.hiddenAds, 25);
    assert.equal(articleCheck.visibleStories, 25);
    compat.article = { ...articleCheck, articleNavMs };

    // 2. Login form usability
    await page.goto(`http://127.0.0.1:${port}/login`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(200);
    await page.click('#login-btn');
    const loginStatus = await page.textContent('#status');
    const loginVisible = await page.evaluate(() =>
      getComputedStyle(document.getElementById('email')).display !== 'none' &&
      getComputedStyle(document.getElementById('password')).display !== 'none' &&
      getComputedStyle(document.getElementById('login-btn')).display !== 'none'
    );
    assert.equal(loginVisible, true);
    assert.equal(loginStatus, 'signed-in');
    compat.login = { loginVisible, loginSubmitted: true };

    // 3. Shopping cart + tracking param stripping + session param preservation
    await page.goto(`http://127.0.0.1:${port}/cart?session_id=abc123&fbclid=TRACKING_ID&qty=2`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(200);
    await page.click('#checkout-btn');
    const cartCheck = await page.evaluate(() => ({
      url: location.href,
      hasSessionId: location.search.includes('session_id=abc123'),
      hasQty: location.search.includes('qty=2'),
      fbclidStripped: !location.search.includes('fbclid'),
      checkoutOk: window.__checkoutOk === true,
      checkoutVisible: getComputedStyle(document.getElementById('checkout-btn')).display !== 'none'
    }));
    assert.equal(cartCheck.hasSessionId, true);
    assert.equal(cartCheck.hasQty, true);
    assert.equal(cartCheck.fbclidStripped, true);
    assert.equal(cartCheck.checkoutOk, true);
    compat.cart = cartCheck;

    // 4. Video playback shell + preroll ad block
    await page.goto(`http://127.0.0.1:${port}/video`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(350);
    const videoCheck = await page.evaluate(() => ({
      videoVisible: getComputedStyle(document.getElementById('main-video')).display !== 'none',
      controlsVisible: getComputedStyle(document.querySelector('.video-controls')).display !== 'none',
      adSlotHidden: getComputedStyle(document.getElementById('player-ad-slot')).display === 'none',
      thirdPartyAdBlocked: window.__adBlocked === true && window.__adLoaded !== true
    }));
    assert.equal(videoCheck.videoVisible, true);
    assert.equal(videoCheck.controlsVisible, true);
    assert.equal(videoCheck.adSlotHidden, true);
    assert.equal(videoCheck.thirdPartyAdBlocked, true);
    compat.video = videoCheck;

    // 5. Search results + sponsored hiding without hiding organic results
    await page.goto(`http://127.0.0.1:${port}/search?q=privacy`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(250);
    const searchCheck = await page.evaluate(() => ({
      searchInputVisible: getComputedStyle(document.getElementById('search-box')).display !== 'none',
      sponsoredHidden: getComputedStyle(document.querySelector('[data-sponsored]')).display === 'none',
      organicVisibleCount: Array.from(document.querySelectorAll('.search-result')).filter((el) => getComputedStyle(el).display !== 'none').length
    }));
    assert.equal(searchCheck.searchInputVisible, true);
    assert.equal(searchCheck.sponsoredHidden, true);
    assert.equal(searchCheck.organicVisibleCount, 2);
    compat.search = searchCheck;

    // 6. SPA pushState route transition + dynamic ad collapse
    await page.goto(`http://127.0.0.1:${port}/spa`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(250);
    await page.click('#nav-next');
    await page.waitForTimeout(200);
    const spaCheck = await page.evaluate(() => ({
      routePath: location.pathname,
      spaAdHidden: getComputedStyle(document.getElementById('spa-ad')).display === 'none',
      spaPostVisible: getComputedStyle(document.getElementById('spa-post')).display !== 'none'
    }));
    assert.equal(spaCheck.routePath, '/spa/feed');
    assert.equal(spaCheck.spaAdHidden, true);
    assert.equal(spaCheck.spaPostVisible, true);
    compat.spa = spaCheck;

    const summary = {
      distMetrics,
      compileDurationMs,
      swBootMs,
      rpcBench,
      dashboardJsHeapBytes: heapMetric ? heapMetric.value : null,
      compat
    };
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    if (context) await context.close().catch(() => undefined);
    await new Promise((r) => server.close(r));
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

runBenchmark().catch((err) => {
  console.error('PERF_BENCHMARK_FAILED:', err);
  process.exit(1);
});
