/*
 * Offline dataset hygiene tools: canonicalisation, dedup, domain grouping, splitting,
 * leakage and near-duplicate auditing. URLs are handled strictly as strings (never fetched).
 */
import { normalizeHostname, registrableDomain } from '../../domain/normalize.js';
import { damerauLevenshtein } from '../../heuristic/tier1.js';
import { seededRng, type Label } from './metrics.js';

export type SplitName = 'train' | 'val' | 'test' | 'external' | 'quarantined';

export interface DatasetRecord {
  url: string;
  label: Label;
  source: string;
  category: string;
  /** True for hand-authored adversarial fixtures (never counted as real-world data). */
  synthetic?: boolean;
  tags?: string[];
  /** Records sharing a cluster are always split together (e.g. all mutations of one brand). */
  clusterKey?: string;
  domFeatures?: unknown;
  domainGroup?: string;
  split?: SplitName;
}

export interface CanonicalUrl {
  href: string;
  host: string;
  domainGroup: string;
  isIdn: boolean;
}

export function canonicalizeUrl(raw: string): CanonicalUrl | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.includes('://') ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = normalizeHostname(parsed.hostname);
  if (host.length === 0) return null;
  parsed.hash = '';
  return {
    href: parsed.href.toLowerCase(),
    host,
    domainGroup: registrableDomain(host) || host,
    isIdn: host.split('.').some((l) => l.startsWith('xn--'))
  };
}

export function validateRecord(rec: DatasetRecord): string[] {
  const errors: string[] = [];
  if (rec.label !== 0 && rec.label !== 1) errors.push('label must be 0 or 1');
  if (!rec.source) errors.push('missing source');
  if (!rec.category) errors.push('missing category');
  if (!canonicalizeUrl(rec.url)) errors.push('url not canonicalisable');
  return errors;
}

export interface DedupResult {
  kept: DatasetRecord[];
  dropped: Array<{ url: string; reason: string }>;
}

/** Drops invalid records, exact duplicates, and records whose domain group carries conflicting labels. */
export function dedupeRecords(records: DatasetRecord[]): DedupResult {
  const kept: DatasetRecord[] = [];
  const dropped: Array<{ url: string; reason: string }> = [];
  const seen = new Set<string>();
  const labelByGroup = new Map<string, Set<Label>>();
  const prepared: DatasetRecord[] = [];
  for (const rec of records) {
    const errs = validateRecord(rec);
    const canon = canonicalizeUrl(rec.url);
    if (errs.length > 0 || !canon) {
      dropped.push({ url: rec.url, reason: `invalid: ${errs.join('; ')}` });
      continue;
    }
    if (seen.has(canon.href)) {
      dropped.push({ url: rec.url, reason: 'exact-duplicate' });
      continue;
    }
    seen.add(canon.href);
    const set = labelByGroup.get(canon.domainGroup) ?? new Set<Label>();
    set.add(rec.label);
    labelByGroup.set(canon.domainGroup, set);
    prepared.push({ ...rec, domainGroup: canon.domainGroup });
  }
  for (const rec of prepared) {
    // Real-world records with a domain that is labelled both benign and malicious are label noise.
    if ((labelByGroup.get(rec.domainGroup as string)?.size ?? 0) > 1 && !rec.synthetic) {
      dropped.push({ url: rec.url, reason: 'conflicting-label-for-domain' });
      continue;
    }
    kept.push(rec);
  }
  return { kept, dropped };
}

/** Limits how many records any one registrable domain may contribute (prevents hosting-platform dominance). */
export function capPerGroup(records: DatasetRecord[], max: number): DatasetRecord[] {
  const counts = new Map<string, number>();
  const out: DatasetRecord[] = [];
  for (const rec of records) {
    const g = rec.domainGroup ?? canonicalizeUrl(rec.url)?.domainGroup ?? rec.url;
    const c = counts.get(g) ?? 0;
    if (c >= max) continue;
    counts.set(g, c + 1);
    out.push(rec);
  }
  return out;
}

export interface SplitFractions {
  train: number;
  val: number;
}

/** Splits whole domain groups (never individual URLs), stratified by label and category. */
export function splitByDomainGroup(records: DatasetRecord[], fractions: SplitFractions, seed: number): DatasetRecord[] {
  const groups = new Map<string, DatasetRecord[]>();
  for (const rec of records) {
    const dg = rec.domainGroup ?? canonicalizeUrl(rec.url)?.domainGroup ?? rec.url;
    const g = rec.clusterKey ?? dg;
    groups.set(g, [...(groups.get(g) ?? []), { ...rec, domainGroup: dg }]);
  }
  const buckets = new Map<string, Array<{ group: string; items: DatasetRecord[] }>>();
  for (const [group, items] of groups) {
    const key = `${items.some((i) => i.label === 1) ? 1 : 0}:${items[0].category}`;
    buckets.set(key, [...(buckets.get(key) ?? []), { group, items }]);
  }
  const out: DatasetRecord[] = [];
  let k = 0;
  for (const key of [...buckets.keys()].sort()) {
    k += 1;
    const rand = seededRng(seed + k * 7919);
    const arr = [...(buckets.get(key) ?? [])].sort((a, b) => a.group.localeCompare(b.group));
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    const n = arr.length;
    const trainEnd = Math.max(1, Math.floor(n * fractions.train));
    const valEnd = Math.min(n, trainEnd + Math.max(0, Math.floor(n * fractions.val)));
    arr.forEach((g, idx) => {
      const split: SplitName = idx < trainEnd ? 'train' : idx < valEnd ? 'val' : 'test';
      for (const item of g.items) out.push({ ...item, split });
    });
  }
  return out;
}

