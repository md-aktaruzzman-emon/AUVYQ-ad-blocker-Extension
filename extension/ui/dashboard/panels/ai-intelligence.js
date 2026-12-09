/*
 * Dashboard AI Intelligence, Privacy Advisor, Tracker Classifier, and False-Positive Assistant.
 * All DOM updates use safe element APIs (no innerHTML).
 */
import { $, rpc, showToast } from '../shared.js';

function createPill(text, extraClass = '') {
  const span = document.createElement('span');
  span.className = `auvyq-pill${extraClass ? ` ${extraClass}` : ''}`;
  span.textContent = text;
  return span;
}

function renderTelemetrySummary(data) {
  const statusEl = $('threat-ml-status');
  const health = data?.modelHealth;
  const aiEnabled = data?.aiSettings?.enabled !== false;
  if (statusEl) {
    statusEl.textContent = aiEnabled
      ? `Active · ${health?.version || 'v2.1.0-int8-lr'}`
      : 'Disabled (Tier-1 Fallback)';
  }

  const telemetryBar = $('ai-model-telemetry');
  if (!telemetryBar) return;
  const digestShort = health?.sha256 ? `${health.sha256.slice(0, 12)}…` : 'n/a';
  const integrityText = health?.integrityStatus === 'verified'
    ? `SHA-256 Verified (${digestShort})`
    : `Schema Validated (${health?.integrityStatus || 'local'})`;
  const llmLabel = data?.builtInAiStatus?.available === 'readily'
    ? 'Gemini Nano Ready'
    : data?.builtInAiStatus?.available === 'after-download'
      ? 'Gemini Nano Downloadable'
      : 'Deterministic Fallback';

  const telemetry = data?.memoryTelemetry;
  const artifactBytes = typeof telemetry?.artifactBytes === 'number' ? telemetry.artifactBytes : health?.artifactBytes;
  const artifactLabel = typeof artifactBytes === 'number' && artifactBytes > 0
    ? `${(artifactBytes / 1024).toFixed(1)} KB artifact`
    : 'Artifact unavailable';
  const memLabel = telemetry?.available && typeof telemetry.jsHeapUsedBytes === 'number'
    ? `${(telemetry.jsHeapUsedBytes / (1024 * 1024)).toFixed(1)} MB JS heap`
    : `${artifactLabel} (heap telemetry unavailable)`;

  telemetryBar.replaceChildren(
    createPill(aiEnabled ? `Model: ${health?.version || 'v2.0.0'}` : 'ML Inference Off', aiEnabled ? 'auvyq-pill-cyan' : 'auvyq-pill-paused'),
    createPill(integrityText, health?.integrityStatus === 'corrupted' ? 'auvyq-pill-threat' : 'auvyq-pill-protected'),
    createPill(`Features: ${health?.featureCount || 20} (Int8)`),
    createPill(artifactLabel),
    createPill(`Local Assistant: ${llmLabel}`)
  );

  const integrityNote = $('ai-settings-integrity');
  if (integrityNote) {
    integrityNote.textContent = `Active Artifact: ${health?.version || '2.1.0-int8-lr'} • ${health?.architecture || 'Int8 Calibrated LR'} • Integrity: ${integrityText} • Footprint: ${memLabel} • Zero external API requests.`;
  }
}

