/*
 * AUVYQ Dashboard Entry Controller.
 * Orchestrates navigation, overview, presets/settings, diagnostics, backup, and
 * delegates subpanels to ./panels/*.js. Zero innerHTML or window.confirm usages.
 */
import { animateShieldState, sweep, bindPressPop } from '../motion.js';
import { $, rpc, t, computeGradeClass, createSvg, showToast, makeSwitch } from './shared.js';
import {
  loadActivityPanel,
  loadCustomRulesPanel,
  bindCustomRulesEvents,
  renderWhitelistPanel
} from './panels/activity-rules.js';
import {
  loadCookies,
  bindCookieControls,
  loadThreats,
  bindThreatControls,
  initAiInspector
} from './panels/threats-cookies.js';
import { loadAiIntelligenceOverview } from './panels/ai-intelligence.js';

// ---- theme -----------------------------------------------------------------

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
  if (currentConfiguredTheme === 'system') applyTheme('system');
});

chrome.storage?.onChanged?.addListener((changes, area) => {
  if (area === 'local' && changes.settings?.newValue) {
    const nextSettings = changes.settings.newValue;
    if (nextSettings.theme) {
      applyTheme(nextSettings.theme);
      const themeSelect = $('theme-select');
      if (themeSelect && themeSelect.value !== nextSettings.theme) {
        themeSelect.value = nextSettings.theme;
      }
    }
    void loadSettings(nextSettings);
    void loadOverview();
  }
});

// ---- navigation ------------------------------------------------------------

document.querySelectorAll('.auvyq-nav-item').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.auvyq-nav-item').forEach((b) => b.classList.remove('active'));
    button.classList.add('active');
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    const panel = $(`panel-${button.dataset.section}`);
    if (panel !== null) panel.classList.add('active');
    if (button.dataset.section === 'activity') void loadActivityPanel();
    if (button.dataset.section === 'custom-rules') void loadCustomRulesPanel();
  });
});

// ---- overview --------------------------------------------------------------

async function renderChart() {
  try {
    const history = await rpc('GET_STATS_HISTORY');
    const chart = $('chart');
    chart.textContent = '';
    const days = Object.keys(history).sort().slice(-14);
    const max = Math.max(1, ...days.map((day) => {
      const s = history[day];
      return (s.adsBlocked || 0) + (s.trackersBlocked || 0) + (s.paramsStripped || 0);
    }));
    for (const day of days) {
      const s = history[day];
      const value = (s.adsBlocked || 0) + (s.trackersBlocked || 0) + (s.paramsStripped || 0);
      const bar = document.createElement('div');
      bar.className = 'chart-bar';
      bar.style.height = `${Math.max(2, Math.round((value / max) * 100))}%`;
      bar.title = `${day}: ${value} blocked`;
      chart.appendChild(bar);
    }
  } catch {
    // chart is decorative
  }
}

async function loadOverview() {
  try {
    const data = await rpc('GET_SNAPSHOT');
    const snapshot = data && typeof data.snapshot === 'object' ? data.snapshot : {};
    const total =
      (snapshot.adsBlocked || 0) + (snapshot.trackersBlocked || 0) + (snapshot.paramsStripped || 0) +
      (snapshot.cosmeticHidden || 0) + (snapshot.threats || 0) + (snapshot.cookiesCleaned || 0);
    $('total-blocked').textContent = String(total);

    const rawScore = typeof data.privacyScore === 'number'
      ? data.privacyScore
      : (data.privacyReport?.score ?? (data.masterEnabled !== false ? 88 : 30));
    const gradeInfo = computeGradeClass(rawScore, data.privacyReport?.grade);

    const scoreValEl = $('overview-privacy-score');
    if (scoreValEl) scoreValEl.textContent = String(rawScore);
    const scoreGradeEl = $('overview-privacy-grade');
    if (scoreGradeEl) {
      scoreGradeEl.textContent = gradeInfo.grade;
      scoreGradeEl.className = `privacy-grade-badge ${gradeInfo.class}`;
    }
    const scoreLabelEl = $('overview-privacy-label');
    if (scoreLabelEl) scoreLabelEl.textContent = gradeInfo.label;

    $('d-ads').textContent = String(snapshot.adsBlocked || 0);
    $('d-trackers').textContent = String(snapshot.trackersBlocked || 0);
    $('d-params').textContent = String(snapshot.paramsStripped || 0);
    $('d-cosmetic').textContent = String(snapshot.cosmeticHidden || 0);
    $('d-threats').textContent = String(snapshot.threats || 0);
    $('d-cookies').textContent = String(snapshot.cookiesCleaned || 0);

    const state = $('overview-state');
    if (data.masterEnabled === false) {
      state.className = 'auvyq-pill auvyq-pill-disabled';
      state.textContent = 'Protection disabled';
      animateShieldState($('shield-stage'), 'disabled');
    } else {
      state.className = 'auvyq-pill auvyq-pill-protected';
      state.textContent = 'Protected';
      animateShieldState($('shield-stage'), 'protected');
    }
    void renderChart();
  } catch {
    $('overview-state').textContent = 'Unavailable';
  }
}

