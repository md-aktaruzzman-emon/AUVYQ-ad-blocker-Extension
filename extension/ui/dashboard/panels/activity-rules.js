/*
 * Dashboard panels for Network Activity, Custom Filter Rules, and Site Exceptions.
 * All DOM updates use safe element APIs (no innerHTML).
 */
import { $, rpc, createSvg, showToast } from '../shared.js';

function appendEmptyRow(list, message) {
  const emptyLi = document.createElement('li');
  emptyLi.className = 'cookie-row empty';
  const span = document.createElement('span');
  span.className = 'section-note empty-row-note';
  span.textContent = message;
  emptyLi.appendChild(span);
  list.replaceChildren(emptyLi);
}

export async function loadActivityPanel() {
  try {
    const data = await rpc('GET_SNAPSHOT');
    const snapshot = data && typeof data.snapshot === 'object' ? data.snapshot : {};
    const totalNetworkBlocked = (snapshot.adsBlocked || 0) + (snapshot.trackersBlocked || 0);
    const totalProtectedEvents = totalNetworkBlocked
      + (snapshot.paramsStripped || 0)
      + (snapshot.cosmeticHidden || 0)
      + (snapshot.threats || 0)
      + (snapshot.cookiesCleaned || 0);

    const mbSaved = ((totalNetworkBlocked * 85) / 1024).toFixed(1);
    const bandwidthEl = $('act-bandwidth');
    if (bandwidthEl) bandwidthEl.textContent = `${mbSaved} MB`;

    const secondsSaved = Math.round((totalNetworkBlocked * 110) / 1000);
    const timeSavedEl = $('act-time-saved');
    if (timeSavedEl) {
      timeSavedEl.textContent = secondsSaved >= 60
        ? `${(secondsSaved / 60).toFixed(1)} min`
        : `${secondsSaved}s`;
    }

    const totalScreenedEl = $('act-total-screened');
    if (totalScreenedEl) totalScreenedEl.textContent = String(totalProtectedEvents);

    const trackersStoppedEl = $('act-trackers-stopped');
    if (trackersStoppedEl) trackersStoppedEl.textContent = String(snapshot.trackersBlocked || 0);

    const list = $('activity-domain-list');
    if (!list) return;

    const activeLayers = [
      { name: 'Ad Network Requests', count: snapshot.adsBlocked || 0, layer: 'DNR Ruleset (ads)', action: 'Blocked' },
      { name: 'Tracking & Analytics Beacons', count: snapshot.trackersBlocked || 0, layer: 'DNR Ruleset (trackers)', action: 'Blocked' },
      { name: 'Cross-Site Tracking Tokens', count: snapshot.paramsStripped || 0, layer: 'DNR Transform ($removeparam)', action: 'Stripped' },
      { name: 'Cosmetic In-Page Ads', count: snapshot.cosmeticHidden || 0, layer: 'Cosmetic Engine (CSS Injection)', action: 'Hidden' },
      { name: 'Phishing & Impersonation Domains', count: snapshot.threats || 0, layer: 'Heuristic Threat Intelligence', action: 'Stopped' },
      { name: 'Profiling Tracking Identifiers', count: snapshot.cookiesCleaned || 0, layer: 'Cookie Guard (24h Lifetime)', action: 'Isolated' }
    ].filter((item) => item.count > 0);

    if (activeLayers.length === 0) {
      appendEmptyRow(list, 'No blocked events recorded for today yet. Protection is active and monitoring requests locally.');
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of activeLayers) {
      const li = document.createElement('li');
      li.className = 'cookie-row';

      const domainSpan = document.createElement('span');
      domainSpan.className = 'cookie-domain';
      domainSpan.textContent = item.name;

      const countSpan = document.createElement('span');
      countSpan.className = 'cookie-name';
      countSpan.textContent = `${item.count} events intercepted`;

      const catWrap = document.createElement('span');
      catWrap.className = 'cookie-cat analytics';
      const dot = document.createElement('span');
      dot.className = 'cat-dot';
      catWrap.append(dot, document.createTextNode(item.layer));

      const actionWrap = document.createElement('div');
      actionWrap.className = 'cookie-action-wrap';
      const pill = document.createElement('span');
      pill.className = 'chip-val protected';
      pill.textContent = item.action;
      actionWrap.appendChild(pill);

      li.append(domainSpan, countSpan, catWrap, actionWrap);
      fragment.appendChild(li);
    }
    list.replaceChildren(fragment);
  } catch {
    // Non-fatal
  }
}

