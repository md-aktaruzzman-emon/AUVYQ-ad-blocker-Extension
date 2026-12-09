/*
 * Structured DNR failure classification, error redaction, and operational
 * recovery state tracking.
 */

export type DnrFailureCategory =
  | 'invalid_rule_format'
  | 'duplicate_rule_id'
  | 'quota_exceeded'
  | 'unsafe_quota_exceeded'
  | 'regex_unsupported'
  | 'regex_size_limit'
  | 'invalid_ruleset_id'
  | 'static_ruleset_capacity'
  | 'api_unavailable'
  | 'sw_interrupted'
  | 'transient_browser_error'
  | 'unknown';

export type DnrInstallStatus = 'success' | 'degraded' | 'failed' | 'unknown';
export type DnrRecoveryState = 'idle' | 'recovered' | 'recovery_failed' | 'degraded';

export interface DnrDegradedDetails {
  droppedPackRules: number;
  droppedOptionalRulesets: string[];
  reason: string | null;
}

export interface DnrOperationState {
  lastInstallationStatus: DnrInstallStatus;
  lastFailureCategory: DnrFailureCategory | null;
  lastFailureMessage: string | null;
  recoveryState: DnrRecoveryState;
  degradedDetails: DnrDegradedDetails;
  lastUpdatedAt: number | null;
}

export interface ClassifiedDnrError {
  category: DnrFailureCategory;
  transient: boolean;
  redactedMessage: string;
}

const DEFAULT_STATE: DnrOperationState = {
  lastInstallationStatus: 'unknown',
  lastFailureCategory: null,
  lastFailureMessage: null,
  recoveryState: 'idle',
  degradedDetails: {
    droppedPackRules: 0,
    droppedOptionalRulesets: [],
    reason: null
  },
  lastUpdatedAt: null
};

let operationState: DnrOperationState = {
  ...DEFAULT_STATE,
  degradedDetails: { ...DEFAULT_STATE.degradedDetails, droppedOptionalRulesets: [] }
};

/** Scrubs URLs, query parameters, and tokens from error strings before storing or exposing in diagnostics. */
export function redactDnrErrorMessage(raw: string): string {
  return raw
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[redacted-url]')
    .replace(/[?&][a-z0-9_=-]{4,}/gi, '[redacted-query]')
    .replace(/[A-Za-z]:\\[^\s"']+|\/(?:Users|home|var|tmp)\/[^\s"']+/g, '[redacted-path]')
    .slice(0, 240);
}

/** Classifies a Chrome DNR API rejection or validation error into a structured category. */
export function classifyDnrError(error: unknown): ClassifiedDnrError {
  const raw = error instanceof Error ? error.message : String(error ?? 'unknown');
  const lower = raw.toLowerCase();
  const redactedMessage = redactDnrErrorMessage(raw);

  if (lower.includes('unavailable') || lower.includes('not a function') || lower.includes('undefined')) {
    return { category: 'api_unavailable', transient: false, redactedMessage };
  }
  if (lower.includes('unique id') || lower.includes('duplicate') || lower.includes('already exists')) {
    return { category: 'duplicate_rule_id', transient: false, redactedMessage };
  }
  if (lower.includes('unsafe') && (lower.includes('exceed') || lower.includes('quota') || lower.includes('limit') || lower.includes('max'))) {
    return { category: 'unsafe_quota_exceeded', transient: false, redactedMessage };
  }
  if (lower.includes('ruleset') && (lower.includes('invalid') || lower.includes('not found') || lower.includes('unknown'))) {
    return { category: 'invalid_ruleset_id', transient: false, redactedMessage };
  }
  if (lower.includes('static') && (lower.includes('exceed') || lower.includes('capacity') || lower.includes('limit') || lower.includes('ruleset'))) {
    return { category: 'static_ruleset_capacity', transient: false, redactedMessage };
  }
  if (lower.includes('regex') && (lower.includes('2kb') || lower.includes('2 kb') || lower.includes('memory') || lower.includes('size') || lower.includes('too large'))) {
    return { category: 'regex_size_limit', transient: false, redactedMessage };
  }
  if (lower.includes('regex') || lower.includes('re2') || lower.includes('lookahead') || lower.includes('lookbehind') || lower.includes('backreference')) {
    return { category: 'regex_unsupported', transient: false, redactedMessage };
  }
  if (lower.includes('quota') || lower.includes('exceeded') || lower.includes('maximum number of')) {
    return { category: 'quota_exceeded', transient: false, redactedMessage };
  }
  if (lower.includes('invalid rule') || lower.includes('malformed') || lower.includes('condition') || lower.includes('action')) {
    return { category: 'invalid_rule_format', transient: false, redactedMessage };
  }
  if (lower.includes('service worker') || lower.includes('context invalidated') || lower.includes('terminated')) {
    return { category: 'sw_interrupted', transient: true, redactedMessage };
  }
  if (lower.includes('internal error') || lower.includes('busy') || lower.includes('transient') || lower.includes('io failure')) {
    return { category: 'transient_browser_error', transient: true, redactedMessage };
  }
  return { category: 'unknown', transient: false, redactedMessage };
}

export function recordDnrSuccess(options?: {
  recovered?: boolean;
  degraded?: boolean;
  droppedPackRules?: number;
  droppedOptionalRulesets?: string[];
  reason?: string | null;
}): void {
  const isDegraded = options?.degraded === true;
  operationState = {
    lastInstallationStatus: isDegraded ? 'degraded' : 'success',
    lastFailureCategory: isDegraded ? operationState.lastFailureCategory : null,
    lastFailureMessage: isDegraded ? operationState.lastFailureMessage : null,
    recoveryState: options?.recovered ? 'recovered' : (isDegraded ? 'degraded' : 'idle'),
    degradedDetails: {
      droppedPackRules: options?.droppedPackRules ?? 0,
      droppedOptionalRulesets: options?.droppedOptionalRulesets ?? [],
      reason: options?.reason ?? null
    },
    lastUpdatedAt: Date.now()
  };
}

export function recordDnrFailure(
  category: DnrFailureCategory,
  message: string,
  recoveryState: DnrRecoveryState = 'recovery_failed'
): void {
  operationState = {
    ...operationState,
    lastInstallationStatus: 'failed',
    lastFailureCategory: category,
    lastFailureMessage: redactDnrErrorMessage(message),
    recoveryState,
    lastUpdatedAt: Date.now()
  };
}

export function getDnrOperationState(): DnrOperationState {
  return {
    ...operationState,
    degradedDetails: {
      ...operationState.degradedDetails,
      droppedOptionalRulesets: [...operationState.degradedDetails.droppedOptionalRulesets]
    }
  };
}

export function resetDnrDiagnosticsForTesting(): void {
  operationState = {
    ...DEFAULT_STATE,
    degradedDetails: { ...DEFAULT_STATE.degradedDetails, droppedOptionalRulesets: [] }
  };
}
