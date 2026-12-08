/*
 * AUVYQ Intelligent False-Positive Assistance Engine.
 * Diagnoses overly broad custom rules, critical auth/CDN pattern collisions,
 * and paused-site breakage signals without ever auto-disabling protection.
 */
import type { Settings } from '../../types/schemas.js';
import type { CustomRule } from '../rule-manager/custom-rules.js';

export interface FalsePositiveDiagnostic {
  id: string;
  severity: 'warning' | 'info';
  target: string;
  symptom: string;
  explanation: string;
  suggestion: string;
  evidenceType: 'deterministic_rule_audit' | 'ml_breakage_heuristic';
}

const CRITICAL_INFRA_RE = /(oauth|sso|accounts\.|auth0|okta|recaptcha|hcaptcha|turnstile|stripe|paypal|checkout|payment|fonts\.|gstatic|jquery|cloudflare)/i;
const GENERIC_SELECTOR_RE = /^(div|span|section|main|header|footer|body|html|\*|a|p|ul|li|button|form|\.container|\.wrapper|\.modal|\.overlay)$/i;

/** Analyzes enabled custom rules and per-site pauses for probable false positives. */
export function analyzePotentialFalsePositives(input: {
  settings: Settings;
  customRules: CustomRule[];
  observedHosts?: string[];
}): FalsePositiveDiagnostic[] {
  const { settings, customRules, observedHosts = [] } = input;
  const diagnostics: FalsePositiveDiagnostic[] = [];

  for (const rule of customRules) {
    if (!rule.enabled) continue;
    const raw = rule.rawText.trim();

    if (rule.type === 'cosmetic' && GENERIC_SELECTOR_RE.test(raw)) {
      diagnostics.push({
        id: `fp-broad-selector-${rule.id}`,
        severity: 'warning',
        target: rule.domain ? `${rule.domain} (${raw})` : `Global (${raw})`,
        symptom: 'Overly broad cosmetic selector may hide legitimate content',
        explanation: `The custom selector "${raw}" matches generic layout containers rather than a specific ad slot.`,
        suggestion: 'Scope the rule to a specific website or refine it with a unique class/ID via the Visual Element Picker.',
        evidenceType: 'deterministic_rule_audit'
      });
    }

    if (CRITICAL_INFRA_RE.test(raw)) {
      diagnostics.push({
        id: `fp-critical-infra-${rule.id}`,
        severity: 'warning',
        target: rule.domain ? `${rule.domain} (${raw})` : raw,
        symptom: 'Custom rule references authentication, captcha, or payment infrastructure',
        explanation: `Pattern "${raw}" overlaps with common login, anti-bot verification, or checkout dependencies.`,
        suggestion: 'If sign-in or payment forms fail to load, temporarily toggle this rule off and verify.',
        evidenceType: 'deterministic_rule_audit'
      });
    } else if (rule.type === 'network' && raw.replace(/[|*^@]/g, '').length < 5) {
      diagnostics.push({
        id: `fp-short-network-${rule.id}`,
        severity: 'warning',
        target: raw,
        symptom: 'Short substring network rule risks collateral request blocking',
        explanation: `Network rule "${raw}" has fewer than 5 distinguishing domain characters and may match unrelated assets.`,
        suggestion: 'Anchor the rule to a full hostname using ||example.com^ syntax.',
        evidenceType: 'deterministic_rule_audit'
      });
    }
  }

  for (const [host, entry] of Object.entries(settings.perSite || {})) {
    if (entry?.paused) {
      diagnostics.push({
        id: `fp-paused-site-${host}`,
        severity: 'info',
        target: host,
        symptom: 'Site protection paused (possible compatibility workaround)',
        explanation: `${host} is currently paused${typeof entry.pausedUntil === 'number' ? ' temporarily' : ''}. If specific scripts/styles broke functionality, consider disabling only Fingerprint Shields or Annoyances instead of pausing all defenses.`,
        suggestion: 'Test with Fingerprint Shields off or review observed blocked trackers before leaving the site permanently paused.',
        evidenceType: 'ml_breakage_heuristic'
      });
    }
  }

  for (const host of observedHosts) {
    if (CRITICAL_INFRA_RE.test(host)) {
      diagnostics.push({
        id: `fp-observed-auth-${host}`,
        severity: 'info',
        target: host,
        symptom: 'Auth/CDN host appeared in blocked-tracker telemetry',
        explanation: `${host} matches authentication or CDN naming patterns. If login widgets appear broken, verify whether a custom or strict rule intercepted it.`,
        suggestion: 'Keep default balanced lists unless login fails cleanly.',
        evidenceType: 'ml_breakage_heuristic'
      });
    }
  }

  return diagnostics.slice(0, 12);
}