// ---- protection (presets + modules) ----------------------------------------

const PRESET_KEYS = ['basic', 'balanced', 'strong', 'maximum', 'expert'];

const PRESET_INFO = {
  basic: {
    key: 'basic',
    label: t('presetBasicName', 'Basic'),
    desc: t('presetBasicDesc', 'Essential ad blocking with maximum compatibility.'),
    tag: t('presetBasicTag', 'Best when you want simple ad blocking with minimal site impact.'),
    recommended: false,
    statusTitle: 'Basic protection is active',
    statusDesc: 'Essential ad blocking with maximum compatibility. Best when you want simple ad blocking with minimal site impact.',
    toast: 'Basic protection enabled.'
  },
  balanced: {
    key: 'balanced',
    label: t('presetBalancedName', 'Standard (Balanced)'),
    desc: t('presetBalancedDesc', 'Everyday ad, tracker, cookie, and threat protection.'),
    tag: t('presetBalancedTag', 'Recommended for most users. Blocks ads & trackers with 100% site compatibility.'),
    recommended: true,
    statusTitle: 'Standard (Balanced) protection is active',
    statusDesc: 'Everyday ad, tracker, cookie, and threat protection. Recommended for most browsing.',
    toast: 'Standard protection enabled.'
  },
  strong: {
    key: 'strong',
    label: t('presetStrongName', 'Strong'),
    desc: t('presetStrongDesc', 'Stronger tracking and threat protection.'),
    tag: t('presetStrongTag', 'More protection with annoyance blocking enabled.'),
    recommended: false,
    statusTitle: 'Strong protection is active',
    statusDesc: 'Stronger tracking and threat protection with annoyance blocking.',
    toast: 'Strong protection enabled.'
  },
  maximum: {
    key: 'maximum',
    label: t('presetMaximumName', 'Strict (Maximum)'),
    desc: t('presetMaximumDesc', 'Maximum available protection, including fingerprint defenses and cookie consent handling.'),
    tag: t('presetMaximumTag', 'Strongest privacy defense. Automatically hides annoying cookie banners and shields fingerprints.'),
    recommended: false,
    statusTitle: 'Strict (Maximum) protection is active',
    statusDesc: 'Maximum available protection, including fingerprint defenses and cookie consent handling.',
    toast: 'Strict protection enabled.'
  },
  expert: {
    key: 'expert',
    label: t('presetExpertName', 'Custom (Expert)'),
    desc: t('presetExpertDesc', 'Full manual control over protection modules and custom filters.'),
    tag: t('presetExpertTag', 'Configure each protection module and custom rules individually.'),
    recommended: false,
    statusTitle: 'Custom (Expert) protection is active',
    statusDesc: 'Manual protection control. Configure each protection module and custom filter individually.',
    toast: 'Custom protection settings active.'
  }
};

