/*
 * Dashboard panels for Cookie Guard, Threat Log, and Intelligent URL Inspector.
 * Uses pure createElement/textContent construction with zero HTML injection.
 */
import { $, rpc, createSvg } from '../shared.js';

let cookiePage = 0;
const COOKIE_PAGE_SIZE = 10;
let cookieCache = [];
let threatPage = 0;

export async function loadCookies() {
  try {
    const data = await rpc('GET_COOKIE_REPORT');
    cookieCache = Array.isArray(data.entries) ? data.entries : [];
    renderCookies();
  } catch {
    cookieCache = [];
    renderCookies();
  }
}

export function renderCookies() {
  const list = $('cookie-list');
  if (!list) return;
  const start = cookiePage * COOKIE_PAGE_SIZE;
  const slice = cookieCache.slice(start, start + COOKIE_PAGE_SIZE);

  if (slice.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'cookie-empty-state';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'threat-empty-icon';
    iconWrap.appendChild(createSvg(32, [
      ['circle', { cx: '12', cy: '12', r: '10' }],
      ['path', { d: 'm9 12 2 2 4-4' }]
    ]));

    const textWrap = document.createElement('div');
    textWrap.className = 'threat-empty-text';
    const title = document.createElement('div');
    title.className = 'threat-empty-title';
    title.textContent = 'No Tracking Cookies Observed';
    const desc = document.createElement('div');
    desc.className = 'threat-empty-desc';
    desc.textContent = 'AUVYQ continuously monitors cross-site cookies. Your essential logins and session data remain safeguarded.';
    textWrap.append(title, desc);
    empty.append(iconWrap, textWrap);
    list.replaceChildren(empty);
  } else {
    const fragment = document.createDocumentFragment();
    for (const entry of slice) {
      const row = document.createElement('li');
      row.className = 'cookie-row';

      const name = document.createElement('span');
      name.className = 'cookie-name';
      name.textContent = entry.name;
      name.title = entry.name;

      const domain = document.createElement('span');
      domain.className = 'cookie-domain';
      domain.textContent = entry.domain;
      domain.title = entry.domain;

      const cat = document.createElement('span');
      cat.className = `cookie-cat ${entry.category}`;
      const catDot = document.createElement('span');
      catDot.className = 'cat-dot';
      cat.append(catDot, document.createTextNode(entry.category));

      const actionWrap = document.createElement('div');
      actionWrap.className = 'cookie-action-wrap';

      if (entry.category === 'tracker' || entry.category === 'analytics' || entry.category === 'advertising') {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'auvyq-button cookie-remove-btn';
        remove.textContent = 'Remove';
        remove.setAttribute('aria-label', `Remove ${entry.name} cookie from ${entry.domain}`);
        remove.addEventListener('click', () => {
          remove.disabled = true;
          rpc('REMOVE_COOKIES', { entries: [{ name: entry.name, domain: entry.domain }] })
            .then(loadCookies)
            .catch(() => { remove.disabled = false; });
        });
        actionWrap.appendChild(remove);
      } else {
        const note = document.createElement('span');
        note.className = 'cookie-kept-pill';
        const keptDot = document.createElement('span');
        keptDot.className = 'kept-dot';
        note.append(keptDot, document.createTextNode('kept'));
        actionWrap.appendChild(note);
      }

      row.append(name, domain, cat, actionWrap);
      fragment.appendChild(row);
    }
    list.replaceChildren(fragment);
  }

  $('cookie-page').textContent = String(cookiePage + 1);
  $('cookie-prev').disabled = cookiePage === 0;
  $('cookie-next').disabled = start + COOKIE_PAGE_SIZE >= cookieCache.length;
}

export function bindCookieControls() {
  $('cookie-prev')?.addEventListener('click', () => {
    if (cookiePage > 0) {
      cookiePage -= 1;
      renderCookies();
    }
  });

  $('cookie-next')?.addEventListener('click', () => {
    if ((cookiePage + 1) * COOKIE_PAGE_SIZE < cookieCache.length) {
      cookiePage += 1;
      renderCookies();
    }
  });

  const sweepAllBtn = $('sweep-all-cookies');
  sweepAllBtn?.addEventListener('click', async () => {
    const trackers = cookieCache.filter((c) => c.category === 'tracker' || c.category === 'analytics');
    if (trackers.length === 0) return;
    sweepAllBtn.disabled = true;
    try {
      await rpc('REMOVE_COOKIES', { entries: trackers.map((c) => ({ name: c.name, domain: c.domain })) });
      await loadCookies();
    } finally {
      sweepAllBtn.disabled = false;
    }
  });
}

