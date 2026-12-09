/*
 * AUVYQ cosmetic injector — ISOLATED world, document_start.
 * Injects TWO layers of element hiding:
 *   1. Built-in generic ad selectors (below) — applied synchronously at
 *      document_start, no RPC wait, works even before the rule pack exists.
 *      Every selector is an exact class/id token or framework-generated prefix
 *      (Google Publisher Tag, AdSense, Ezoic, YouTube ad containers) — never a
 *      bare substring like "ad" — to keep false positives near zero.
 *   2. Per-host CSS from the compiled rule pack via the RPC layer (GET_COSMETIC).
 * MAIN-world scriptlets and FP shields are injected directly by the service worker
 * via chrome.scripting.executeScript (no page-visible DOM events or nonces).
 * Safe style injection only: <style> elements, no HTML parsing of any kind.
 *
 * Modernized for 2026:
 *   - Zero layout thrashing: microtask/rAF-batched DOM mutation processing.
 *   - Style Tamper Defense: automatic re-attachment if anti-adblock scripts remove styles.
 *   - SPA route navigation detection: seamless route transition support (YouTube, Reddit, X).
 *   - Strict distinction between native CSS and procedural selectors.
 *   - Cross-origin iframe security: safe location resolution without top-frame access errors.
 */
(() => {
  const COSMETIC_GUARD = '__cosmetic_guard_init__';
  if (Object.prototype.hasOwnProperty.call(window, COSMETIC_GUARD)) return;
  try {
    Object.defineProperty(window, COSMETIC_GUARD, { value: 1, writable: false, enumerable: false, configurable: false });
  } catch {
    // non-fatal
  }

  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;

  // Safe frame & host detection (prevents cross-origin frame SecurityErrors)
  let host = '';
  try {
    host = location.hostname || '';
  } catch {
    return;
  }

  // ---- Built-in generic ad selectors ---------------------------------------
  // Curated for high precision: framework-generated ids, exact ad-specific class
  // tokens, video player ad containers, ad iframes identified by known sources.
  const BUILTIN_SELECTORS = [
    // Google AdSense / Google Publisher Tag / AMP ads
    'ins.adsbygoogle',
    '.adsbygoogle',
    'amp-ad',
    'amp-fx-flying-carpet',
    '[id^="div-gpt-ad"]',
    '[id^="google_ads_iframe"]',
    '[id^="aswift"]',
    'iframe[id^="google_ads_frame"]',
    'iframe[data-google-container-id]',
    '#google_ads_div',
    '#AdDiv',

    // Exact ad-container class tokens (BEM variants are covered by the pack list)
    '.ad-banner', '.ad-banner-container', '.ad-box', '.ad-container', '.ad-label',
    '.ad-leaderboard', '.ad-placeholder', '.ad-sidebar', '.ad-slot', '.ad-slot-container',
    '.ad-space', '.ad-unit', '.ad-wrap', '.ad-wrapper', '.ad-zone', '.ads-container',
    '.adsbox', '.advertisement', '.advert', '.adverts', '.adslot', '.dfp-ad', '.dfp-slot',
    '.sponsored-ad', '.ezoic-ad', '.OUTBRAIN',
    '.ad-widget', '.adContainer', '.ad_container', '.advertisement-banner',
    '.ad-flex', '.ad-leaderboard-wrapper', '.ad-halfpage', '.ad-billboard', '.ad-mrec',
    '.ad-skyscraper', '.adtech', '.ad-tag', '.ad-block', '.ad-region', '.ad-section',
    '.adunit', '.ad-holder', '.ad-frame', '.ad-cell', '.ad-area',

    // Data-attribute patterns
    '[data-ad]', '[data-ad-unit]', '[data-ad-slot]', '[data-google-query-id]',
    '[data-dfp-ad]', '[data-prebid]', '[data-ez-name]', '[data-ezoic-id]',
    '[data-sponsored]', '[data-native-ad]',
    '[aria-label="Advertisement"]', '[aria-label="Sponsored"]',

    // Video player & platform ad containers (YouTube, Twitch, social feeds)
    'ytd-promoted-sparkles-web-renderer',
    'ytd-ad-slot-renderer',
    'ytd-in-feed-ad-layout-renderer',
    '#masthead-ad',
    '.ytd-action-companion-ad-renderer',
    '.ytp-ad-overlay-container',
    '.ytp-ad-message-container',
    'ytd-banner-promo-renderer',
    'ytd-statement-banner-renderer',
    'ytd-player-legacy-desktop-watch-ads-renderer',
    'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
    '[data-testid="placementTracking"]',
    'shreddit-ad-post',
    '.promotedlink',

    // Sponsored / Native ad widgets
    '.promoted-content', '.native-ad', '.sponsored-content', '.sponsored-post',
    '.sponsored-block', '.sponsor-block', '.ad-native', '.native-ad-container',
    '.in-feed-ad', '.in-article-ad',
    '[id^="taboola-"]', '.taboola-article-page-thumbnails',
    '[id^="outbrain-widget"]', '.mgid-widget',

    // Common ad-container element ids
    '#adBanner', '#adBox', '#adContainer', '#adSlot', '#adUnit',
    '[id*="right-rail-ad"]', '[id*="sticky-ad"]',

    // Intrusive ad overlays / popups / interstitials (kept narrow on purpose)
    '.ad-overlay', '.ads-overlay', '#ad-overlay', '.ad-popup', '#ad-popup',
    '.ad-modal', '#ad-modal', '.ad-interstitial', '.interstitial-ad',
    '.ad-fullscreen', '.ad-takeover', '.dfp-ad-interstitial',

    // Ad iframes identified by dedicated ad-infrastructure sources
    'iframe[src*="googlesyndication.com"]', 'iframe[src*="doubleclick.net"]',
    'iframe[src*="googleadservices.com"]', 'iframe[src*="adservice.google."]',
    'iframe[src*="2mdn.net"]', 'iframe[src*="amazon-adsystem.com"]',
    'iframe[src*="adnxs.com"]', 'iframe[src*="adsafeprotected.com"]',
    'iframe[src*="moatads.com"]', 'iframe[src*="doubleverify.com"]',
    'iframe[src*="pubmatic.com"]', 'iframe[src*="rubiconproject.com"]',
    'iframe[src*="criteo.com"]', 'iframe[src*="criteo.net"]',
    'iframe[src*="smartadserver.com"]', 'iframe[src*="openx.net"]',
    'iframe[src*="casalemedia.com"]', 'iframe[src*="taboola.com"]',
    'iframe[src*="outbrain.com"]', 'iframe[src*="revcontent.com"]',
    'iframe[src*="mgid.com"]', 'iframe[src*="teads.tv"]', 'iframe[src*="zedo.com"]',
    'iframe[src*="popads.net"]', 'iframe[src*="adcash.com"]',
    'iframe[src*="exoclick.com"]', 'iframe[src*="scorecardresearch.com"]',
    'iframe[src*="triplelift.com"]', 'iframe[src*="sharethrough.com"]',
    'iframe[src*="media.net"]'
  ];

  let requestCounter = 0;
  function nextRequestId() {
    requestCounter += 1;
    const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : String(Math.random());
    return `cs-${random.slice(0, 24)}-${requestCounter}`;
  }

  function rpc(type, payload) {
    return chrome.runtime.sendMessage({ v: 1, type, requestId: nextRequestId(), payload })
      .then((response) => {
        if (response === undefined) throw new Error('no response');
        if (response.success !== true) throw new Error(response.error || 'rpc failed');
        return response.data;
      });
  }

  // ---- CSS Injection & Style Tamper Defense ---------------------------------

  let builtinStyle = null;
  let packStyle = null;
  let isProtectionActive = true;
  let activeSelectors = BUILTIN_SELECTORS;
  let mainObserver = null;
  let tamperObserver = null;

  function mountPoint() {
    return document.head || document.documentElement;
  }

  function createStyleElement(cssText) {
    const style = document.createElement('style');
    style.type = 'text/css';
    style.textContent = cssText;
    return style;
  }

  function tryInjectBuiltin() {
    if (!isProtectionActive || builtinStyle !== null) return;
    const mount = mountPoint();
    if (mount !== null) {
      builtinStyle = createStyleElement(BUILTIN_SELECTORS.map((s) => `${s}{display:none !important}`).join('\n'));
      mount.appendChild(builtinStyle);
    } else if (document.documentElement === null) {
      const docObs = new MutationObserver(() => {
        if (mountPoint() !== null) {
          docObs.disconnect();
          tryInjectBuiltin();
        }
      });
      docObs.observe(document, { childList: true });
    }
  }

  function injectPackCss(css) {
    if (!isProtectionActive || typeof css !== 'string' || css.length === 0) return;
    if (packStyle !== null) {
      packStyle.textContent = css;
      return;
    }
    const mount = mountPoint();
    if (mount === null) return;
    packStyle = createStyleElement(css);
    mount.appendChild(packStyle);
  }

  function removeStyles() {
    isProtectionActive = false;
    if (builtinStyle !== null) {
      builtinStyle.remove();
      builtinStyle = null;
    }
    if (packStyle !== null) {
      packStyle.remove();
      packStyle = null;
    }
  }

  // Style Tamper Defense: Watch mountPoint for style detachment by anti-adblock scripts
  function setupStyleTamperDefense() {
    if (tamperObserver !== null) return;
    const mount = mountPoint();
    if (mount === null) return;

    tamperObserver = new MutationObserver(() => {
      if (!isProtectionActive) return;
      const curMount = mountPoint();
      if (curMount === null) return;

      if (builtinStyle !== null && !curMount.contains(builtinStyle)) {
        try { curMount.appendChild(builtinStyle); } catch { /* ignore */ }
      }
      if (packStyle !== null && !curMount.contains(packStyle)) {
        try { curMount.appendChild(packStyle); } catch { /* ignore */ }
      }
    });

    tamperObserver.observe(mount, { childList: true });
    window.addEventListener('pagehide', () => {
      if (tamperObserver !== null) {
        tamperObserver.disconnect();
        tamperObserver = null;
      }
    }, { once: true });
  }

  // Check local bypass cache first so paused/disabled sites do not flash hidden elements
  let initialBypassCheckDone = false;
  let authoritativeRpcEnabled = false;
  function maybeStartBuiltin(bypass) {
    if (initialBypassCheckDone || authoritativeRpcEnabled) return;
    initialBypassCheckDone = true;
    const pausedHosts = Array.isArray(bypass?.pausedHosts) ? bypass.pausedHosts : [];
    const normalizedHost = host.toLowerCase().replace(/\.$/, '');
    const isLocallyBypassed = bypass && (
      bypass.masterEnabled === false ||
      bypass.cosmeticEnabled === false ||
      pausedHosts.includes(normalizedHost)
    );
    if (isLocallyBypassed) {
      removeStyles();
      return;
    }
    tryInjectBuiltin();
  }

  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local?.get) {
      chrome.storage.local.get('auvyq_cosmetic_bypass', (res) => {
        if (!isProtectionActive) return;
        maybeStartBuiltin(res?.auvyq_cosmetic_bypass);
      });
    } else {
      tryInjectBuiltin();
    }
  } catch {
    tryInjectBuiltin();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupStyleTamperDefense, { once: true });
  } else {
    setupStyleTamperDefense();
  }

  // ---- Native CSS vs. Procedural Selectors ---------------------------------
  // Native CSS selectors are applied via <style>.
  // Procedural selectors (:has-text, :matches-path) are NOT valid CSS and are
  // handled safely without injecting invalid CSS syntax.

  function isProceduralSelector(selector) {
    if (typeof selector !== 'string') return false;
    return selector.includes(':has-text(') || selector.includes(':matches-path(') ||
           selector.includes(':-abp-has(') || selector.includes(':xpath(');
  }

  function sanitizeNativeSelectors(selectors) {
    if (!Array.isArray(selectors)) return [];
    return selectors.filter((sel) => typeof sel === 'string' && sel.length > 0 && !isProceduralSelector(sel));
  }

  // ---- Performance-Optimized Element Collapsing ----------------------------
  // Native CSS handles hiding in the C++ engine. Active JS collapsing is only
  // used for newly inserted dynamic subtrees and inline-styled containers.
  // Pre-validated selectors are grouped into comma-joined chunks so a burst of
  // mutations never triggers 100 whole-document querySelectorAll() sweeps.

  const IGNORABLE_TAGS = new Set([
    'SPAN', 'P', 'B', 'I', 'EM', 'STRONG', 'A', 'SVG', 'PATH', 'CODE',
    'PRE', 'LI', 'UL', 'OL', 'BUTTON', 'INPUT', 'LABEL', 'SELECT', 'OPTION',
    'TEXTAREA', 'BR', 'HR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'STYLE', 'SCRIPT'
  ]);
  const SELECTOR_GROUP_SIZE = 25;
  const MAX_QUEUED_SUBTREES = 128;

  let selectorGroups = [];
  let countedHiddenNodes = new WeakSet();
  let pendingMatchedCount = 0;
  let lastReportTime = 0;
  let reportTimer = null;
  let flushTimer = null;
  let flushScheduled = false;

  const pendingSubtrees = [];
  const pendingSubtreeSet = new Set();

  function compileSelectorGroups(selectors) {
    const valid = [];
    let probe = null;
    try {
      probe = document.createElement('div');
    } catch {
      probe = null;
    }
    const maxSel = Math.min(Array.isArray(selectors) ? selectors.length : 0, 200);
    for (let i = 0; i < maxSel; i++) {
      const sel = selectors[i];
      if (typeof sel !== 'string' || sel.length === 0 || sel.length > 512) continue;
      if (isProceduralSelector(sel)) continue;
      if (probe && typeof probe.matches === 'function') {
        try {
          probe.matches(sel);
        } catch {
          continue;
        }
      }
      valid.push(sel);
    }
    const groups = [];
    for (let i = 0; i < valid.length; i += SELECTOR_GROUP_SIZE) {
      groups.push(valid.slice(i, i + SELECTOR_GROUP_SIZE).join(','));
    }
    selectorGroups = groups;
  }

  compileSelectorGroups(activeSelectors);

  function collapseNode(el) {
    if (!el || el.nodeType !== 1) return;
    try {
      el.style.setProperty('display', 'none', 'important');
      el.style.setProperty('visibility', 'hidden', 'important');
      el.style.setProperty('height', '0px', 'important');
      el.style.setProperty('min-height', '0px', 'important');
      el.style.setProperty('max-height', '0px', 'important');
    } catch {
      // non-fatal
    }
  }

  function recordHiddenMatch(el) {
    if (!el || el.nodeType !== 1) return;
    collapseNode(el);
    if (!countedHiddenNodes.has(el)) {
      countedHiddenNodes.add(el);
      pendingMatchedCount += 1;
    }
  }

  function flushHiddenReport() {
    reportTimer = null;
    if (!isProtectionActive || pendingMatchedCount <= 0) return;
    const now = Date.now();
    const waitMs = 1500 - (now - lastReportTime);
    if (waitMs > 0) {
      reportTimer = setTimeout(flushHiddenReport, waitMs);
      return;
    }
    lastReportTime = now;
    const delta = Math.min(pendingMatchedCount, 2000);
    pendingMatchedCount = 0;
    rpc('REPORT_COSMETIC', { host, count: delta }).catch(() => undefined);
  }

  function scheduleReportFlush() {
    if (!isProtectionActive || pendingMatchedCount <= 0 || reportTimer !== null) return;
    const elapsed = Date.now() - lastReportTime;
    const delay = elapsed >= 1500 ? 0 : (1500 - elapsed);
    reportTimer = setTimeout(flushHiddenReport, delay);
  }

  function scanSubtreeWithGroups(rootEl, collapseMatches) {
    if (!rootEl || selectorGroups.length === 0) return;
    for (let g = 0; g < selectorGroups.length; g++) {
      const group = selectorGroups[g];
      try {
        if (typeof rootEl.matches === 'function' && rootEl.matches(group)) {
          if (collapseMatches) recordHiddenMatch(rootEl);
          else if (!countedHiddenNodes.has(rootEl)) {
            countedHiddenNodes.add(rootEl);
            pendingMatchedCount += 1;
          }
        }
        if (typeof rootEl.querySelectorAll === 'function') {
          const matches = rootEl.querySelectorAll(group);
          for (let m = 0; m < matches.length; m++) {
            const match = matches[m];
            if (collapseMatches) recordHiddenMatch(match);
            else if (!countedHiddenNodes.has(match)) {
              countedHiddenNodes.add(match);
              pendingMatchedCount += 1;
            }
          }
        }
      } catch {
        // invalid combined selector: skip
      }
    }
  }

  function flushPendingCollapses() {
    flushScheduled = false;
    flushTimer = null;
    if (!isProtectionActive) {
      pendingSubtrees.length = 0;
      pendingSubtreeSet.clear();
      return;
    }

    const batch = pendingSubtrees.splice(0, 32);
    for (let i = 0; i < batch.length; i++) {
      pendingSubtreeSet.delete(batch[i]);
    }
    for (let i = 0; i < batch.length; i++) {
      const el = batch[i];
      if (!el || el.nodeType !== 1 || el.isConnected === false) continue;
      scanSubtreeWithGroups(el, true);
    }

    if (pendingMatchedCount > 0) {
      scheduleReportFlush();
    }
    if (pendingSubtrees.length > 0) {
      scheduleFlush();
    }
  }

  function scheduleFlush() {
    if (!isProtectionActive || flushScheduled) return;
    flushScheduled = true;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(flushPendingCollapses);
    } else {
      flushTimer = setTimeout(flushPendingCollapses, 16);
    }
  }

  function hasQueuedAncestor(node) {
    let cur = node.parentElement;
    let depth = 0;
    while (cur && depth < 16) {
      if (pendingSubtreeSet.has(cur)) return true;
      cur = cur.parentElement;
      depth += 1;
    }
    return false;
  }

  function queueCandidate(node) {
    if (!isProtectionActive || !node || node.nodeType !== 1) return;
    if (node === builtinStyle || node === packStyle) return;
    if (IGNORABLE_TAGS.has(node.tagName)) return;
    if (pendingSubtreeSet.has(node) || hasQueuedAncestor(node)) return;
    if (pendingSubtrees.length < MAX_QUEUED_SUBTREES) {
      pendingSubtrees.push(node);
      pendingSubtreeSet.add(node);
      scheduleFlush();
    }
  }

  function runInitialDocumentCount() {
    if (!isProtectionActive || selectorGroups.length === 0) return;
    for (let g = 0; g < selectorGroups.length; g++) {
      try {
        const matches = document.querySelectorAll(selectorGroups[g]);
        for (let m = 0; m < matches.length; m++) {
          const el = matches[m];
          if (!countedHiddenNodes.has(el)) {
            countedHiddenNodes.add(el);
            pendingMatchedCount += 1;
          }
          if (pendingMatchedCount >= 2000) break;
        }
      } catch {
        // skip
      }
      if (pendingMatchedCount >= 2000) break;
    }
    if (pendingMatchedCount > 0) {
      scheduleReportFlush();
    }
  }

  function teardownCosmeticRuntime() {
    if (mainObserver !== null) {
      try { mainObserver.disconnect(); } catch { /* ignore */ }
      mainObserver = null;
    }
    if (tamperObserver !== null) {
      try { tamperObserver.disconnect(); } catch { /* ignore */ }
      tamperObserver = null;
    }
    if (reportTimer !== null) {
      clearTimeout(reportTimer);
      reportTimer = null;
    }
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    flushScheduled = false;
    pendingSubtrees.length = 0;
    pendingSubtreeSet.clear();
  }

  // ---- Single Page Application (SPA) Route Detection -----------------------

  let lastUrl = location.href;
  function onRouteChanged() {
    const currentUrl = location.href;
    if (currentUrl === lastUrl) return;
    lastUrl = currentUrl;

    // Refresh route state incrementally without scanning whole DOM repeatedly
    if (isProtectionActive) {
      scheduleFlush();
      if (document.body) {
        queueCandidate(document.body);
      }
    }
  }

  function setupSpaRouteListeners() {
    window.addEventListener('popstate', onRouteChanged, true);
    window.addEventListener('hashchange', onRouteChanged, true);

    // Non-invasive History API wrapping
    try {
      const originalPushState = history.pushState;
      history.pushState = function pushState(...args) {
        const ret = originalPushState.apply(this, args);
        onRouteChanged();
        return ret;
      };

      const originalReplaceState = history.replaceState;
      history.replaceState = function replaceState(...args) {
        const ret = originalReplaceState.apply(this, args);
        onRouteChanged();
        return ret;
      };
    } catch {
      // non-fatal
    }
  }

  setupSpaRouteListeners();

  // ---- Boot ----------------------------------------------------------------

  rpc('GET_COSMETIC', { host }).then((data) => {
    const enabled = !data || data.enabled !== false;
    if (!enabled) {
      removeStyles();
      teardownCosmeticRuntime();
      return;
    }

    authoritativeRpcEnabled = true;
    isProtectionActive = true;
    const exceptedSet = new Set(Array.isArray(data?.exceptedSelectors) ? data.exceptedSelectors : []);
    const effectiveBuiltin = exceptedSet.size > 0
      ? BUILTIN_SELECTORS.filter((sel) => !exceptedSet.has(sel))
      : BUILTIN_SELECTORS;
    tryInjectBuiltin();
    if (exceptedSet.size > 0 && builtinStyle !== null) {
      builtinStyle.textContent = effectiveBuiltin.map((s) => `${s}{display:none !important}`).join('\n');
    }
    injectPackCss(data && typeof data.css === 'string' ? data.css : '');

    const extraSelectors = data && Array.isArray(data.selectors) ? sanitizeNativeSelectors(data.selectors) : [];
    activeSelectors = effectiveBuiltin.concat(extraSelectors);
    compileSelectorGroups(activeSelectors);

    // Bounded initial scan scheduled off critical path (combined selector chunks only)
    const scheduleInitialScan = () => {
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(runInitialDocumentCount, { timeout: 600 });
      } else {
        setTimeout(runInitialDocumentCount, 32);
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', scheduleInitialScan, { once: true });
    } else {
      scheduleInitialScan();
    }

    // High-performance MutationObserver: queues only added candidate subtrees (0 full-DOM sweeps)
    if (mainObserver === null && document.documentElement !== null) {
      mainObserver = new MutationObserver((mutations) => {
        if (!isProtectionActive) return;
        for (let i = 0; i < mutations.length; i++) {
          const added = mutations[i].addedNodes;
          for (let j = 0; j < added.length; j++) {
            queueCandidate(added[j]);
          }
        }
      });
      mainObserver.observe(document.documentElement, { childList: true, subtree: true });
    }

    window.addEventListener('pagehide', teardownCosmeticRuntime, { once: true });
  }).catch(() => undefined);

  // ---- Login-form observation (bounded, privacy-preserving: origins only) ---

  function scanLoginForms() {
    const forms = document.forms;
    if (!forms || forms.length === 0) return;
    const pageOrigin = location.origin;
    const found = [];
    for (const form of forms) {
      if (found.length >= 20) break;
      let hasPassword = false;
      for (const input of form.elements) {
        if (input instanceof HTMLInputElement && input.type === 'password') {
          hasPassword = true;
          break;
        }
      }
      if (!hasPassword) continue;
      let actionOrigin = pageOrigin;
      try {
        actionOrigin = (form.getAttribute('action') || '').length > 0 ? new URL(form.getAttribute('action') || '', pageOrigin).origin : pageOrigin;
      } catch {
        actionOrigin = '';
      }
      found.push({ actionOrigin, hasPasswordField: true });
    }
    if (found.length > 0) {
      rpc('CHECK_LOGIN_FORMS', { pageOrigin, forms: found }).catch(() => undefined);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(scanLoginForms, 400), { once: true });
  } else {
    setTimeout(scanLoginForms, 400);
  }
})();