const MODULE_INFO = [
  { key: 'ads', name: t('moduleAdsName', 'Ad Blocking'), desc: t('moduleAdsDesc', 'Blocks known ads and advertising requests.') },
  { key: 'trackers', name: t('moduleTrackersName', 'Tracker Blocking'), desc: t('moduleTrackersDesc', 'Stops known trackers and tracking requests across websites.') },
  { key: 'annoyances', name: t('moduleAnnoyancesName', 'Annoyance Blocking'), desc: t('moduleAnnoyancesDesc', 'Blocks cookie consent banners, newsletter prompts, and intrusive overlays.') },
  { key: 'cookies', name: t('moduleCookiesName', 'Cookie Guard'), desc: t('moduleCookiesDesc', 'Removes selected tracking cookies from third-party sites.') },
  { key: 'heuristics', name: t('moduleHeuristicsName', 'Threat Detection'), desc: t('moduleHeuristicsDesc', 'Detects suspicious websites, domain lookalikes, and risky login pages.') },
  { key: 'fingerprintShields', name: t('moduleFpName', 'Fingerprint Protection'), desc: t('moduleFpDesc', 'Reduces browser fingerprinting signals.') }
];

const FP_INFO = [
  { key: 'canvas', name: 'Canvas Defense', desc: 'Adds subtle noise to canvas readback' },
  { key: 'webgl', name: 'WebGL Masking', desc: 'Masks GPU vendor and renderer strings' },
  { key: 'navigator', name: 'Navigator Protection', desc: 'Generalizes hardware and platform metadata' },
  { key: 'screen', name: 'Screen Obfuscation', desc: 'Hides exact display geometry and placement' },
  { key: 'timing', name: 'Timing Jitter', desc: 'Reduces high-resolution timer precision' }
];

function updatePresetStatusBanner(presetKey) {
  const banner = $('preset-status-banner');
  const titleEl = $('preset-status-title');
  const descEl = $('preset-status-desc');
  const iconEl = $('preset-status-icon');
  if (!banner || !titleEl || !descEl) return;
  const info = PRESET_INFO[presetKey] || PRESET_INFO.balanced;
  banner.classList.toggle('is-expert', presetKey === 'expert');
  banner.classList.toggle('is-protected', presetKey !== 'expert');
  titleEl.textContent = info.statusTitle;
  descEl.textContent = info.statusDesc;
  if (iconEl) {
    const svg = presetKey === 'expert'
      ? createSvg(20, [['polyline', { points: '4 17 10 11 4 5' }], ['line', { x1: '12', y1: '19', x2: '20', y2: '19' }]])
      : createSvg(20, [['path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' }], ['polyline', { points: '9 12 11 14 15 10' }]]);
    iconEl.replaceChildren(svg);
  }
}

let presetSequence = 0;
async function applyPresetChoice(key) {
  const seq = ++presetSequence;
  const info = PRESET_INFO[key] || PRESET_INFO.balanced;
  try {
    const updated = await rpc('SET_SETTINGS', { preset: key });
    if (seq !== presetSequence) return;
    await loadSettings(updated);
    showToast(info.toast);
  } catch {
    if (seq !== presetSequence) return;
    await loadSettings();
    showToast('Could not apply this protection profile. Your previous settings are still active.', true);
  }
}

let moduleSequence = 0;
async function toggleModule(key, next) {
  const seq = ++moduleSequence;
  try {
    const updated = await rpc('SET_SETTINGS', { modules: { [key]: next } });
    if (seq !== moduleSequence) return;
    await loadSettings(updated);
    const activeInfo = PRESET_INFO[updated.preset] || PRESET_INFO.expert;
    showToast(updated.preset === 'expert' ? 'Custom protection settings active.' : `${activeInfo.label} protection active.`);
  } catch {
    if (seq !== moduleSequence) return;
    await loadSettings();
    showToast('Could not update module settings.', true);
  }
}

async function toggleFpShield(key, next) {
  try {
    const updated = await rpc('SET_SETTINGS', { fpShields: { [key]: next } });
    await loadSettings(updated);
  } catch {
    await loadSettings();
    showToast('Could not update fingerprint defense setting.', true);
  }
}