export async function loadThreats() {
  try {
    const data = await rpc('GET_THREAT_LOG', { page: threatPage });
    const list = $('threat-list');
    if (!list) return;
    const entries = Array.isArray(data.entries) ? data.entries : [];

    if (entries.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'threat-empty-row';

      const iconWrap = document.createElement('div');
      iconWrap.className = 'threat-empty-icon';
      iconWrap.appendChild(createSvg(32, [
        ['path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' }],
        ['polyline', { points: '9 12 11 14 15 10' }]
      ]));

      const textWrap = document.createElement('div');
      textWrap.className = 'threat-empty-text';
      const title = document.createElement('div');
      title.className = 'threat-empty-title';
      title.textContent = 'All Clear — No Threats Detected';
      const desc = document.createElement('div');
      desc.className = 'threat-empty-desc';
      desc.textContent = 'AUVYQ continuously scans visited origins and forms in real-time. No deceptive lookalikes, foreign credential harvesting, or dangerous redirects have been detected.';
      textWrap.append(title, desc);
      empty.append(iconWrap, textWrap);
      list.replaceChildren(empty);
    } else {
      const fragment = document.createDocumentFragment();
      for (const entry of entries) {
        const row = document.createElement('li');
        row.className = 'threat-row';
        const top = document.createElement('div');
        top.className = 'threat-top';
        const severity = document.createElement('span');
        severity.className = `threat-severity ${entry.severity}`;
        severity.textContent = entry.severity.toUpperCase();
        const time = document.createElement('span');
        time.className = 'threat-time';
        time.textContent = new Date(entry.time).toLocaleString();
        top.append(severity, time);
        const reason = document.createElement('span');
        reason.className = 'threat-reason';
        reason.textContent = entry.reason;
        const host = document.createElement('span');
        host.className = 'threat-host';
        host.textContent = entry.host;
        row.append(top, reason, host);
        fragment.appendChild(row);
      }
      list.replaceChildren(fragment);
    }

    $('threat-page').textContent = String(threatPage + 1);
    $('threat-prev').disabled = threatPage === 0;
    $('threat-next').disabled = (threatPage + 1) * 20 >= (data.total || 0);
  } catch {
    // keep last rendered state
  }
}

export function bindThreatControls() {
  $('threat-prev')?.addEventListener('click', () => {
    if (threatPage > 0) {
      threatPage -= 1;
      void loadThreats();
    }
  });
  $('threat-next')?.addEventListener('click', () => {
    threatPage += 1;
    void loadThreats();
  });
}

export function initAiInspector() {
  const btn = $('ai-inspect-btn');
  const input = $('ai-inspect-input');
  const resultEl = $('ai-inspect-result');
  if (!btn || !input || !resultEl) return;

  const setMessage = (text, isError) => {
    resultEl.classList.add('is-visible');
    const p = document.createElement('p');
    p.className = isError ? 'ai-msg-error' : 'ai-msg-muted';
    p.textContent = text;
    resultEl.replaceChildren(p);
  };

  btn.addEventListener('click', async () => {
    const rawUrl = input.value.trim();
    if (!rawUrl) {
      setMessage('Please enter a URL to inspect.', true);
      return;
    }
    setMessage('Analyzing with on-device machine learning...', false);
    btn.disabled = true;

    try {
      const res = await rpc('ANALYZE_URL_INTELLIGENCE', { url: rawUrl });
      const scoreClass = res.risk.score >= 70 ? 'ai-score-high' : res.risk.score >= 40 ? 'ai-score-med' : 'ai-score-low';

      const box = document.createElement('div');
      box.className = 'ai-result-box';

      const head = document.createElement('div');
      head.className = 'ai-result-head';
      const title = document.createElement('strong');
      title.className = 'ai-result-title';
      title.textContent = `${res.riskTier || 'Risk Assessment'}: `;
      const scoreSpan = document.createElement('span');
      scoreSpan.className = scoreClass;
      scoreSpan.textContent = `${res.risk.score}/100 (${String(res.risk.severity).toUpperCase()})`;
      title.appendChild(scoreSpan);

      const metaPills = document.createElement('div');
      metaPills.className = 'ai-factors-pills';
      const evidenceLabel = res.explanation?.evidenceClassification || (res.aiEnabled === false ? 'Deterministic Heuristic' : 'Local ML Estimate');
      const evidencePill = document.createElement('span');
      evidencePill.className = 'auvyq-pill';
      evidencePill.textContent = evidenceLabel;
      const entropyPill = document.createElement('span');
      entropyPill.className = 'auvyq-pill auvyq-pill-cyan';
      entropyPill.textContent = `Entropy: ${res.mlScore.features.domainEntropy}`;
      metaPills.append(evidencePill, entropyPill);
      if (res.redactedParamCount > 0) {
        const privacyPill = document.createElement('span');
        privacyPill.className = 'auvyq-pill auvyq-pill-protected';
        privacyPill.textContent = `${res.redactedParamCount} param(s) scrubbed`;
        metaPills.appendChild(privacyPill);
      }
      head.append(title, metaPills);

      const desc = document.createElement('p');
      desc.className = 'ai-result-desc';
      desc.textContent = res.explanation.explanation || '';

      const factorsWrap = document.createElement('div');
      const factorsLabel = document.createElement('div');
      factorsLabel.className = 'ai-factors-title';
      factorsLabel.textContent = 'TOP CONTRIBUTING RISK FEATURES:';

      const pillsWrap = document.createElement('div');
      pillsWrap.className = 'ai-factors-pills';
      const contributors = res.mlScore.topContributors || [];
      if (contributors.length === 0) {
        const none = document.createElement('span');
        none.className = 'ai-msg-muted';
        none.textContent = 'No significant risk factors found.';
        pillsWrap.appendChild(none);
      } else {
        for (const c of contributors) {
          const pill = document.createElement('span');
          pill.className = 'auvyq-pill';
          pill.textContent = `${c.name} (${c.contribution > 0 ? '+' : ''}${c.contribution})`;
          pillsWrap.appendChild(pill);
        }
      }
      factorsWrap.append(factorsLabel, pillsWrap);
      box.append(head, desc, factorsWrap);
      resultEl.replaceChildren(box);
    } catch (err) {
      setMessage(`Analysis error: ${err instanceof Error ? err.message : 'Unknown error'}`, true);
    } finally {
      btn.disabled = false;
    }
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') btn.click();
  });
}