export async function loadCustomRulesPanel() {
  const list = $('custom-rules-list');
  if (!list) return;

  try {
    const data = await rpc('GET_CUSTOM_RULES');
    const rules = Array.isArray(data?.rules) ? data.rules : [];

    if (rules.length === 0) {
      appendEmptyRow(list, 'No custom rules configured yet. Launch the Visual Element Picker or add a rule above.');
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const rule of rules) {
      const li = document.createElement('li');
      li.className = 'cookie-row';

      const catWrap = document.createElement('span');
      const badge = document.createElement('span');
      badge.className = rule.type === 'network' ? 'rule-type-badge network' : 'rule-type-badge cosmetic';
      badge.textContent = rule.type === 'network' ? 'Network' : 'Cosmetic';
      catWrap.appendChild(badge);

      const domainSpan = document.createElement('span');
      domainSpan.className = 'cookie-domain rule-domain-cell';
      domainSpan.textContent = rule.domain ? rule.domain : 'All Websites';
      domainSpan.title = domainSpan.textContent;

      const patternSpan = document.createElement('span');
      patternSpan.className = 'cookie-name rule-pattern-mono';
      patternSpan.textContent = rule.rawText || '';
      patternSpan.title = rule.rawText || '';

      const actionsSpan = document.createElement('div');
      actionsSpan.className = 'rule-row-actions';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'auvyq-switch-sm rule-toggle-btn';
      toggleBtn.setAttribute('role', 'switch');
      toggleBtn.setAttribute('aria-checked', rule.enabled ? 'true' : 'false');
      toggleBtn.setAttribute('aria-label', `Toggle rule ${rule.rawText || rule.id}`);
      const knob = document.createElement('span');
      knob.className = 'auvyq-knob-sm';
      toggleBtn.appendChild(knob);

      toggleBtn.addEventListener('click', async () => {
        const nextState = toggleBtn.getAttribute('aria-checked') !== 'true';
        toggleBtn.setAttribute('aria-checked', nextState ? 'true' : 'false');
        try {
          await rpc('UPDATE_CUSTOM_RULE', { id: rule.id, enabled: nextState });
          showToast(`Rule ${nextState ? 'enabled' : 'disabled'}.`);
        } catch {
          toggleBtn.setAttribute('aria-checked', !nextState ? 'true' : 'false');
          showToast('Failed to update rule.', true);
        }
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'rule-delete-btn';
      deleteBtn.setAttribute('aria-label', `Delete rule ${rule.rawText || rule.id}`);
      deleteBtn.title = 'Delete rule';
      deleteBtn.appendChild(createSvg(15, [
        ['polyline', { points: '3 6 5 6 21 6' }],
        ['path', { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }]
      ]));

      deleteBtn.addEventListener('click', async () => {
        try {
          await rpc('DELETE_CUSTOM_RULE', { id: rule.id });
          showToast('Custom rule removed.');
          await loadCustomRulesPanel();
        } catch {
          showToast('Failed to delete rule.', true);
        }
      });

      actionsSpan.append(toggleBtn, deleteBtn);
      li.append(catWrap, domainSpan, patternSpan, actionsSpan);
      fragment.appendChild(li);
    }
    list.replaceChildren(fragment);
  } catch {
    appendEmptyRow(list, 'Failed to load custom rules.');
  }
}

export function bindCustomRulesEvents() {
  $('add-custom-rule-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('custom-rule-error');
    if (errorEl) errorEl.textContent = '';

    const type = $('custom-rule-type')?.value || 'cosmetic';
    const domain = $('custom-rule-domain')?.value.trim() || '';
    const rawText = $('custom-rule-pattern')?.value.trim() || '';

    if (!rawText) {
      if (errorEl) errorEl.textContent = 'Rule selector or pattern cannot be empty.';
      return;
    }

    try {
      await rpc('ADD_CUSTOM_RULE', { type, domain: domain || undefined, rawText });
      showToast('Custom rule added successfully.');
      if ($('custom-rule-pattern')) $('custom-rule-pattern').value = '';
      await loadCustomRulesPanel();
    } catch (err) {
      if (errorEl) errorEl.textContent = err instanceof Error ? err.message : String(err);
    }
  });

  $('launch-picker-dashboard-btn')?.addEventListener('click', async () => {
    try {
      await rpc('START_ELEMENT_PICKER');
      showToast('Visual Element Picker launched on website tab.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Open a website tab first to launch Element Picker.', true);
    }
  });

  $('export-custom-rules-btn')?.addEventListener('click', async () => {
    try {
      const res = await rpc('EXPORT_CUSTOM_RULES', { format: 'text' });
      const payload = res?.payload || '';
      const blob = new Blob([payload], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `auvyq-rules-${new Date().toISOString().slice(0, 10)}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported ${res?.count || 0} custom rules.`);
    } catch {
      showToast('Failed to export custom rules.', true);
    }
  });

  $('import-custom-rules-btn')?.addEventListener('click', () => {
    $('import-rules-file')?.click();
  });

  $('import-rules-file')?.addEventListener('change', async (e) => {
    const file = e.target?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const text = String(reader.result || '');
        const outcome = await rpc('IMPORT_CUSTOM_RULES', { payload: text });
        showToast(`Imported ${outcome?.imported || 0} rules.`);
        await loadCustomRulesPanel();
      } catch {
        showToast('Failed to parse imported rules file.', true);
      }
    };
    reader.readAsText(file);
  });
}

