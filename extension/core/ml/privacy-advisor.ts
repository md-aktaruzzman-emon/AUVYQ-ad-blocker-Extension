/*
 * AUVYQ AI Privacy Advisor & Smart Filtering Recommender.
 * Analyzes real extension configuration, filter list freshness, and observed tracking
 * activity to generate explainable recommendations. Never mutates settings automatically.
 */
import type { Settings, Snapshot, UpdateState } from '../../types/schemas.js';
import type { TrackerCategory } from './tracker-analyzer.js';

export type RecommendationEvidence = 'confirmed_config' | 'observed_telemetry' | 'ml_heuristic';

export interface SmartRecommendation {
  id: string;
  kind: 'privacy' | 'filtering' | 'maintenance';
  priority: 'high' | 'medium' | 'low';
  title: string;
  explanation: string;
  evidenceSource: RecommendationEvidence;
  actionLabel?: string;
  settingsPatch?: Record<string, unknown>;
}

export interface PrivacyAdvisorInput {
  settings: Settings;
  snapshot: Snapshot;
  updateState?: UpdateState;
  observedCategories?: Partial<Record<TrackerCategory, number>>;
  cloakedCount?: number;
  customRuleCount?: number;
}

const STALE_UPDATE_MS = 7 * 24 * 60 * 60 * 1000;

/** Evaluates real privacy posture and returns user-confirmable smart recommendations. */
export function generateSmartRecommendations(input: PrivacyAdvisorInput): SmartRecommendation[] {
  const { settings, snapshot, updateState, observedCategories = {}, cloakedCount = 0 } = input;
  const recs: SmartRecommendation[] = [];

  if (!settings.masterEnabled) {
    recs.push({
      id: 'enable-master-shield',
      kind: 'privacy',
      priority: 'high',
      title: 'Master Protection Shield is Disabled',
      explanation: 'All network blocking, phishing heuristics, and cookie protections are currently bypassed globally.',
      evidenceSource: 'confirmed_config',
      actionLabel: 'Enable Shield',
      settingsPatch: { masterEnabled: true }
    });
    return recs;
  }

  if (!settings.modules.trackers || !settings.modules.cookies) {
    recs.push({
      id: 'enable-tracker-cookie-defense',
      kind: 'privacy',
      priority: 'high',
      title: 'Strengthen Tracker & Cookie Isolation',
      explanation: 'Tracker blocking or Cookie Guard is disabled in your current profile, leaving cross-site identifiers active.',
      evidenceSource: 'confirmed_config',
      actionLabel: 'Enable Tracker & Cookie Guards',
      settingsPatch: { modules: { trackers: true, cookies: true } }
    });
  }

  if (!settings.modules.heuristics) {
    recs.push({
      id: 'enable-phishing-heuristics',
      kind: 'privacy',
      priority: 'high',
      title: 'Re-enable Local Phishing & Lookalike Shield',
      explanation: 'Real-time URL risk inspection and foreign login form checks are currently turned off.',
      evidenceSource: 'confirmed_config',
      actionLabel: 'Enable Heuristics',
      settingsPatch: { modules: { heuristics: true } }
    });
  }

  const replayOrFp = (observedCategories.session_replay ?? 0) + (observedCategories.fingerprinting ?? 0);
  if ((replayOrFp > 0 || (snapshot.trackersBlocked ?? 0) >= 25) && !settings.modules.fingerprintShields) {
    recs.push({
      id: 'enable-fp-shields',
      kind: 'privacy',
      priority: 'medium',
      title: 'Enable Browser Fingerprint Shields',
      explanation: replayOrFp > 0
        ? `Detected ${replayOrFp} session-replay or fingerprinting endpoint hit(s). Enabling Canvas and Timing defenses reduces browser uniqueness.`
        : `High tracker exposure observed today (${snapshot.trackersBlocked} trackers blocked). Fingerprint normalization provides extra hardening.`,
      evidenceSource: 'observed_telemetry',
      actionLabel: 'Enable Fingerprint Shields',
      settingsPatch: { modules: { fingerprintShields: true }, fpShields: { canvas: true, webgl: true, navigator: true, timing: true } }
    });
  }

  if (!settings.modules.annoyances && (cloakedCount > 0 || (snapshot.adsBlocked ?? 0) >= 15)) {
    recs.push({
      id: 'enable-annoyance-filtering',
      kind: 'filtering',
      priority: 'medium',
      title: 'Enable Annoyances & Auto-Decline Cookie Prompts',
      explanation: 'Activating Annoyances filtering hides intrusive overlays and lets AUVYQ automatically reject optional cookie banners.',
      evidenceSource: cloakedCount > 0 ? 'ml_heuristic' : 'observed_telemetry',
      actionLabel: 'Enable Annoyances Filter',
      settingsPatch: { modules: { annoyances: true }, autoDeclineCookies: true }
    });
  }

  if (updateState && updateState.lastCheck > 0 && Date.now() - updateState.lastCheck > STALE_UPDATE_MS) {
    recs.push({
      id: 'refresh-filter-updates',
      kind: 'maintenance',
      priority: 'low',
      title: 'Filter Update Check Overdue',
      explanation: 'Local signature checks have not run in over 7 days. Check Updates in Settings if you have a custom update endpoint.',
      evidenceSource: 'confirmed_config'
    });
  }

  if (recs.length === 0) {
    recs.push({
      id: 'posture-optimal',
      kind: 'privacy',
      priority: 'low',
      title: 'Strong Local Privacy Posture Active',
      explanation: 'Core ad blocking, tracker isolation, phishing heuristics, and cookie protection are actively defending this browser.',
      evidenceSource: 'confirmed_config'
    });
  }

  return recs;
}