async function loadSettings(providedSettings) {
  try {
    const settings = providedSettings || await rpc('GET_SETTINGS');
    const focusedPresetId = document.activeElement?.id?.startsWith('preset-') ? document.activeElement.id : null;
    const focusedSwitchLabel = document.activeElement?.classList?.contains('auvyq-switch')
      ? document.activeElement.getAttribute('aria-label')
      : null;

    const grid = $('preset-grid');
    grid.textContent = '';
    const activePreset = settings.preset || 'balanced';

    for (const [key, info] of Object.entries(PRESET_INFO)) {
      const isSelected = activePreset === key;
      const option = document.createElement('button');
      option.type = 'button';
      option.className = `preset-option${isSelected ? ' selected' : ''}`;
      option.setAttribute('role', 'radio');
      option.setAttribute('aria-checked', String(isSelected));
      option.setAttribute('tabindex', isSelected ? '0' : '-1');
      option.id = `preset-${key}`;

      const header = document.createElement('div');
      header.className = 'preset-header';
      const name = document.createElement('span');
      name.className = 'preset-name';
      name.textContent = info.label;

      const statusIndicator = document.createElement('span');
      statusIndicator.className = 'preset-status-indicator';
      statusIndicator.setAttribute('aria-hidden', 'true');
      statusIndicator.appendChild(createSvg(12, [['polyline', { points: '20 6 9 17 4 12' }]], 3));
      header.append(name, statusIndicator);
      option.appendChild(header);

      if (info.recommended) {
        const rec = document.createElement('span');
        rec.className = 'preset-recommended';
        rec.textContent = 'RECOMMENDED';
        option.appendChild(rec);
      }

      const desc = document.createElement('p');
      desc.className = 'preset-desc';
      desc.textContent = info.desc;
      option.appendChild(desc);

      if (info.tag) {
        const tag = document.createElement('div');
        tag.className = 'preset-tradeoff';
        tag.textContent = info.tag;
        option.appendChild(tag);
      }

      option.addEventListener('click', () => { void applyPresetChoice(key); });
      option.addEventListener('keydown', (e) => {
        const idx = PRESET_KEYS.indexOf(key);
        let nextKey = null;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void applyPresetChoice(key); return; }
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextKey = PRESET_KEYS[(idx + 1) % PRESET_KEYS.length];
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') nextKey = PRESET_KEYS[(idx - 1 + PRESET_KEYS.length) % PRESET_KEYS.length];
        else if (e.key === 'Home') nextKey = PRESET_KEYS[0];
        else if (e.key === 'End') nextKey = PRESET_KEYS[PRESET_KEYS.length - 1];
        if (nextKey) {
          e.preventDefault();
          $(`preset-${nextKey}`)?.focus();
          void applyPresetChoice(nextKey);
        }
      });

      grid.appendChild(option);
    }

    if (focusedPresetId) (document.getElementById(focusedPresetId) || $(`preset-${activePreset}`))?.focus();
    updatePresetStatusBanner(activePreset);

    const moduleList = $('module-list');
    moduleList.textContent = '';
    for (const mod of MODULE_INFO) {
      const row = document.createElement('div');
      row.className = 'module-row';
      const info = document.createElement('div');
      info.className = 'module-info';
      const name = document.createElement('span');
      name.className = 'module-name';
      name.textContent = mod.name;
      const desc = document.createElement('span');
      desc.className = 'module-desc';
      desc.textContent = mod.desc;
      info.append(name, desc);
      row.append(info, makeSwitch(settings.modules[mod.key] === true, mod.name, (next) => { void toggleModule(mod.key, next); }));
      moduleList.appendChild(row);
    }

    if (focusedSwitchLabel) {
      document.querySelector(`[aria-label="${CSS.escape(focusedSwitchLabel)}"]`)?.focus();
    }

    const fpList = $('fp-list');
    if (fpList) {
      fpList.textContent = '';
      for (const shield of FP_INFO) {
        const row = document.createElement('div');
        row.className = 'module-row';
        const info = document.createElement('div');
        info.className = 'module-info';
        const name = document.createElement('span');
        name.className = 'module-name';
        name.textContent = shield.name;
        const desc = document.createElement('span');
        desc.className = 'module-desc';
        desc.textContent = shield.desc;
        info.append(name, desc);
        row.append(info, makeSwitch(settings.fpShields[shield.key] === true, shield.name, (next) => { void toggleFpShield(shield.key, next); }));
        fpList.appendChild(row);
      }
    }

    renderWhitelistPanel(settings, loadSettings);

    if ($('theme-select')) $('theme-select').value = settings.theme;
    if ($('retention-select')) $('retention-select').value = String(settings.logRetentionDays);
    if ($('telemetry-switch')) $('telemetry-switch').setAttribute('aria-checked', String(settings.telemetryOptIn === true));
    const aiCfg = settings.ai || { enabled: true, localLlmEnabled: true, privacyStrictMode: true };
    if ($('ai-enabled-switch')) $('ai-enabled-switch').setAttribute('aria-checked', String(aiCfg.enabled !== false));
    if ($('ai-llm-switch')) $('ai-llm-switch').setAttribute('aria-checked', String(aiCfg.localLlmEnabled !== false));
    if ($('ai-privacy-switch')) $('ai-privacy-switch').setAttribute('aria-checked', String(aiCfg.privacyStrictMode !== false));
    applyTheme(settings.theme);
  } catch {
    // keep last rendered state
  }
}