export function renderWhitelistPanel(settings, onReload) {
  const list = $('whitelist-sites-list');
  if (!list) return;
  const entries = Object.entries(settings?.perSite || {}).filter(([, entry]) =>
    entry && (entry.paused === true || (Array.isArray(entry.allowlist) && entry.allowlist.length > 0) || entry.disableCookieAssistant === true)
  );

  if (entries.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'whitelist-row';
    const note = document.createElement('span');
    note.className = 'section-note';
    note.textContent = 'No paused websites, threat allowlists, or per-site cookie opt-outs active.';
    empty.appendChild(note);
    list.replaceChildren(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const [host, entry] of entries) {
    const row = document.createElement('li');
    row.className = 'whitelist-row';

    const meta = document.createElement('div');
    meta.className = 'whitelist-site-meta';
    const hostEl = document.createElement('span');
    hostEl.className = 'whitelist-host';
    hostEl.textContent = host;

    const badges = document.createElement('div');
    badges.className = 'whitelist-badges';
    if (entry.paused) {
      const b = document.createElement('span');
      b.className = 'auvyq-badge auvyq-badge-warning';
      b.textContent = 'Paused';
      badges.appendChild(b);
    }
    if (Array.isArray(entry.allowlist) && entry.allowlist.length > 0) {
      const b = document.createElement('span');
      b.className = 'auvyq-badge auvyq-badge-success';
      b.textContent = 'Allowlisted';
      badges.appendChild(b);
    }
    if (entry.disableCookieAssistant) {
      const b = document.createElement('span');
      b.className = 'auvyq-badge auvyq-badge-neutral';
      b.textContent = 'Consent Prompt Kept';
      badges.appendChild(b);
    }
    meta.append(hostEl, badges);

    const actions = document.createElement('div');
    actions.className = 'rule-row-actions';

    if (entry.paused) {
      const resumeBtn = document.createElement('button');
      resumeBtn.type = 'button';
      resumeBtn.className = 'auvyq-button auvyq-button-secondary';
      resumeBtn.textContent = 'Resume';
      resumeBtn.addEventListener('click', async () => {
        try {
          await rpc('SET_SITE_PAUSED', { host, paused: false });
          showToast(`Resumed protection on ${host}.`);
          await onReload();
        } catch {
          showToast(`Could not resume protection on ${host}.`, true);
        }
      });
      actions.appendChild(resumeBtn);
    }

    if ((Array.isArray(entry.allowlist) && entry.allowlist.length > 0) || entry.disableCookieAssistant) {
      const clearSiteBtn = document.createElement('button');
      clearSiteBtn.type = 'button';
      clearSiteBtn.className = 'auvyq-button auvyq-button-ghost';
      clearSiteBtn.textContent = 'Clear Exceptions';
      clearSiteBtn.addEventListener('click', async () => {
        try {
          const updated = await rpc('SET_SETTINGS', {
            perSite: {
              [host]: {
                paused: entry.paused === true,
                allowlist: [],
                disableCookieAssistant: false
              }
            }
          });
          showToast(`Cleared site exceptions for ${host}.`);
          await onReload(updated);
        } catch {
          showToast(`Failed to clear exceptions for ${host}.`, true);
        }
      });
      actions.appendChild(clearSiteBtn);
    }

    row.append(meta, actions);
    fragment.appendChild(row);
  }
  list.replaceChildren(fragment);
}
