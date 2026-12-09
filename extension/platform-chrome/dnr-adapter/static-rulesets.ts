/*
 * Static DNR ruleset capacity planner and atomic ruleset switcher.
 *
 * Respects Chrome's GUARANTEED_MINIMUM_STATIC_RULES (30,000),
 * MAX_NUMBER_OF_ENABLED_STATIC_RULESETS (50), and runtime
 * getAvailableStaticRuleCount() across all installed extensions.
 */
import filterMetadata from '../../data/filter-metadata.json';

export interface StaticRulesetSpec {
  id: string;
  tier: 'core' | 'core-ads' | 'core-trackers' | 'optional-ads' | 'optional-trackers' | 'optional-supplemental' | 'optional-telemetry' | 'optional-annoyances';
  ruleCount: number;
  required: boolean;
}

const staticCounts: Record<string, number> = (filterMetadata as { statistics?: { staticRulesets?: Record<string, number> } }).statistics?.staticRulesets ?? {};

function countFor(pathKey: string, fallback: number): number {
  const val = staticCounts[pathKey];
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : fallback;
}

/** Priority-ordered catalog of AUVYQ's 10 declared static rulesets. */
export const STATIC_RULESET_CATALOG: readonly StaticRulesetSpec[] = [
  { id: 'main', tier: 'core', ruleCount: countFor('rules/main.json', 48), required: true },
  { id: 'ads', tier: 'core-ads', ruleCount: countFor('rules/easylist.json', 3981), required: true },
  { id: 'ads-2', tier: 'optional-ads', ruleCount: countFor('rules/easylist-extra.json', 213), required: false },
  { id: 'trackers', tier: 'core-trackers', ruleCount: countFor('rules/easyprivacy.json', 6462), required: false },
  { id: 'trackers-2', tier: 'optional-trackers', ruleCount: countFor('rules/easyprivacy-extra.json', 3012), required: false },
  { id: 'trackers-3', tier: 'optional-trackers', ruleCount: countFor('rules/easyprivacy-extra2.json', 175), required: false },
  { id: 'ads-trackers', tier: 'optional-supplemental', ruleCount: countFor('rules/ads-trackers.json', 195), required: false },
  { id: 'telemetry', tier: 'optional-telemetry', ruleCount: countFor('rules/telemetry.json', 196), required: false },
  { id: 'telemetry-2', tier: 'optional-telemetry', ruleCount: countFor('rules/telemetry-2.json', 44), required: false },
  { id: 'annoyances', tier: 'optional-annoyances', ruleCount: countFor('rules/annoyances.json', 21), required: false }
];

const SPEC_BY_ID = new Map(STATIC_RULESET_CATALOG.map((spec) => [spec.id, spec]));

export interface StaticSwitchPlan {
  enableRulesetIds: string[];
  disableRulesetIds: string[];
  omittedRulesets: string[];
  degraded: boolean;
  estimatedEnabledRules: number;
}

/**
 * Plans a single atomic updateEnabledRulesets call within Chrome's
 * maxEnabledRulesets and runtime availableStaticRules capacity.
 *
 * Note: getAvailableStaticRuleCount() reports how many *additional* static rules
 * can be enabled beyond what is already enabled.
 */
export function planStaticRulesetSwitch(options: {
  desiredEnabledIds: string[];
  currentlyEnabledIds: string[];
  availableStaticRules: number | null;
  maxEnabledRulesets: number;
}): StaticSwitchPlan {
  const desiredSet = new Set(options.desiredEnabledIds);
  const currentSet = new Set(options.currentlyEnabledIds);

  // Order desired rulesets by priority in STATIC_RULESET_CATALOG
  const orderedDesired = STATIC_RULESET_CATALOG
    .map((s) => s.id)
    .filter((id) => desiredSet.has(id));

  // Include any unknown desired IDs at the end
  for (const id of options.desiredEnabledIds) {
    if (!SPEC_BY_ID.has(id)) orderedDesired.push(id);
  }

  const disableRulesetIds: string[] = [];
  for (const spec of STATIC_RULESET_CATALOG) {
    if (!desiredSet.has(spec.id)) {
      disableRulesetIds.push(spec.id);
    }
  }
  for (const id of options.currentlyEnabledIds) {
    if (!desiredSet.has(id) && !disableRulesetIds.includes(id)) {
      disableRulesetIds.push(id);
    }
  }

  // Reclaimed static rule capacity ONLY from rulesets that were actually enabled
  let reclaimedRules = 0;
  for (const id of options.currentlyEnabledIds) {
    if (!desiredSet.has(id)) {
      reclaimedRules += SPEC_BY_ID.get(id)?.ruleCount ?? 0;
    }
  }

  const additionalBudget = options.availableStaticRules !== null && Number.isFinite(options.availableStaticRules)
    ? Math.max(0, options.availableStaticRules) + reclaimedRules
    : Number.POSITIVE_INFINITY;

  const enableRulesetIds: string[] = [];
  const omittedRulesets: string[] = [];
  let keptCount = options.currentlyEnabledIds.filter((id) => desiredSet.has(id)).length;
  let additionalRulesUsed = 0;

  for (const id of orderedDesired) {
    if (currentSet.has(id)) {
      // Already enabled and desired: keep enabled, unless we already exceed maxEnabledRulesets
      continue;
    }

    const ruleCount = SPEC_BY_ID.get(id)?.ruleCount ?? 0;
    const withinRulesetLimit = keptCount + enableRulesetIds.length < options.maxEnabledRulesets;
    const withinRuleBudget = additionalRulesUsed + ruleCount <= additionalBudget;

    if (withinRulesetLimit && withinRuleBudget) {
      enableRulesetIds.push(id);
      additionalRulesUsed += ruleCount;
    } else {
      omittedRulesets.push(id);
    }
  }

  let estimatedEnabledRules = 0;
  for (const id of options.currentlyEnabledIds) {
    if (desiredSet.has(id)) estimatedEnabledRules += SPEC_BY_ID.get(id)?.ruleCount ?? 0;
  }
  for (const id of enableRulesetIds) {
    estimatedEnabledRules += SPEC_BY_ID.get(id)?.ruleCount ?? 0;
  }

  return {
    enableRulesetIds,
    disableRulesetIds,
    omittedRulesets,
    degraded: omittedRulesets.length > 0,
    estimatedEnabledRules
  };
}

/** Sums compiled static rule counts for a list of ruleset IDs. */
export function countStaticRulesForRulesets(rulesetIds: readonly string[]): number {
  let total = 0;
  for (const id of rulesetIds) {
    total += SPEC_BY_ID.get(id)?.ruleCount ?? 0;
  }
  return total;
}