$('theme-select')?.addEventListener('change', (event) => {
  const theme = event.target.value;
  applyTheme(theme);
  rpc('SET_SETTINGS', { theme }).catch(() => undefined);
});

$('retention-select')?.addEventListener('change', (event) => {
  rpc('SET_SETTINGS', { logRetentionDays: Number(event.target.value) }).catch(() => undefined);
});

$('telemetry-switch')?.addEventListener('click', () => {
  const next = $('telemetry-switch').getAttribute('aria-checked') !== 'true';
  $('telemetry-switch').setAttribute('aria-checked', String(next));
  rpc('SET_SETTINGS', { telemetryOptIn: next }).catch(() => undefined);
});

async function toggleAiSetting(key, switchEl) {
  const next = switchEl.getAttribute('aria-checked') !== 'true';
  switchEl.setAttribute('aria-checked', String(next));
  try {
    const updated = await rpc('SET_SETTINGS', { ai: { [key]: next } });
    await loadSettings(updated);
    await loadAiIntelligenceOverview(loadSettings);
    showToast('AI privacy settings updated.');
  } catch {
    await loadSettings();
    showToast('Could not update AI setting.', true);
  }
}

$('ai-enabled-switch')?.addEventListener('click', () => {
  void toggleAiSetting('enabled', $('ai-enabled-switch'));
});
$('ai-llm-switch')?.addEventListener('click', () => {
  void toggleAiSetting('localLlmEnabled', $('ai-llm-switch'));
});
$('ai-privacy-switch')?.addEventListener('click', () => {
  void toggleAiSetting('privacyStrictMode', $('ai-privacy-switch'));
});

// ---- reports / updates / backup --------------------------------------------

$('open-site-report')?.addEventListener('click', async () => {
  try {
    const webTabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }).catch(() => []);
    const candidate = webTabs.find((tab) => tab.active) || webTabs[0];
    let targetUrl = 'ui/site-report/report.html';
    if (candidate?.url) {
      try {
        const host = new URL(candidate.url).hostname;
        if (host) targetUrl += `?host=${encodeURIComponent(host)}`;
      } catch {
        // ignore invalid url
      }
    }
    chrome.tabs.create({ url: chrome.runtime.getURL(targetUrl) });
  } catch {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/site-report/report.html') });
  }
});

async function refreshUpdateStatusCard() {
  try {
    const state = await rpc('GET_UPDATE_STATE');
    if (!state) return;
    if ($('update-config-badge')) {
      $('update-config-badge').textContent = state.endpointConfigured
        ? (state.isStale ? 'Stale Remote Feed' : 'Signed Remote Feed')
        : 'Offline Bundled Baseline';
    }
    if ($('update-status')) {
      if (!state.endpointConfigured) {
        $('update-status').textContent = 'Bundled baseline active (remote endpoint not configured).';
      } else if (state.status === 'failed') {
        $('update-status').textContent = `Last check failed (${state.lastError || 'network error'}). Previous rules remain active.`;
      } else {
        $('update-status').textContent = `Up to date (${state.lastAppliedVersion || 'baseline'}).`;
      }
    }
    if ($('update-meta-details')) {
      const lastCheckText = state.lastCheck > 0 ? new Date(state.lastCheck).toLocaleString() : 'Never';
      const nextCheckText = state.nextScheduledCheckAt ? new Date(state.nextScheduledCheckAt).toLocaleString() : 'Manual';
      $('update-meta-details').textContent =
        `Generation: ${state.activeGenerationId || 'bundled-baseline'} · DNR Rules: ${state.dnrRuleCount ?? 0} · Cosmetics: ${state.cosmeticSelectorCount ?? 0} · Last check: ${lastCheckText} · Next: ${nextCheckText}`;
    }
    if ($('rollback-updates')) {
      $('rollback-updates').hidden = !state.hasLastGoodPack;
    }
  } catch {
    // non-fatal
  }
}

