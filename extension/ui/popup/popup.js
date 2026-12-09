/*
 * AUVYQ Modern Popup Controller
 * Reads settings/snapshot through RPC message layer.
 * Performance target: visible content <300ms, cancelable motion, zero dead controls.
 */
import { animateShieldState, bounce, sweep, cancelAll, bindPressPop, pop } from '../motion.js';

let requestCounter = 0;
function nextRequestId() {
  requestCounter += 1;
  return `pp-${Date.now()}-${requestCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

function rpc(type, payload) {
  return chrome.runtime.sendMessage({ v: 1, type, requestId: nextRequestId(), payload })
    .then((response) => {
      if (response === undefined || response.success !== true) {
        throw new Error((response && response.error) || 'rpc failed');
      }
      return response.data;
    });
}

const elements = {
  statePill: document.getElementById('state-pill'),
  stateText: document.getElementById('state-text'),
  shieldStage: document.getElementById('shield-stage'),
  heroText: document.getElementById('hero-text'),
  masterSwitch: document.getElementById('master-switch'),
  statAds: document.getElementById('stat-ads'),
  statTrackers: document.getElementById('stat-trackers'),
  statThreats: document.getElementById('stat-threats'),
  siteHost: document.getElementById('site-host'),
  siteStatus: document.getElementById('site-status'),
  sitePause: document.getElementById('site-pause'),
  siteGradeBadge: document.getElementById('site-grade-badge'),
  siteScoreText: document.getElementById('site-score-text'),
  themeToggleBtn: document.getElementById('theme-toggle-btn'),
  openSettingsBtn: document.getElementById('open-settings-btn'),
  openOptionsLink: document.getElementById('open-options-link'),
  openDashboard: document.getElementById('open-dashboard'),
  openSiteReport: document.getElementById('open-site-report'),
  sweepPanel: document.getElementById('sweep-panel'),
  toggleAds: document.getElementById('quick-toggle-ads'),
  toggleTrackers: document.getElementById('quick-toggle-trackers'),
  toggleCookies: document.getElementById('quick-toggle-cookies'),
  toggleFp: document.getElementById('quick-toggle-fp')
};

let currentConfiguredTheme = 'system';

function applyTheme(theme) {
  if (typeof theme === 'string') {
    currentConfiguredTheme = theme;
  }
  const target = theme || currentConfiguredTheme;
  const resolved = target === 'system'
    ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : target;
  document.documentElement.setAttribute('data-theme', resolved);
}

window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
  if (currentConfiguredTheme === 'system') {
    applyTheme('system');
  }
});

chrome.storage.local.get('settings', (result) => {
  if (result?.settings?.theme) {
    applyTheme(result.settings.theme);
  } else {
    applyTheme('system');
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    if (changes.settings?.newValue?.theme) {
      applyTheme(changes.settings.newValue.theme);
    }
    if (changes.settings || changes.snapshots || changes.siteStats) {
      void refresh();
    }
  } else if (area === 'session' && changes.tabThreats) {
    void refresh();
  }
});

let masterEnabled = false;
let sitePaused = false;
let currentHost = '';
let activePausedUntil = null;
let pauseCountdownTimer = null;
let pauseExpireRefreshSent = false;
let switching = false;
let recentBlockEvents = [];
const previousStats = { ads: 0, trackers: 0, threats: 0 };

function clearPauseCountdownTimer() {
  if (pauseCountdownTimer !== null) {
    clearInterval(pauseCountdownTimer);
    pauseCountdownTimer = null;
  }
}

function updateLivePauseText(fallbackRemainingSeconds = null) {
  if (!sitePaused || currentHost.length === 0) return;
  if (typeof activePausedUntil === 'number' && Number.isFinite(activePausedUntil)) {
    const remainingSec = Math.ceil((activePausedUntil - Date.now()) / 1000);
    if (remainingSec <= 0) {
      clearPauseCountdownTimer();
      elements.siteStatus.textContent = 'Protection resuming…';
      if (!pauseExpireRefreshSent) {
        pauseExpireRefreshSent = true;
        void refresh();
      }
      return;
    }
    elements.siteStatus.textContent = remainingSec < 60
      ? `Paused (${remainingSec}s remaining)`
      : `Paused (${Math.ceil(remainingSec / 60)}m remaining)`;
    return;
  }
  if (typeof fallbackRemainingSeconds === 'number' && fallbackRemainingSeconds > 0) {
    elements.siteStatus.textContent = fallbackRemainingSeconds < 60
      ? `Paused (${fallbackRemainingSeconds}s remaining)`
      : `Paused (${Math.ceil(fallbackRemainingSeconds / 60)}m remaining)`;
    return;
  }
  elements.siteStatus.textContent = 'Paused on this site';
}

function startPauseCountdownTimer() {
  clearPauseCountdownTimer();
  if (!sitePaused || currentHost.length === 0) return;
  if (typeof activePausedUntil !== 'number' || !Number.isFinite(activePausedUntil)) return;
  if (activePausedUntil <= Date.now()) return;
  pauseCountdownTimer = setInterval(() => updateLivePauseText(null), 1000);
}

const brandVersionEl = document.getElementById('brand-version');
if (brandVersionEl && typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
  try {
    const manifestVersion = chrome.runtime.getManifest().version;
    if (manifestVersion) {
      brandVersionEl.textContent = `v${manifestVersion}`;
      brandVersionEl.setAttribute('aria-label', `Version ${manifestVersion}`);
    }
  } catch {
    // fallback version string in HTML
  }
}

function setPill(kind, text) {
  elements.statePill.className = `auvyq-pill auvyq-pill-${kind}`;
  elements.stateText.textContent = text;
}

function applyShieldState(state) {
  animateShieldState(elements.shieldStage, state);
}

function computeGradeClass(score, explicitGrade) {
  const labelFor = (g) => {
    switch (g) {
      case 'A+': return 'Maximum Protection';
      case 'A': return 'High Protection';
      case 'B': return 'Good Protection';
      case 'C': return 'Moderate Shield';
      case 'D': return 'Low Defense';
      default: return 'Unprotected';
    }
  };
  const classFor = (g) => (g === 'A+' || g === 'A' ? 'grade-A' : `grade-${g}`);
  if (typeof explicitGrade === 'string' && ['A+', 'A', 'B', 'C', 'D', 'F'].includes(explicitGrade)) {
    return { grade: explicitGrade, class: classFor(explicitGrade), label: labelFor(explicitGrade) };
  }
  if (score >= 95) return { grade: 'A+', class: 'grade-A', label: 'Maximum Protection' };
  if (score >= 85) return { grade: 'A', class: 'grade-A', label: 'High Protection' };
  if (score >= 70) return { grade: 'B', class: 'grade-B', label: 'Good Protection' };
  if (score >= 55) return { grade: 'C', class: 'grade-C', label: 'Moderate Shield' };
  if (score >= 40) return { grade: 'D', class: 'grade-D', label: 'Low Defense' };
  return { grade: 'F', class: 'grade-F', label: 'Unprotected' };
}

function renderSnapshot(data) {
  if (data === null || typeof data !== 'object') return;
  if (typeof data.theme === 'string') {
    applyTheme(data.theme);
  }
  const nextMaster = data.masterEnabled === true;
  const wasEnabled = masterEnabled;
  masterEnabled = nextMaster;
  sitePaused = data.sitePaused === true;
  currentHost = typeof data.host === 'string' ? data.host : '';
  activePausedUntil = (sitePaused && typeof data.pausedUntil === 'number' && Number.isFinite(data.pausedUntil))
    ? data.pausedUntil
    : null;
  pauseExpireRefreshSent = false;

  elements.masterSwitch.setAttribute('aria-checked', String(nextMaster));

  if (!nextMaster) {
    setPill('disabled', 'Protection disabled');
    elements.heroText.textContent = 'AUVYQ is off';
    applyShieldState('disabled');
  } else if (sitePaused) {
    setPill('paused', 'Protection paused');
    elements.heroText.textContent = 'Paused on this site';
    applyShieldState('paused');
  } else {
    setPill('protected', 'Protected');
    elements.heroText.textContent = "You're protected";
    applyShieldState('protected');
  }

  const snapshot = typeof data.snapshot === 'object' && data.snapshot !== null ? data.snapshot : {};
  updateCounter(elements.statAds, 'ads', snapshot.adsBlocked);
  updateCounter(elements.statTrackers, 'trackers', snapshot.trackersBlocked);
  updateCounter(elements.statThreats, 'threats', snapshot.threats);

  // Privacy Score Grade
  const rawScore = typeof data.privacyScore === 'number'
    ? data.privacyScore
    : (data.privacyReport?.score ?? (nextMaster && !sitePaused ? 88 : 30));
  const gradeInfo = computeGradeClass(rawScore, data.privacyReport?.grade);
  if (elements.siteGradeBadge) {
    elements.siteGradeBadge.textContent = gradeInfo.grade;
    elements.siteGradeBadge.className = `privacy-grade-badge ${gradeInfo.class}`;
  }
  if (elements.siteScoreText) {
    elements.siteScoreText.textContent = `${rawScore}/100 • ${gradeInfo.label}`;
  }

  if (currentHost.length > 0) {
    elements.siteHost.textContent = currentHost;
    elements.siteHost.title = currentHost;
    if (sitePaused) {
      const fallbackRemaining = typeof data.remainingSeconds === 'number' && data.remainingSeconds > 0
        ? data.remainingSeconds
        : null;
      updateLivePauseText(fallbackRemaining);
      startPauseCountdownTimer();
    } else {
      clearPauseCountdownTimer();
      elements.siteStatus.textContent = 'This site is protected';
    }
    elements.siteStatus.classList.toggle('paused', sitePaused);
    elements.sitePause.textContent = sitePaused ? 'Resume' : 'Pause';
    elements.sitePause.setAttribute('aria-label', sitePaused ? 'Resume protection on this site' : 'Pause protection on this site');
    elements.sitePause.disabled = false;
    elements.sitePause.classList.toggle('is-paused', sitePaused);
  } else {
    clearPauseCountdownTimer();
    elements.siteHost.textContent = 'No active tab';
    elements.siteHost.title = 'No active tab';
    elements.siteStatus.textContent = nextMaster ? 'Ready to protect tabs' : 'Protection disabled';
    elements.siteStatus.classList.remove('paused');
    elements.sitePause.textContent = 'Pause';
    elements.sitePause.disabled = true;
    elements.sitePause.classList.remove('is-paused');
  }

  if (!wasEnabled && nextMaster) {
    applyShieldState('activating');
  }
}

function updateCounter(el, key, value) {
  if (!el) return;
  const next = Number.isFinite(value) ? value : 0;
  const previous = previousStats[key];
  if (next > previous) {
    const delta = next - previous;
    bounce(el);
    registerBlockEvent(el, delta);
  }
  previousStats[key] = next;
  el.textContent = String(next);
}

/** +N chip when >=3 blocking events occur within 2 seconds. */
function registerBlockEvent(el, delta) {
  const now = Date.now();
  recentBlockEvents = recentBlockEvents.filter((t) => now - t < 2000);
  for (let i = 0; i < delta; i++) recentBlockEvents.push(now);
  if (recentBlockEvents.length >= 3) {
    const chip = document.createElement('span');
    chip.className = 'auvyq-chip';
    chip.textContent = `+${recentBlockEvents.length}`;
    el.parentElement.appendChild(chip);
    setTimeout(() => chip.remove(), 900);
    recentBlockEvents = [];
  }
}

async function loadModules() {
  try {
    const settings = await rpc('GET_SETTINGS');
    if (elements.toggleAds) {
      elements.toggleAds.setAttribute('aria-checked', String(settings.modules?.ads !== false));
    }
    if (elements.toggleTrackers) {
      elements.toggleTrackers.setAttribute('aria-checked', String(settings.modules?.trackers !== false));
    }
    if (elements.toggleCookies) {
      elements.toggleCookies.setAttribute('aria-checked', String(settings.modules?.cookies !== false));
    }
    if (elements.toggleFp) {
      const anyFp = settings.modules?.fingerprintShields === true ||
        Object.values(settings.fpShields || {}).some((v) => v === true);
      elements.toggleFp.setAttribute('aria-checked', String(anyFp));
    }
  } catch {
    // keep default states
  }
}

async function refresh() {
  try {
    const data = await rpc('GET_SNAPSHOT');
    renderSnapshot(data);
    await loadModules();
  } catch {
    setPill('disabled', 'Unavailable');
    elements.heroText.textContent = 'Background service not responding';
  }
}

// Master Protection Switch
elements.masterSwitch.addEventListener('click', async () => {
  if (switching) return;
  switching = true;
  pop(elements.masterSwitch);
  const target = !(elements.masterSwitch.getAttribute('aria-checked') === 'true');
  try {
    await rpc('SET_SETTINGS', { masterEnabled: target });
    if (target) applyShieldState('activating');
    await refresh();
  } catch {
    await refresh();
  } finally {
    switching = false;
  }
});

elements.masterSwitch.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    elements.masterSwitch.click();
  }
});

// Site Pause Button
let pausing = false;
elements.sitePause.addEventListener('click', async () => {
  if (pausing || currentHost.length === 0) return;
  pausing = true;
  pop(elements.sitePause);
  try {
    // If pausing, default to 60-minute expiring pause to protect users from leaving protection off permanently
    await rpc('SET_SITE_PAUSED', {
      host: currentHost,
      paused: !sitePaused,
      durationMinutes: sitePaused ? 0 : 60
    });
    await refresh();
  } catch {
    elements.siteStatus.textContent = 'Could not update this site';
  } finally {
    pausing = false;
  }
});

const blockElementBtn = document.getElementById('block-element-btn');
blockElementBtn?.addEventListener('click', async () => {
  try {
    await rpc('START_ELEMENT_PICKER');
    window.close();
  } catch (err) {
    let errEl = document.getElementById('popup-inline-error');
    if (!errEl) {
      errEl = document.createElement('p');
      errEl.id = 'popup-inline-error';
      errEl.className = 'popup-error-banner';
      errEl.setAttribute('role', 'alert');
      elements.sweepPanel?.querySelector('.popup-footer')?.prepend(errEl);
    }
    errEl.textContent = err instanceof Error ? err.message : 'Element picker requires an open http/https webpage tab.';
  }
});

// Quick Module Toggles
function bindQuickToggle(button, moduleKey, isFp = false) {
  if (!button) return;
  button.addEventListener('click', async () => {
    pop(button);
    const current = button.getAttribute('aria-checked') === 'true';
    const next = !current;
    button.setAttribute('aria-checked', String(next));
    try {
      if (isFp) {
        await rpc('SET_SETTINGS', {
          modules: { fingerprintShields: next },
          fpShields: { canvas: next, webgl: next, navigator: next, screen: next, timing: next }
        });
      } else {
        await rpc('SET_SETTINGS', { modules: { [moduleKey]: next } });
      }
      await refresh();
    } catch {
      button.setAttribute('aria-checked', String(current));
    }
  });

  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      button.click();
    }
  });
}

bindQuickToggle(elements.toggleAds, 'ads');
bindQuickToggle(elements.toggleTrackers, 'trackers');
bindQuickToggle(elements.toggleCookies, 'cookies');
bindQuickToggle(elements.toggleFp, 'fingerprintShields', true);

// Header Actions: Theme Toggle
if (elements.themeToggleBtn) {
  elements.themeToggleBtn.addEventListener('click', async () => {
    pop(elements.themeToggleBtn);
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
    const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';
    applyTheme(nextTheme);
    try {
      await rpc('SET_SETTINGS', { theme: nextTheme });
    } catch {
      // theme applied locally
    }
  });
}

// Header Actions: Open Settings
if (elements.openSettingsBtn) {
  elements.openSettingsBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/dashboard/dashboard.html#settings') });
  });
}

if (elements.openOptionsLink) {
  elements.openOptionsLink.addEventListener('click', (event) => {
    event.preventDefault();
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/dashboard/dashboard.html#settings') });
  });
}

if (elements.openDashboard) {
  elements.openDashboard.addEventListener('click', (event) => {
    event.preventDefault();
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/dashboard/dashboard.html') });
  });
}

if (elements.openSiteReport) {
  elements.openSiteReport.addEventListener('click', (event) => {
    event.preventDefault();
    const targetUrl = currentHost
      ? `ui/site-report/report.html?host=${encodeURIComponent(currentHost)}`
      : 'ui/site-report/report.html';
    chrome.tabs.create({ url: chrome.runtime.getURL(targetUrl) });
  });
}

// Cleanup on hide
window.addEventListener('pagehide', () => {
  clearPauseCountdownTimer();
  cancelAll(document);
});

bindPressPop(document);

// Boot: render immediately, then sweep >=120ms after first paint while protected.
void refresh().then(() => {
  if (masterEnabled && !sitePaused) sweep(elements.sweepPanel);
});