function coreLabel(domainGroup: string): string {
  return domainGroup.replace(/\.[^.]+$/, '').toLowerCase();
}

export function areNearDuplicateGroups(a: string, b: string): boolean {
  if (a === b) return false;
  const la = coreLabel(a);
  const lb = coreLabel(b);
  if (la === lb) return true; // same brand label on another TLD
  if (Math.min(la.length, lb.length) < 6) return false;
  return damerauLevenshtein(la, lb, 1) <= 1;
}

export interface NearDuplicatePair {
  evalGroup: string;
  trainGroup: string;
}

export function findNearDuplicatePairs(evalGroups: string[], trainGroups: string[]): NearDuplicatePair[] {
  const byLen = new Map<number, string[]>();
  for (const t of trainGroups) {
    const len = coreLabel(t).length;
    byLen.set(len, [...(byLen.get(len) ?? []), t]);
  }
  const pairs: NearDuplicatePair[] = [];
  for (const e of evalGroups) {
    const len = coreLabel(e).length;
    for (const l of [len - 1, len, len + 1]) {
      for (const t of byLen.get(l) ?? []) {
        if (areNearDuplicateGroups(e, t)) pairs.push({ evalGroup: e, trainGroup: t });
      }
    }
  }
  return pairs;
}

/** Moves val/test/external groups that are near-duplicates of a same-class training group into 'quarantined'. */
export function quarantineNearDuplicates(records: DatasetRecord[]): { records: DatasetRecord[]; quarantinedGroups: number } {
  const bad = new Set<string>();
  for (const label of [0, 1] as const) {
    const same = records.filter((r) => r.label === label);
    const trainGroups = [...new Set(same.filter((r) => r.split === 'train').map((r) => r.domainGroup as string))];
    const evalGroups = [...new Set(same.filter((r) => r.split && r.split !== 'train').map((r) => r.domainGroup as string))];
    for (const p of findNearDuplicatePairs(evalGroups, trainGroups)) bad.add(`${label}:${p.evalGroup}`);
  }
  return {
    records: records.map((r) => (bad.has(`${r.label}:${r.domainGroup}`) && r.split && r.split !== 'train' ? { ...r, split: 'quarantined' as const } : r)),
    quarantinedGroups: bad.size
  };
}

export interface LeakageAudit {
  exactUrlOverlap: number;
  domainOverlap: number;
  nearDuplicatePairs: number;
  groupsBySplit: Record<string, number>;
}

/** Audits train vs every evaluation split. A clean dataset has zeros across all three leakage counts. */
export function auditLeakage(records: DatasetRecord[]): LeakageAudit {
  const train = records.filter((r) => r.split === 'train');
  const evals = records.filter((r) => r.split && r.split !== 'train' && r.split !== 'quarantined');
  const trainUrls = new Set(train.map((r) => canonicalizeUrl(r.url)?.href));
  const trainGroups = new Set(train.map((r) => r.domainGroup));
  const evalGroups = [...new Set(evals.map((r) => r.domainGroup as string))];
  const groupsBySplit: Record<string, number> = {};
  for (const split of ['train', 'val', 'test', 'external', 'quarantined']) {
    groupsBySplit[split] = new Set(records.filter((r) => r.split === split).map((r) => r.domainGroup)).size;
  }
  // Cross-eval overlap (val vs test vs external) also counts as leakage of responsibilities.
  const seenEval = new Map<string, string>();
  let crossEval = 0;
  for (const r of evals) {
    const prev = seenEval.get(r.domainGroup as string);
    if (prev && prev !== r.split) crossEval += 1;
    seenEval.set(r.domainGroup as string, r.split as string);
  }
  return {
    exactUrlOverlap: evals.filter((r) => trainUrls.has(canonicalizeUrl(r.url)?.href)).length,
    domainOverlap: evalGroups.filter((g) => trainGroups.has(g)).length + crossEval,
    nearDuplicatePairs: ([0, 1] as const).reduce<number>((sum, label) => {
      const tg = [...new Set(train.filter((r) => r.label === label).map((r) => r.domainGroup as string))];
      const eg = [...new Set(evals.filter((r) => r.label === label).map((r) => r.domainGroup as string))];
      return sum + findNearDuplicatePairs(eg, tg).length;
    }, 0),
    groupsBySplit
  };
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
