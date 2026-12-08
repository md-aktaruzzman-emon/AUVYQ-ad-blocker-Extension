/*
 * Shared helpers, RPC client, safe DOM SVG builder, and design-system helpers
 * used across dashboard panels. Never uses innerHTML or inline event attributes.
 */

let requestCounter = 0;

export function nextRequestId() {
  requestCounter += 1;
  return `db-${Date.now()}-${requestCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

export function rpc(type, payload) {
  return chrome.runtime.sendMessage({ v: 1, type, requestId: nextRequestId(), payload })
    .then((response) => {
      if (response === undefined || response.success !== true) {
        throw new Error((response && response.error) || 'rpc failed');
      }
      return response.data;
    });
}

export const $ = (id) => document.getElementById(id);

export function t(key, fallback) {
  try {
    const msg = chrome?.i18n?.getMessage?.(key);
    if (typeof msg === 'string' && msg.length > 0) return msg;
  } catch {
    // fallback
  }
  return fallback;
}

export function computeGradeClass(score, explicitGrade) {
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

export function createSvg(size, shapes, strokeWidth = 2) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(strokeWidth));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of shapes) {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    svg.appendChild(el);
  }
  return svg;
}

export function showToast(message, isError = false) {
  const container = $('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `auvyq-toast${isError ? ' auvyq-toast-error' : ''}`;
  toast.setAttribute('role', isError ? 'alert' : 'status');

  const icon = document.createElement('span');
  icon.className = 'auvyq-toast-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.appendChild(isError
    ? createSvg(15, [
      ['circle', { cx: '12', cy: '12', r: '10' }],
      ['line', { x1: '12', y1: '8', x2: '12', y2: '12' }],
      ['line', { x1: '12', y1: '16', x2: '12.01', y2: '16' }]
    ], 2.5)
    : createSvg(15, [['polyline', { points: '20 6 9 17 4 12' }]], 2.5));

  const text = document.createElement('span');
  text.textContent = message;

  toast.append(icon, text);
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('fade-out');
    setTimeout(() => toast.remove(), 250);
  }, 3000);
}

export function makeSwitch(checked, label, onToggle) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'auvyq-switch';
  button.setAttribute('role', 'switch');
  button.setAttribute('aria-checked', String(checked));
  button.setAttribute('aria-label', label);
  const knob = document.createElement('span');
  knob.className = 'auvyq-knob';
  button.appendChild(knob);
  button.addEventListener('click', () => {
    const next = button.getAttribute('aria-checked') !== 'true';
    button.setAttribute('aria-checked', String(next));
    onToggle(next);
  });
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      button.click();
    }
  });
  return button;
}
