/*
 * AUVYQ Privileged Threat Interstitial Controller.
 * Executes THREAT_ACTION and REPORT_FALSE_POSITIVE only from trusted extension origin.
 */
import { bindPressPop } from '../motion.js';

let requestCounter = 0;
function nextRequestId() {
  requestCounter += 1;
  return `tw-${Date.now()}-${requestCounter}-${Math.random().toString(36).slice(2, 8)}`;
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

const $ = (id) => document.getElementById(id);

function applyTheme(theme) {
  const target = theme || 'system';
  const resolved = target === 'system'
    ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : target;
  document.documentElement.setAttribute('data-theme', resolved);
}

chrome.storage?.local?.get?.('settings', (res) => applyTheme(res?.settings?.theme));

const params = new URLSearchParams(window.location.search);
const parsedTabId = Number(params.get('tabId'));
const tabId = Number.isInteger(parsedTabId) && parsedTabId >= 0 ? parsedTabId : undefined;
const intent = params.get('intent') || '';

let currentHost = '';
let currentUrl = '';
let isConfirmedThreat = false;

function formatHttpsUrl(host) {
  const safeHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `https://${safeHost}/`;
}

function resolveReturnUrl(rawUrl, host) {
  if (typeof rawUrl === 'string' && rawUrl.length > 0) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
    } catch {
      // fall back to HTTPS host root
    }
  }
  return host ? formatHttpsUrl(host) : '';
}

function setActionButtonsDisabled(disabled) {
  for (const id of ['tw-leave', 'tw-block', 'tw-continue', 'tw-allowlist', 'tw-report']) {
    const btn = $(id);
    if (btn) btn.disabled = disabled;
  }
}

async function loadThreatState() {
  try {
    const res = await rpc('GET_TAB_STATE', tabId !== undefined ? { tabId } : {});
    const state = res?.state;
    if (!state) {
      $('tw-host').textContent = 'No active warning for this tab.';
      $('tw-status').textContent = 'You can safely navigate away or close this page.';
      setActionButtonsDisabled(true);
      return;
    }

    currentHost = state.host || '';
    currentUrl = resolveReturnUrl(state.url, currentHost);
    $('tw-host').textContent = currentHost || 'Unknown destination';

    const risk = state.risk || {};
    isConfirmedThreat = risk.threatType === 'confirmed' || risk.severity === 'malicious';
    $('tw-badge').textContent = isConfirmedThreat ? 'CONFIRMED THREAT' : 'HEURISTIC WARNING';
    $('tw-title').textContent = isConfirmedThreat
      ? 'Confirmed Malicious Destination'
      : 'Suspicious Website Detected';

    const list = $('tw-signals');
    const reasons = Array.isArray(risk.reasons) && risk.reasons.length > 0
      ? risk.reasons
      : ['Suspicious domain or form behavior detected locally'];
    list.replaceChildren(...reasons.map((r) => {
      const li = document.createElement('li');
      li.textContent = String(r);
      return li;
    }));

    if (intent === 'block') {
      $('tw-status').textContent = 'Confirm permanent site block or choose another action below.';
    } else if (intent === 'continue') {
      if (isConfirmedThreat) {
        const box = $('tw-confirm-box');
        if (box) box.hidden = false;
        $('tw-confirm-input')?.focus();
      }
      $('tw-status').textContent = isConfirmedThreat
        ? 'Type CONTINUE below and select Continue for Session to proceed at your own risk.'
        : 'Select Continue for Session to proceed to this destination, or leave safely.';
    }
  } catch {
    $('tw-status').textContent = 'Unable to load threat context for this tab.';
  }
}

async function runThreatAction(action) {
  $('tw-status').textContent = 'Applying security action...';
  try {
    if (action === 'report_false_positive') {
      await rpc('REPORT_FALSE_POSITIVE', tabId !== undefined ? { tabId } : {});
    } else {
      await rpc('THREAT_ACTION', { ...(tabId !== undefined ? { tabId } : {}), action });
    }
    if (action === 'leave' || action === 'block') {
      window.location.replace('about:blank');
      return;
    }
    if (currentUrl && (action === 'allowlist' || action === 'report_false_positive' || action === 'continue')) {
      window.location.replace(currentUrl);
    }
  } catch (err) {
    $('tw-status').textContent = err instanceof Error ? err.message : 'Action failed.';
  }
}

$('tw-leave')?.addEventListener('click', () => { void runThreatAction('leave'); });
$('tw-block')?.addEventListener('click', () => { void runThreatAction('block'); });
$('tw-continue')?.addEventListener('click', () => {
  if (isConfirmedThreat) {
    const box = $('tw-confirm-box');
    const input = $('tw-confirm-input');
    if (box && box.hidden) {
      box.hidden = false;
      $('tw-status').textContent = 'Type CONTINUE in capital letters to proceed for this session.';
      input?.focus();
      return;
    }
    if (input?.value !== 'CONTINUE') {
      $('tw-status').textContent = 'Type CONTINUE in capital letters to confirm.';
      input?.focus();
      return;
    }
  }
  void runThreatAction('continue');
});
$('tw-allowlist')?.addEventListener('click', () => { void runThreatAction('allowlist'); });
$('tw-report')?.addEventListener('click', () => { void runThreatAction('report_false_positive'); });

bindPressPop(document);
void loadThreatState();