$('check-updates')?.addEventListener('click', async () => {
  $('update-status').textContent = 'Checking…';
  try {
    const result = await rpc('CHECK_UPDATES');
    if (result.ok) {
      $('update-status').textContent = 'Up to date. Protection rules are current.';
      sweep($('update-status').parentElement);
    } else if (result.failureCategory === 'NOT_CONFIGURED') {
      $('update-status').textContent = 'Remote update endpoint not configured. Bundled baseline protection remains active.';
    } else {
      $('update-status').textContent = 'Update failed. Your previous protection rules are still active. Try again later.';
    }
    await refreshUpdateStatusCard();
  } catch {
    $('update-status').textContent = 'Update failed. Your previous protection rules are still active.';
  }
});

$('rollback-updates')?.addEventListener('click', async () => {
  try {
    const res = await rpc('ROLLBACK_UPDATES');
    if (res?.restored) {
      showToast('Restored last-known-good filter pack.');
    } else {
      showToast(res?.error || 'No last-known-good pack available.', true);
    }
    await refreshUpdateStatusCard();
  } catch {
    showToast('Rollback failed.', true);
  }
});

function setBackupStatus(text) {
  $('backup-status').textContent = text;
}

$('backup-export')?.addEventListener('click', async () => {
  const password = $('backup-password').value;
  if (password.length < 8) {
    setBackupStatus('Password must be at least 8 characters.');
    return;
  }
  setBackupStatus('Encrypting…');
  try {
    const result = await rpc('EXPORT_BACKUP', { password });
    const bytes = new Uint8Array(result.bytes);
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `auvyq-backup-${new Date().toISOString().slice(0, 10)}.auvyq`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    setBackupStatus('Backup exported.');
  } catch (error) {
    setBackupStatus(`Export failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
});

$('backup-import')?.addEventListener('click', () => $('backup-file').click());

$('backup-file')?.addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (file === undefined) return;
  if (file.size > 8 * 1024 * 1024) {
    setBackupStatus('Backup file is too large.');
    return;
  }
  const password = $('backup-password').value;
  if (password.length < 8) {
    setBackupStatus('Enter the backup password first.');
    return;
  }
  setBackupStatus('Decrypting…');
  try {
    const buffer = new Uint8Array(await file.arrayBuffer());
    const result = await rpc('IMPORT_BACKUP', { data: Array.from(buffer), password });
    setBackupStatus(`Backup imported (${result.restored.length} sections restored).`);
    void loadSettings();
    void loadOverview();
  } catch (error) {
    setBackupStatus(`Import failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
  event.target.value = '';
});

// ---- diagnostics + clear dialog --------------------------------------------

async function loadDiagnostics() {
  try {
    const data = await rpc('GET_DIAGNOSTICS');
    $('diagnostics').textContent = JSON.stringify(data, null, 2);
    const meta = data?.filterMetadata;
    if (meta) {
      if ($('about-static-rules') && typeof meta.totalCompiledDnrRules === 'number') {
        $('about-static-rules').textContent = `${meta.totalCompiledDnrRules} Native Rules`;
      }
      if ($('about-cosmetic-rules') && typeof meta.cosmeticTotal === 'number') {
        $('about-cosmetic-rules').textContent = `${meta.cosmeticTotal} Compiled Selectors`;
      }
    }
  } catch {
    $('diagnostics').textContent = 'Diagnostics unavailable.';
  }
}

$('copy-diagnostics')?.addEventListener('click', () => {
  const text = $('diagnostics')?.textContent || '';
  if (text) {
    navigator.clipboard.writeText(text).then(() => showToast('Diagnostics copied to clipboard.')).catch(() => undefined);
  }
});

const clearDialog = $('clear-data-dialog');
const cancelClearBtn = $('cancel-clear-btn');
const confirmClearBtn = $('confirm-clear-btn');
const confirmClearAck = $('confirm-clear-ack');

function syncClearAckState() {
  if (!confirmClearBtn || !confirmClearAck) return;
  confirmClearBtn.disabled = confirmClearAck.checked !== true;
}

function openClearDialog() {
  if (!clearDialog) return;
  if (confirmClearAck) confirmClearAck.checked = false;
  syncClearAckState();
  clearDialog.classList.add('open');
  cancelClearBtn?.focus();
}

function closeClearDialog() {
  if (!clearDialog) return;
  clearDialog.classList.remove('open');
  if (confirmClearAck) confirmClearAck.checked = false;
  syncClearAckState();
  $('clear-data')?.focus();
}

confirmClearAck?.addEventListener('change', syncClearAckState);
$('clear-data')?.addEventListener('click', openClearDialog);
cancelClearBtn?.addEventListener('click', closeClearDialog);
clearDialog?.addEventListener('click', (e) => {
  if (e.target === clearDialog) closeClearDialog();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && clearDialog?.classList.contains('open')) closeClearDialog();
});
clearDialog?.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    if (e.shiftKey) {
      if (document.activeElement === cancelClearBtn) {
        e.preventDefault();
        (confirmClearBtn?.disabled ? confirmClearAck : confirmClearBtn)?.focus();
      }
    } else if (document.activeElement === confirmClearBtn || (confirmClearBtn?.disabled && document.activeElement === confirmClearAck)) {
      e.preventDefault();
      cancelClearBtn?.focus();
    }
  }
});

