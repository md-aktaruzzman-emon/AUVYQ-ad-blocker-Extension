/*
 * AUVYQ real-world dataset ingestion (offline analysis only).
 *
 *   node tools/ml-data/ingest.mjs            download sources, build dataset + manifest
 *   node tools/ml-data/ingest.mjs --offline  rebuild from cached raw files (no network)
 *
 * Sources are treated strictly as DATA STRINGS. No URL from any feed is ever requested.
 * Committed outputs contain only hashed domain-group assignments plus data whose licence permits redistribution:
 *   - Phishing.Database sample (MIT)            -> committed (phishing-database-sample.txt)
 *   - Tranco (mixed upstream licences, CC BY-NC) -> only list ID + ranks committed, never domain names
 *   - OpenPhish (no redistribution/derivatives)  -> local-only external evaluation, never committed
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadRuntime, extRoot, realWorldDir, rawDir, readJson, writeJson, sha256File, sha256Text } from './runtime.mjs';

const OFFLINE = process.argv.includes('--offline');
const SEED = 20261209;
const URLS = {
  trancoZip: 'https://tranco-list.eu/top-1m.csv.zip',
  trancoId: 'https://tranco-list.eu/top-1m-id',
  phishDb: 'https://raw.githubusercontent.com/mitchellkrogza/Phishing.Database/master/phishing-domains-ACTIVE.txt',
  openPhish: 'https://openphish.com/feed.txt'
};

async function download(url, dest) {
  const res = await fetch(url, { headers: { 'user-agent': 'AUVYQ-offline-research/1.0' } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return { bytes: buf.length, retrievedAt: new Date().toISOString(), lastModified: res.headers.get('last-modified') };
}

function pick(arr, n, rand) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}

const QWERTY = { q: 'wa', w: 'qes', e: 'wrd', r: 'etf', t: 'ryg', y: 'tuh', u: 'yij', i: 'uok', o: 'ipl', p: 'ol', a: 'qsz', s: 'awdx', d: 'serfc', f: 'drtgv', g: 'ftyhb', h: 'gyujn', j: 'huikm', k: 'jiol', l: 'kop', z: 'asx', x: 'zsdc', c: 'xdfv', v: 'cfgb', b: 'vghn', n: 'bhjm', m: 'njk' };
const CYRILLIC = { a: '\u0430', e: '\u0435', o: '\u043e', p: '\u0440', c: '\u0441', x: '\u0445', y: '\u0443', i: '\u0456' };

function mutate(label, kind, rand) {
  const i = Math.floor(rand() * label.length);
  switch (kind) {
    case 'delete': return label.slice(0, i) + label.slice(i + 1);
    case 'swap': return i < label.length - 1 ? label.slice(0, i) + label[i + 1] + label[i] + label.slice(i + 2) : label;
    case 'double': return label.slice(0, i) + label[i] + label.slice(i);
    case 'keyboard': { const n = QWERTY[label[i]]; return n ? label.slice(0, i) + n[Math.floor(rand() * n.length)] + label.slice(i + 1) : label; }
    case 'digit': { const m = { o: '0', l: '1', i: '1', e: '3', a: '4', s: '5' }; const k = [...label].findIndex((c) => m[c]); return k >= 0 ? label.slice(0, k) + m[label[k]] + label.slice(k + 1) : label; }
    case 'hyphen': return label.length > 5 ? label.slice(0, Math.floor(label.length / 2)) + '-' + label.slice(Math.floor(label.length / 2)) : label;
    default: return label;
  }
}

async function main() {
  const rt = await loadRuntime();
  const { canonicalizeUrl, dedupeRecords, capPerGroup, splitByDomainGroup, quarantineNearDuplicates, auditLeakage } = rt.dataset;
  const { registrableDomain } = rt.normalize;
  const rand = (offset) => rt.metrics.seededRng(SEED + offset);
  fs.mkdirSync(rawDir, { recursive: true });

  // ---------- 1. Acquire raw data ----------
  const files = { trancoCsv: path.join(rawDir, 'top-1m.csv'), trancoZip: path.join(rawDir, 'top-1m.csv.zip'), phishDb: path.join(rawDir, 'phishing-domains-ACTIVE.txt'), openPhish: path.join(rawDir, 'openphish-feed.txt'), trancoId: path.join(rawDir, 'tranco-id.txt') };
  const meta = {};
  if (!OFFLINE) {
    meta.trancoId = await download(URLS.trancoId, files.trancoId);
    meta.trancoZip = await download(URLS.trancoZip, files.trancoZip);
    const x = spawnSync('tar', ['-xf', files.trancoZip, '-C', rawDir], { encoding: 'utf8' });
    if (x.status !== 0) throw new Error(`unzip failed: ${x.stderr}`);
    meta.phishDb = await download(URLS.phishDb, files.phishDb);
    try { meta.openPhish = await download(URLS.openPhish, files.openPhish); } catch (e) { console.warn('OpenPhish unavailable:', e.message); }
    writeJson(path.join(rawDir, 'download-meta.json'), meta);
  } else {
    Object.assign(meta, readJson(path.join(rawDir, 'download-meta.json')));
  }
  const trancoId = fs.readFileSync(files.trancoId, 'utf8').trim();

  // ---------- 2. Parse ----------
  const tranco = fs.readFileSync(files.trancoCsv, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { const [r, d] = l.split(','); return { rank: Number(r), domain: d.trim().toLowerCase() }; });
  const phishLines = fs.readFileSync(files.phishDb, 'utf8').split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#'));
  const openPhishUrls = fs.existsSync(files.openPhish) ? fs.readFileSync(files.openPhish, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];

  const phishAllGroups = new Set();
  for (const h of phishLines) { const c = canonicalizeUrl(h); if (c) phishAllGroups.add(c.domainGroup); }
  const openPhishGroups = new Set();
  for (const u of openPhishUrls) { const c = canonicalizeUrl(u); if (c) openPhishGroups.add(c.domainGroup); }
  const trancoTop100k = new Set(tranco.filter((t) => t.rank <= 100000).map((t) => registrableDomain(t.domain) || t.domain));
  const topDomainsJson = readJson(path.join(extRoot, 'data', 'top-domains.json'));
  const topGroups = new Set(topDomainsJson.map((d) => registrableDomain(d) || d));

  // ---------- 3. Real benign (Tranco) ----------
  const clean = (t) => { const g = registrableDomain(t.domain) || t.domain; return !phishAllGroups.has(g) && !openPhishGroups.has(g) && g === t.domain; };
  const popularPool = tranco.filter((t) => t.rank <= 10000 && clean(t) && !topGroups.has(t.domain));
  const tailPool = tranco.filter((t) => t.rank > 100000 && clean(t) && !t.domain.split('.').some((l) => l.startsWith('xn--')));
  const idnPool = tranco.filter((t) => t.rank > 10000 && clean(t) && t.domain.split('.').some((l) => l.startsWith('xn--')));
  const externalPool = tranco.filter((t) => t.rank > 10000 && t.rank <= 100000 && clean(t) && !t.domain.split('.').some((l) => l.startsWith('xn--')));
  const popular = pick(popularPool, 400, rand(1));
  const tail = pick(tailPool, 600, rand(2));
  const idn = pick(idnPool, 80, rand(3));
  const externalBenign = pick(externalPool, 300, rand(4));

  const real = [];
  const add = (arr, category, tags, source) => arr.forEach((t) => real.push({ url: `https://${t.domain}/`, label: 0, source, category, tags, synthetic: false }));
  add(popular, 'popular_benign', ['tranco-top10k'], `tranco:${trancoId}`);
  add(tail, 'nonpopular_benign', ['tranco-100k-1m'], `tranco:${trancoId}`);
  add(idn, 'idn_benign', ['idn', 'tranco-idn'], `tranco:${trancoId}`);

  // ---------- 4. Real phishing (Phishing.Database, MIT) ----------
  const phishCandidates = [];
  const seenG = new Set();
  for (const h of pick(phishLines, phishLines.length, rand(5))) {
    const c = canonicalizeUrl(h);
    if (!c || /^\d+\.\d+\.\d+\.\d+$/.test(c.host) || trancoTop100k.has(c.domainGroup) || topGroups.has(c.domainGroup) || openPhishGroups.has(c.domainGroup) || seenG.has(c.domainGroup)) continue;
    seenG.add(c.domainGroup);
    phishCandidates.push({ original: h, group: c.domainGroup, isIdn: c.isIdn });
    if (phishCandidates.length >= 1200) break;
  }
  phishCandidates.forEach((p) => real.push({ url: `https://${p.group}/`, label: 1, source: 'phishing-database:domains-ACTIVE', category: 'phishing_real', tags: p.isIdn ? ['idn'] : [], synthetic: false }));

  // ---------- 5. Legacy curated + generated adversarial fixtures (synthetic, reported separately) ----------
  const legacy = readJson(path.join(extRoot, 'data', 'ml', 'baseline', 'v2.1.0-int8-lr', 'url-dataset.json')).records
    .filter((r) => r.source !== 'malicious-domains.json')
    .map((r) => ({ url: r.url, label: r.label, source: `legacy:${r.source}`, category: r.category, synthetic: true, domFeatures: r.domFeatures, legacySplit: r.split }));
  const extra = readJson(path.join(realWorldDir, 'curated-extra.json')).records.map((r) => ({ ...r, source: 'curated-extra', synthetic: true }));

  const generated = [];
  const brands = topDomainsJson.filter((d) => d.split('.')[0].length >= 5);
  const kinds = ['delete', 'swap', 'double', 'keyboard', 'digit', 'hyphen'];
  const r6 = rand(6);
  for (const brand of pick(brands, brands.length, rand(7))) {
    const [name, ...tldParts] = brand.split('.');
    const tld = tldParts.join('.');
    const made = new Set();
    for (let k = 0; k < 6 && made.size < 3; k++) {
      const m = mutate(name, kinds[Math.floor(r6() * kinds.length)], r6);
      const domain = `${m}.${tld}`;
      if (m === name || m.length < 3 || made.has(domain) || trancoTop100k.has(domain) || topGroups.has(domain) || phishAllGroups.has(domain)) continue;
      made.add(domain);
      generated.push({ url: `https://${domain}${r6() < 0.3 ? '/login' : '/'}`, label: 1, source: 'generated:typosquat-mutation', category: 'typosquat', synthetic: true, clusterKey: `brand:${brand}`, tags: ['typosquat'] });
    }
    const sub = `${brand}.${['secure-verify', 'account-update', 'login-portal', 'session-check'][Math.floor(r6() * 4)]}.${['xyz', 'top', 'info', 'net'][Math.floor(r6() * 4)]}`;
    generated.push({ url: `https://${sub}/`, label: 1, source: 'generated:subdomain-manipulation', category: 'typosquat', synthetic: true, clusterKey: `brand:${brand}`, tags: ['subdomain-manipulation'] });
    const hg = [...name].map((c, i) => (CYRILLIC[c] && i === Math.floor(name.length / 2) - 1 ? CYRILLIC[c] : c)).join('');
    if (hg !== name) generated.push({ url: `https://${hg}.${tld}/`, label: 1, source: 'generated:homoglyph-substitution', category: 'homoglyph', synthetic: true, clusterKey: `brand:${brand}`, tags: ['homoglyph', 'idn'] });
  }

  // ---------- 6. Dedupe, cap, split ----------
  const all = [...real, ...legacy, ...extra, ...generated];
  const { kept, dropped } = dedupeRecords(all);
  const capped = capPerGroup(kept, 3);

  const legacyGroupSplit = new Map();
  for (const r of capped) if (r.legacySplit && !legacyGroupSplit.has(r.domainGroup)) legacyGroupSplit.set(r.domainGroup, r.legacySplit);
  const fresh = capped.filter((r) => !legacyGroupSplit.has(r.domainGroup));
  const inherited = capped.filter((r) => legacyGroupSplit.has(r.domainGroup)).map((r) => ({ ...r, split: legacyGroupSplit.get(r.domainGroup) }));
  const splitFresh = splitByDomainGroup(fresh, { train: 0.65, val: 0.15 }, SEED);

  // External holdout: OpenPhish + a separate Tranco rank band, groups unseen anywhere else.
  const known = new Set([...splitFresh, ...inherited].map((r) => r.domainGroup));
  const external = [];
  externalBenign.forEach((t) => { if (!known.has(t.domain)) external.push({ url: `https://${t.domain}/`, label: 0, source: `tranco:${trancoId}`, category: 'external_benign', tags: ['tranco-10k-100k'], synthetic: false, domainGroup: t.domain, split: 'external' }); });
  const fullUrlPhish = [];
  for (const u of openPhishUrls) {
    const c = canonicalizeUrl(u);
    if (!c || known.has(c.domainGroup) || trancoTop100k.has(c.domainGroup) || /^\d+\.\d+\.\d+\.\d+$/.test(c.host)) continue;
    if (external.some((e) => e.domainGroup === c.domainGroup)) continue;
    external.push({ url: `https://${c.domainGroup}/`, label: 1, source: 'openphish:community-feed(local-only)', category: 'external_phishing', tags: c.isIdn ? ['idn'] : [], synthetic: false, domainGroup: c.domainGroup, split: 'external' });
    fullUrlPhish.push(rt.minimizer.sanitizeUrlForInference(u, true).safeUrl);
  }

  let dataset = [...splitFresh, ...inherited, ...external];
  const q = quarantineNearDuplicates(dataset);
  dataset = q.records;
  const audit = auditLeakage(dataset);

  // ---------- 7. Persist ----------
  const realGroups = new Set(dataset.filter((r) => !r.synthetic && r.split !== 'quarantined').map((r) => r.domainGroup));
  const strip = (r) => ({ url: r.url, label: r.label, source: r.source, category: r.category, tags: r.tags ?? [], synthetic: Boolean(r.synthetic), domainGroup: r.domainGroup, split: r.split, ...(r.domFeatures ? { domFeatures: r.domFeatures } : {}) });
  const localDataset = dataset.map(strip);
  fs.writeFileSync(path.join(realWorldDir, 'dataset.local.json'), JSON.stringify({ trancoId, records: localDataset }) + '\n');
  fs.writeFileSync(path.join(realWorldDir, 'external-openphish-fullurls.local.json'), JSON.stringify({ note: 'sanitised, local-only, not redistributable', urls: fullUrlPhish }) + '\n');
  fs.writeFileSync(path.join(realWorldDir, 'phishing-database-sample.txt'), `# Sample of Phishing.Database phishing-domains-ACTIVE (MIT License, Copyright 2018-2025 Mitchell Krog, Nissar Chababy and contributors)\n# Source: https://github.com/Phishing-Database/Phishing.Database  retrieved ${meta.phishDb?.retrievedAt ?? 'cached'}\n# Used strictly as offline data strings; never requested.\n${phishCandidates.map((p) => p.original).join('\n')}\n`);
  writeJson(path.join(realWorldDir, 'tranco-sample-ranks.json'), { trancoListId: trancoId, note: 'Domain names intentionally not committed (mixed upstream licences incl. CC BY-NC). Re-derive from https://tranco-list.eu/list/' + trancoId, bands: { popular: popular.map((t) => t.rank), tail: tail.map((t) => t.rank), idn: idn.map((t) => t.rank), externalBenign: externalBenign.map((t) => t.rank) } });

  const hashedGroups = {};
  for (const r of dataset) hashedGroups[sha256Text(`auvyq:${r.domainGroup}`).slice(0, 16)] = { split: r.split, label: r.label, category: r.category, synthetic: Boolean(r.synthetic) };
  const countBy = (fn) => dataset.reduce((m, r) => { const k = fn(r); m[k] = (m[k] ?? 0) + 1; return m; }, {});
  const manifest = {
    schema: 1,
    builtBy: 'tools/ml-data/ingest.mjs',
    seed: SEED,
    trancoListId: trancoId,
    sources: [
      { name: 'Tranco top-1M', url: URLS.trancoZip, listId: trancoId, license: 'Mixed upstream (Majestic CC BY 3.0, CrUX CC BY-SA 4.0, Cloudflare Radar CC BY-NC 4.0, Umbrella free)', redistributed: false, use: 'benign domain names (hashed in repo)', retrievedAt: meta.trancoZip?.retrievedAt, lastModified: meta.trancoZip?.lastModified, rawSha256: fs.existsSync(files.trancoZip) ? sha256File(files.trancoZip) : null, labeling: 'rank band membership; domains also present in phishing feeds removed' },
      { name: 'Phishing.Database phishing-domains-ACTIVE', url: URLS.phishDb, license: 'MIT', redistributed: true, use: 'phishing domain names (sample committed)', retrievedAt: meta.phishDb?.retrievedAt, rawSha256: sha256File(files.phishDb), totalEntries: phishLines.length, labeling: 'community-reported + automated retest; label noise possible, compromised popular sites excluded' },
      { name: 'OpenPhish Community Feed', url: URLS.openPhish, license: 'Proprietary Terms of Use (personal/academic research; no redistribution or derivative works)', redistributed: false, use: 'LOCAL external holdout only; never used for training, never committed', retrievedAt: meta.openPhish?.retrievedAt, rawSha256: fs.existsSync(files.openPhish) ? sha256File(files.openPhish) : null, totalUrls: openPhishUrls.length, labeling: 'vendor-verified phishing URLs' },
      { name: 'Legacy curated fixtures (Part 10/10.3)', license: 'MIT (AUVYQ)', synthetic: true, use: 'OAuth/e-commerce/hard-negative and attack-pattern fixtures; split inherited from baseline so the baseline never saw evaluation rows' },
      { name: 'curated-extra.json + generated mutations', license: 'MIT (AUVYQ)', synthetic: true, use: 'financial, redirect, IDN fixtures and deterministic typosquat/homoglyph/subdomain mutations of top-domains.json (not observed in the wild)' },
      { name: 'URLhaus / PhishTank', license: 'URLhaus needs Auth-Key and is not CC0 (abuse.ch terms 2026); PhishTank returned HTTP 403', redistributed: false, use: 'NOT USED' }
    ],
    dedup: { input: all.length, kept: kept.length, dropped: dropped.length, droppedByReason: dropped.reduce((m, d) => { m[d.reason] = (m[d.reason] ?? 0) + 1; return m; }, {}), perGroupCap: 3 },
    counts: { records: dataset.length, domainGroups: new Set(dataset.map((r) => r.domainGroup)).size, realDomainGroups: realGroups.size, quarantinedGroups: q.quarantinedGroups, bySplit: countBy((r) => r.split), byCategory: countBy((r) => r.category), realByLabel: dataset.filter((r) => !r.synthetic && r.split !== 'quarantined').reduce((m, r) => { m[r.label] = (m[r.label] ?? 0) + 1; return m; }, {}) },
    leakageAudit: audit,
    datasetSha256: sha256Text(JSON.stringify(localDataset.map((r) => [r.url, r.label, r.split]))),
    hashedGroups
  };
  writeJson(path.join(realWorldDir, 'manifest.json'), manifest);
  console.log(JSON.stringify({ counts: manifest.counts, dedup: manifest.dedup, leakageAudit: audit, datasetSha256: manifest.datasetSha256 }, null, 2));
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