function renderRecommendations(recs, onSettingsApplied) {
  const list = $('ai-recommendations-list');
  if (!list) return;
  if (!Array.isArray(recs) || recs.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'ai-advisor-empty';
    empty.textContent = 'No pending privacy recommendations.';
    list.replaceChildren(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const rec of recs) {
    const row = document.createElement('li');
    row.className = 'whitelist-row ai-rec-row';

    const meta = document.createElement('div');
    meta.className = 'whitelist-site-meta';
    const title = document.createElement('strong');
    title.className = 'ai-rec-title';
    title.textContent = rec.title;
    const desc = document.createElement('p');
    desc.className = 'setting-subtext';
    desc.textContent = rec.explanation;
    const badges = document.createElement('div');
    badges.className = 'whitelist-badges';
    badges.appendChild(createPill(String(rec.priority).toUpperCase(), rec.priority === 'high' ? 'auvyq-pill-threat' : 'auvyq-pill-cyan'));
    badges.appendChild(createPill(rec.evidenceSource.replace(/_/g, ' ')));
    meta.append(title, desc, badges);
    row.appendChild(meta);

    if (rec.settingsPatch && rec.actionLabel) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auvyq-button auvyq-button-secondary';
      btn.textContent = rec.actionLabel;
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await rpc('SET_SETTINGS', rec.settingsPatch);
          showToast(`${rec.actionLabel} applied.`);
          if (typeof onSettingsApplied === 'function') await onSettingsApplied();
          await loadAiIntelligenceOverview(onSettingsApplied);
        } catch {
          showToast('Could not apply recommendation.', true);
          btn.disabled = false;
        }
      });
      row.appendChild(btn);
    }
    fragment.appendChild(row);
  }
  list.replaceChildren(fragment);
}

function renderTrackerInsights(insights) {
  const list = $('ai-tracker-insights-list');
  if (!list) return;
  if (!Array.isArray(insights) || insights.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'ai-advisor-empty';
    empty.textContent = 'No third-party trackers observed in this session yet. Browse a few websites to view AI tracker classifications and reasons.';
    list.replaceChildren(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const item of insights) {
    const row = document.createElement('li');
    row.className = 'whitelist-row ai-rec-row';
    const meta = document.createElement('div');
    meta.className = 'whitelist-site-meta';
    const host = document.createElement('span');
    host.className = 'whitelist-host';
    host.textContent = item.domain;
    const desc = document.createElement('p');
    desc.className = 'setting-subtext';
    desc.textContent = item.explanation;
    const badges = document.createElement('div');
    badges.className = 'whitelist-badges';
    badges.appendChild(createPill(String(item.category).replace(/_/g, ' '), 'auvyq-pill-cyan'));
    badges.appendChild(createPill(item.evidenceType === 'confirmed_rule' ? 'Confirmed Rule' : item.evidenceType === 'heuristic_cname' ? 'CNAME Heuristic' : 'Statistical Estimate'));
    meta.append(host, desc, badges);
    row.appendChild(meta);
    fragment.appendChild(row);
  }
  list.replaceChildren(fragment);
}

function renderFalsePositiveDiagnostics(diagnostics) {
  const list = $('ai-fp-diagnostics-list');
  if (!list) return;
  if (!Array.isArray(diagnostics) || diagnostics.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'ai-advisor-empty';
    empty.textContent = 'No potential false-positive rule conflicts or paused-site workarounds detected.';
    list.replaceChildren(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const d of diagnostics) {
    const row = document.createElement('li');
    row.className = 'whitelist-row ai-rec-row';
    const meta = document.createElement('div');
    meta.className = 'whitelist-site-meta';
    const title = document.createElement('strong');
    title.className = 'ai-rec-title';
    title.textContent = `${d.target} — ${d.symptom}`;
    const desc = document.createElement('p');
    desc.className = 'setting-subtext';
    desc.textContent = `${d.explanation} Suggestion: ${d.suggestion}`;
    const badges = document.createElement('div');
    badges.className = 'whitelist-badges';
    badges.appendChild(createPill(d.severity === 'warning' ? 'Review Rule' : 'Compatibility Note', d.severity === 'warning' ? 'auvyq-pill-paused' : 'auvyq-pill-cyan'));
    meta.append(title, desc, badges);
    row.appendChild(meta);
    fragment.appendChild(row);
  }
  list.replaceChildren(fragment);
}

export async function loadAiIntelligenceOverview(onSettingsApplied) {
  try {
    const data = await rpc('GET_AI_INTELLIGENCE_OVERVIEW');
    renderTelemetrySummary(data);
    renderRecommendations(data?.recommendations, onSettingsApplied);
    renderTrackerInsights(data?.trackerInsights);
    renderFalsePositiveDiagnostics(data?.falsePositiveDiagnostics);
    return data;
  } catch {
    return null;
  }
}