confirmClearBtn?.addEventListener('click', async () => {
  if (confirmClearAck && !confirmClearAck.checked) {
    syncClearAckState();
    return;
  }
  confirmClearBtn.disabled = true;
  confirmClearBtn.textContent = 'Resetting…';
  try {
    await rpc('CLEAR_AUVYQ_DATA');
    showToast('All AUVYQ data has been reset to factory defaults.');
    closeClearDialog();
    await Promise.all([
      loadSettings(),
      loadOverview(),
      loadActivityPanel(),
      loadCustomRulesPanel(),
      loadCookies(),
      loadThreats(),
      loadDiagnostics(),
      loadAiIntelligenceOverview(loadSettings)
    ]);
  } catch (error) {
    showToast(
      `Reset incomplete: ${error instanceof Error ? error.message : 'unknown error'}. Check Settings diagnostics and retry.`,
      true
    );
  } finally {
    confirmClearBtn.textContent = 'Reset All Data';
    syncClearAckState();
  }
});

function handleHashNavigation() {
  const hash = window.location.hash.replace(/^#/, '');
  if (hash) {
    const targetNav = document.querySelector(`.auvyq-nav-item[data-section="${CSS.escape(hash)}"]`);
    if (targetNav) targetNav.click();
  }
}
window.addEventListener('hashchange', handleHashNavigation);
setTimeout(handleHashNavigation, 50);

bindPressPop(document);
const extVersion = chrome.runtime?.getManifest?.().version || '0.4.0';
const brandBadge = document.querySelector('.brand-badge');
if (brandBadge) brandBadge.textContent = `v${extVersion}`;
if ($('about-version')) $('about-version').textContent = `Version ${extVersion} — Manifest V3, local-first.`;
if ($('about-version-badge')) $('about-version-badge').textContent = `v${extVersion}`;

chrome.storage?.local?.get?.('settings', (result) => {
  applyTheme(result?.settings?.theme || 'system');
});

bindCookieControls();
bindThreatControls();
bindCustomRulesEvents();
initAiInspector();

void loadOverview();
void loadSettings();
void loadCookies();
void loadThreats();
void loadDiagnostics();
void refreshUpdateStatusCard();
void loadActivityPanel();
void loadCustomRulesPanel();
void loadAiIntelligenceOverview(loadSettings);
