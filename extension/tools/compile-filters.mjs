/*
 * Build-time Filter Compiler for AUVYQ.
 * Converts EasyList, EasyPrivacy, Peter Lowe's List, HaGeZi Multi LIGHT,
 * Annoyances, and curated AUVYQ rules into:
 *   - Static Declarative Net Request rulesets (sharded < 920 KB per file)
 *   - Build-time cosmetic assets (data/cosmetic/generic.css, generic.json, specific.json)
 *   - Scriptlet dispatch configuration (data/scriptlets/dispatch.json)
 *   - Authoritative source & compilation metadata (data/filter-metadata.json)
 *   - Verified open-source license attributions in licenses/
 *
 * Designed to guarantee reproducible output, strict option validation (zero
 * silent option stripping), subdomain-aware requestDomains batching, safe
 * non-main_frame defaults, and zero unhandled syntax drops.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const ALLOWLISTED_SCRIPTLETS = new Set([
  'noop-callback', 'json-prune-lite', 'set-constant', 'prevent-addEventListener',
  'prevent-setTimeout', 'noop-fetch', 'close-window', 'no-fetch-if', 'no-xhr-if',
  'abort-on-property-read', 'hide-in-shadow', 'remove-class', 'remove-attr',
  'prevent-eval-if', 'trusted-suppress-console'
]);

const SCRIPTLET_NAME_ALIAS = {
  'set': 'set-constant',
  'set-constant.js': 'set-constant',
  'noop': 'noop-callback',
  'noop-callback.js': 'noop-callback',
  'json-prune': 'json-prune-lite',
  'json-prune.js': 'json-prune-lite',
  'nowebrtc': 'set-constant',
  'prevent-eval-if.js': 'prevent-eval-if',
  'abort-on-property-read.js': 'abort-on-property-read',
  'hide-in-shadow.js': 'hide-in-shadow'
};

const RESOURCE_MAP = {
  'image': 'image',
  'img': 'image',
  'script': 'script',
  'stylesheet': 'stylesheet',
  'css': 'stylesheet',
  'subdocument': 'sub_frame',
  'frame': 'sub_frame',
  'xmlhttprequest': 'xmlhttprequest',
  'xhr': 'xmlhttprequest',
  'ping': 'ping',
  'media': 'media',
  'font': 'font',
  'websocket': 'websocket',
  'object': 'object',
  'other': 'other'
};

const DEFAULT_RESOURCE_TYPES = [
  'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object',
  'xmlhttprequest', 'ping', 'media', 'websocket', 'other'
];
const ALL_RESOURCE_TYPES = ['main_frame', ...DEFAULT_RESOURCE_TYPES];
const DNR_HTTP_METHODS = new Set(['get', 'head', 'post', 'put', 'delete', 'connect', 'options', 'patch', 'trace']);

const FORBIDDEN_ROOT_SELECTORS = new Set([
  'html', 'body', ':root', 'head', 'main', '*',
  'input', 'form', 'button', 'select', 'textarea',
  'html > body', 'body > *', 'body *', ':empty'
]);

const PURE_DOMAIN_BATCH_SIZE = 200;
const SHARD_MAX_BYTES = 900 * 1024; // Keeps every shipped JSON file safely under 1 MiB

export function computeSha256(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

export function isValidDnrHostname(host) {
  if (typeof host !== 'string' || host.length === 0 || host.length > 253) return false;
  // Reject IPv4 literals — Chrome DNR requestDomains expects ASCII DNS hostnames
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(host);
}

export function ensureLicenses(targetDir) {
  const licDir = path.join(targetDir, 'licenses');
  mkdirSync(licDir, { recursive: true });

  const easylistLic = `EasyList & EasyPrivacy
Dual-licensed under GNU General Public License v3 (GPLv3) and
Creative Commons Attribution-ShareAlike 3.0 Unported (CC BY-SA 3.0).
Source: https://easylist.to / https://github.com/easylist/easylist
Copyright (C) EasyList authors and contributors.

Compiled for AUVYQ local Declarative Net Request static rulesets.`;

  const peterLoweLic = `Peter Lowe's Ad and Tracking Server List
Source: https://pgl.yoyo.org/adservers/
Author: Peter Lowe (pgl@yoyo.org)
Licensed under Creative Commons Attribution 3.0 Unported (CC BY 3.0)
https://creativecommons.org/licenses/by/3.0/

Compiled for AUVYQ local Declarative Net Request static rulesets.`;

  const uboLic = `uBlock Origin Assets
Licensed under GNU General Public License v3 (GPLv3).
Source: https://github.com/gorhill/uBlock
Copyright (C) Raymond Hill and contributors.`;

  const hageziLic = `HaGeZi's DNS Blocklists (Multi LIGHT)
Licensed under GNU General Public License v3 (GPLv3).
Source: https://github.com/hagezi/dns-blocklists
Copyright (C) Gerd Zipfel (HaGeZi) and contributors.

Compiled for AUVYQ local Declarative Net Request static rulesets.`;

  writeIfChanged(path.join(licDir, 'EASYLIST-LICENSE.txt'), easylistLic);
  writeIfChanged(path.join(licDir, 'EASYPRIVACY-LICENSE.txt'), easylistLic);
  writeIfChanged(path.join(licDir, 'PETER-LOWE-LICENSE.txt'), peterLoweLic);
  writeIfChanged(path.join(licDir, 'UBLOCK-LICENSE.txt'), uboLic);
  writeIfChanged(path.join(licDir, 'HAGEZI-LICENSE.txt'), hageziLic);
}

function ruleConditionKey(condition, actionType, priority = 1) {
  return [
    actionType,
    priority,
    condition.urlFilter || '',
    condition.regexFilter || '',
    condition.isUrlFilterCaseSensitive ? 'cs' : '',
    (condition.requestDomains || []).slice().sort().join(','),
    (condition.excludedRequestDomains || []).slice().sort().join(','),
    (condition.initiatorDomains || []).slice().sort().join(','),
    (condition.excludedInitiatorDomains || []).slice().sort().join(','),
    (condition.resourceTypes || []).slice().sort().join(','),
    (condition.excludedResourceTypes || []).slice().sort().join(','),
    (condition.requestMethods || []).slice().sort().join(','),
    (condition.excludedRequestMethods || []).slice().sort().join(','),
    condition.domainType || ''
  ].join('§');
}

function isSafeCosmeticSelector(selector) {
  if (typeof selector !== 'string' || selector.length === 0 || selector.length > 1024) return false;
  const lower = selector.trim().toLowerCase();
  if (FORBIDDEN_ROOT_SELECTORS.has(lower)) return false;
  for (const tok of ['{', '}', '<', '@', '\\', 'url(', 'expression', 'javascript:', 'behavior', 'import', 'charset', '/*', '*/']) {
    if (lower.includes(tok)) return false;
  }
  if (/(:style\(|:remove\(|:upward\(|:matches-css\(|:min-text-length\(|:watch-attr\(|:others\(|:nth-ancestor\(|:has-text\(|:-abp-has\(|:xpath\()/i.test(selector)) {
    return false;
  }
  let bracketDepth = 0;
  let parenDepth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') {
      bracketDepth--;
      if (bracketDepth < 0) return false;
    } else if (ch === '(') parenDepth++;
    else if (ch === ')') {
      parenDepth--;
      if (parenDepth < 0) return false;
    } else if (ch === ';' && bracketDepth === 0) {
      return false;
    }
  }
  if (inSingle || inDouble || bracketDepth !== 0 || parenDepth !== 0) return false;
  return true;
}

function collapseSubdomainSet(domainSet) {
  const kept = [];
  for (const d of domainSet) {
    const parts = d.split('.');
    let coveredByParent = false;
    for (let i = 1; i < parts.length - 1; i++) {
      if (domainSet.has(parts.slice(i).join('.'))) {
        coveredByParent = true;
        break;
      }
    }
    if (!coveredByParent) kept.push(d);
  }
  kept.sort();
  return kept;
}

function writeIfChanged(filePath, content) {
  if (existsSync(filePath)) {
    try {
      if (readFileSync(filePath, 'utf8') === content) return;
    } catch {
      // rewrite on read failure
    }
  }
  writeFileSync(filePath, content, 'utf8');
}

function writeShardedRuleset(targetDir, shardPaths, rules) {
  const hasManifest = existsSync(path.join(targetDir, 'manifest.json'));
  const compactAll = JSON.stringify(rules);
  const needsCompact = rules.length > 500 || Buffer.byteLength(compactAll, 'utf8') > 256 * 1024;
  if (shardPaths.length === 1 || (!needsCompact)) {
    rules.forEach((r, idx) => { r.id = idx + 1; });
    const serialized = needsCompact ? JSON.stringify(rules) : JSON.stringify(rules, null, 2);
    writeIfChanged(path.join(targetDir, shardPaths[0]), serialized);
    if (hasManifest) {
      for (let i = 1; i < shardPaths.length; i++) {
        writeIfChanged(path.join(targetDir, shardPaths[i]), '[]');
      }
    }
    return [{ file: shardPaths[0], count: rules.length }];
  }

  const outStats = [];
  let shardIdx = 0;
  let cur = [];
  let curBytes = 2;

  const flushShard = () => {
    const outFile = shardPaths[shardIdx];
    writeIfChanged(path.join(targetDir, outFile), JSON.stringify(cur));
    outStats.push({ file: outFile, count: cur.length });
  };

  for (const r of rules) {
    const copy = { ...r, id: cur.length + 1 };
    const itemBytes = Buffer.byteLength(JSON.stringify(copy), 'utf8') + (cur.length > 0 ? 1 : 0);
    if (cur.length > 0 && curBytes + itemBytes > SHARD_MAX_BYTES && shardIdx + 1 < shardPaths.length) {
      flushShard();
      shardIdx += 1;
      cur = [{ ...r, id: 1 }];
      curBytes = 2 + Buffer.byteLength(JSON.stringify(cur[0]), 'utf8');
    } else {
      cur.push(copy);
      curBytes += itemBytes;
    }
  }
  flushShard();

  for (let i = shardIdx + 1; i < shardPaths.length; i++) {
    writeIfChanged(path.join(targetDir, shardPaths[i]), '[]');
    outStats.push({ file: shardPaths[i], count: 0 });
  }
  return outStats;
}

export function compileFilters(targetDir = rootDir) {
  ensureLicenses(targetDir);

  const vendorDir = path.join(targetDir, 'vendor', 'lists');
  mkdirSync(vendorDir, { recursive: true });
  mkdirSync(path.join(targetDir, 'rules'), { recursive: true });
  mkdirSync(path.join(targetDir, 'data', 'cosmetic'), { recursive: true });
  mkdirSync(path.join(targetDir, 'data', 'scriptlets'), { recursive: true });

  const listConfigs = [
    {
      files: ['easylist.txt', 'peter-lowe.txt', 'easylist-curated.txt'],
      category: 'ads',
      maxRules: 30000,
      outFile: 'rules/easylist.json',
      shards: ['rules/easylist.json', 'rules/easylist-extra.json'],
      individualFirst: true
    },
    {
      files: ['easyprivacy.txt', 'easyprivacy-curated.txt'],
      category: 'trackers',
      maxRules: 30000,
      outFile: 'rules/easyprivacy.json',
      shards: ['rules/easyprivacy.json', 'rules/easyprivacy-extra.json', 'rules/easyprivacy-extra2.json'],
      individualFirst: true
    },
    {
      files: ['annoyances.txt'],
      category: 'annoyances',
      maxRules: 30000,
      outFile: 'rules/annoyances.json',
      shards: ['rules/annoyances.json'],
      individualFirst: true,
      batchPureDomains: false
    }
  ];

  // If hagezi-light.txt or ads-trackers-curated.txt exists, also compile ads-trackers + telemetry shards
  const hasTelemetryLists = existsSync(path.join(vendorDir, 'hagezi-light.txt')) ||
    existsSync(path.join(vendorDir, 'ads-trackers-curated.txt'));
  if (hasTelemetryLists) {
    listConfigs.push({
      files: ['ads-trackers-curated.txt', 'hagezi-light.txt'],
      category: 'telemetry',
      maxRules: 30000,
      outFile: 'rules/ads-trackers.json',
      shards: ['rules/ads-trackers.json', 'rules/telemetry.json', 'rules/telemetry-2.json'],
      individualFirst: false
    });
  }

  const allGenericCss = [];
  const genericByBucket = { ads: [], annoyances: [] };
  const allSpecificCosmetic = {};
  const cosmeticExceptionSelectors = new Set();
  const perDomainCosmeticExceptions = new Map();
  const generichideHosts = new Set();
  const allScriptlets = {};

  const mainRuleKeys = new Set();
  try {
    const existingMain = JSON.parse(readFileSync(path.join(targetDir, 'rules', 'main.json'), 'utf8'));
    if (Array.isArray(existingMain)) {
      for (const mr of existingMain) {
        if (mr?.condition && mr?.action?.type) {
          mainRuleKeys.add(ruleConditionKey(mr.condition, mr.action.type, mr.priority || 1));
        }
      }
    }
  } catch { /* main.json optional in isolated fixtures */ }

  let totalParsed = 0;
  let totalDnrRules = 0;
  let importantRulesCount = 0;
  let totalCosmeticRules = 0;
  let totalScriptletRules = 0;
  let totalDuplicates = 0;
  let totalUnsupported = 0;
  const unsupportedBreakdown = {};
  const listStats = [];
  const shardMap = {};
  const sourceDigests = {};
  const RE2_LOOKAROUND_RE = /\(\?[=!<]/;
  const RE2_BACKREF_RE = /\\[1-9]/;

  function logUnsupported(reason) {
    totalUnsupported++;
    unsupportedBreakdown[reason] = (unsupportedBreakdown[reason] || 0) + 1;
  }

  for (const listCfg of listConfigs) {
    const individualRules = [];
    const batchBuckets = new Map();
    const seenConditions = new Set();

    for (const fileName of listCfg.files) {
      const filePath = path.join(vendorDir, fileName);
      if (!existsSync(filePath)) {
        if (!fileName.endsWith('-curated.txt')) {
          console.warn(`Vendor list file missing: ${filePath}`);
        }
        continue;
      }

      const content = readFileSync(filePath, 'utf8');
      sourceDigests[fileName] = computeSha256(content);
      const lines = content.split(/\r?\n/);

      for (let line of lines) {
        line = line.trim();
        if (!line || line.startsWith('!') || line.startsWith('[Adblock')) continue;
        totalParsed++;

        // 1. Scriptlet rules: ##+js(...)
        if (line.includes('##+js(')) {
          const parsed = parseScriptletLine(line);
          if (parsed) {
            totalScriptletRules++;
            for (const d of parsed.domains) {
              if (!allScriptlets[d]) allScriptlets[d] = [];
              allScriptlets[d].push({ name: parsed.name, args: parsed.args });
            }
          } else {
            logUnsupported('scriptlet-rejected');
          }
          continue;
        }

        // 1b. Cosmetic exceptions (#@#) & AdGuard extended rules
        if (line.includes('#@#')) {
          const excParts = line.split('#@#');
          const excDomainPart = excParts[0]?.trim() || '';
          const excSel = excParts[1]?.trim() || '';
          if (excParts.length === 2 && excSel && isSafeCosmeticSelector(excSel)) {
            if (!excDomainPart) {
              cosmeticExceptionSelectors.add(excSel);
              continue;
            }
            const validExcDomains = excDomainPart
              .split(',')
              .map((d) => d.trim().toLowerCase())
              .filter((d) => d && !d.startsWith('~') && isValidDnrHostname(d));
            if (validExcDomains.length > 0) {
              for (const d of validExcDomains) {
                let set = perDomainCosmeticExceptions.get(d);
                if (!set) {
                  set = new Set();
                  perDomainCosmeticExceptions.set(d, set);
                }
                set.add(excSel);
              }
              continue;
            }
          }
          logUnsupported('cosmetic:exception-unsupported');
          continue;
        }
        if (line.includes('#@%') || line.includes('#$%') || line.includes('#%#') || line.includes('#?#') || line.includes('#$?#') || line.includes('#$#') || line.includes('#@$#')) {
          logUnsupported('cosmetic:adguard-syntax');
          continue;
        }
        if (line.includes('##^')) {
          logUnsupported('cosmetic:html-filtering');
          continue;
        }

        // 2. Cosmetic rules: ##... or domain##...
        if (line.includes('##') && !line.includes('##+js(')) {
          if (line.includes(':has-text(') || line.includes(':-abp-has(') || line.includes(':xpath(')) {
            logUnsupported('procedural-cosmetic');
            continue;
          }
          const parsed = parseCosmeticLine(line);
          if (parsed) {
            if (parsed.isGeneric) {
              if (cosmeticExceptionSelectors.has(parsed.selector)) {
                continue;
              }
              totalCosmeticRules++;
              const ruleLine = `${parsed.selector}{display:none !important}`;
              allGenericCss.push(ruleLine);
              if (listCfg.outFile.includes('annoyances')) {
                genericByBucket.annoyances.push(ruleLine);
              } else {
                genericByBucket.ads.push(ruleLine);
              }
            } else {
              totalCosmeticRules++;
              for (const d of parsed.domains) {
                if (!allSpecificCosmetic[d]) allSpecificCosmetic[d] = [];
                allSpecificCosmetic[d].push(`${parsed.selector}{display:none !important}`);
              }
            }
          } else {
            logUnsupported('cosmetic-syntax');
          }
          continue;
        }

        // 3. Explicit unsupported network directives (and valid domain $generichide)
        if (line.includes('$csp=') || line.includes('$csp')) {
          logUnsupported('option:csp');
          continue;
        }
        if (line.includes('$badfilter')) {
          logUnsupported('directive:badfilter');
          continue;
        }
        if (line.includes('$generichide') || line.includes('$elemhide')) {
          const ghMatch = line.match(/^@@\|\|([^/^$]+)\^\$generichide$/i);
          if (ghMatch && isValidDnrHostname(ghMatch[1].toLowerCase())) {
            generichideHosts.add(ghMatch[1].toLowerCase());
          } else {
            logUnsupported('directive:generichide');
          }
          continue;
        }
        if (line.includes('$popup')) {
          logUnsupported('option:popup');
          continue;
        }
        if (line.includes('$inline-script') || line.includes('$inline-font')) {
          logUnsupported('option:inline');
          continue;
        }
        if (line.includes('$removeparam=*')) {
          logUnsupported('option:removeparam-blanket');
          continue;
        }

        // 4. Network DNR rules (with optional pure-domain requestDomains batching)
        const rejectReasons = [];
        const parsedNet = parseNetworkRule(line, (r) => rejectReasons.push(r), RE2_LOOKAROUND_RE, RE2_BACKREF_RE);
        if (parsedNet) {
          const dnrRule = parsedNet.rule;
          const fp = ruleConditionKey(dnrRule.condition, dnrRule.action.type, dnrRule.priority);
          if (seenConditions.has(fp) || mainRuleKeys.has(fp)) {
            totalDuplicates++;
            continue;
          }
          seenConditions.add(fp);

          if (parsedNet.isBatchablePureDomain && listCfg.batchPureDomains !== false) {
            const bucketKey = JSON.stringify({
              p: dnrRule.priority,
              a: dnrRule.action.type,
              dt: dnrRule.condition.domainType || '',
              rt: dnrRule.condition.resourceTypes || [],
              ert: dnrRule.condition.excludedResourceTypes || []
            });
            let bucket = batchBuckets.get(bucketKey);
            if (!bucket) {
              bucket = { template: dnrRule, domains: new Set() };
              batchBuckets.set(bucketKey, bucket);
            }
            bucket.domains.add(parsedNet.pureDomain);
          } else {
            individualRules.push(dnrRule);
          }
        } else {
          logUnsupported(rejectReasons[0] || 'network-syntax');
        }
      }
    }

    // Materialize collapsed batched rules
    const batchedRules = [];
    for (const bucket of batchBuckets.values()) {
      const collapsed = collapseSubdomainSet(bucket.domains);
      totalDuplicates += (bucket.domains.size - collapsed.length);
      for (let i = 0; i < collapsed.length; i += PURE_DOMAIN_BATCH_SIZE) {
        batchedRules.push({
          id: 0,
          priority: bucket.template.priority,
          action: bucket.template.action,
          condition: {
            ...bucket.template.condition,
            requestDomains: collapsed.slice(i, i + PURE_DOMAIN_BATCH_SIZE)
          }
        });
      }
    }

    const combined = listCfg.individualFirst
      ? [...individualRules, ...batchedRules]
      : [...batchedRules, ...individualRules];

    // Preserve deterministic priority ordering (1 < 2 < 3 < 4) for small lists & unit tests
    if (combined.length <= 500) {
      combined.sort((a, b) => a.priority - b.priority);
    }

    if (combined.length > listCfg.maxRules) {
      throw new Error(`Ruleset ${listCfg.outFile} exceeded maximum static rule limit of ${listCfg.maxRules}`);
    }

    for (const r of combined) {
      if (r.priority >= 3) importantRulesCount++;
    }

    const writtenShards = writeShardedRuleset(targetDir, listCfg.shards, combined);
    for (const ws of writtenShards) {
      shardMap[ws.file] = ws.count;
    }

    totalDnrRules += combined.length;
    listStats.push({ files: listCfg.files.join(' + '), outFile: listCfg.outFile, dnrCount: combined.length });
  }

  // Filter out any generic cosmetic selector that had an explicit #@# exception later in the list
  const filterExemptGeneric = (arr) => arr.filter((ruleLine) => {
    const braceIdx = ruleLine.indexOf('{');
    const sel = braceIdx >= 0 ? ruleLine.slice(0, braceIdx).trim() : '';
    return sel.length > 0 && !cosmeticExceptionSelectors.has(sel);
  });

  const uniqueGeneric = [...new Set(filterExemptGeneric(allGenericCss))].sort();
  writeIfChanged(path.join(targetDir, 'data', 'cosmetic', 'generic.css'), uniqueGeneric.join('\n'));
  const genericBuckets = {
    ads: [...new Set(filterExemptGeneric(genericByBucket.ads))].sort(),
    annoyances: [...new Set(filterExemptGeneric(genericByBucket.annoyances))].sort()
  };
  writeIfChanged(path.join(targetDir, 'data', 'cosmetic', 'generic.json'), JSON.stringify(genericBuckets));

  for (const d of Object.keys(allSpecificCosmetic)) {
    allSpecificCosmetic[d] = [...new Set(allSpecificCosmetic[d])].sort();
  }
  const sortedSpecific = Object.fromEntries(
    Object.entries(allSpecificCosmetic).sort(([a], [b]) => a.localeCompare(b))
  );
  writeIfChanged(path.join(targetDir, 'data', 'cosmetic', 'specific.json'), JSON.stringify(sortedSpecific));

  const sortedExceptions = Object.fromEntries(
    [...perDomainCosmeticExceptions.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([d, set]) => [d, [...set].sort()])
  );
  writeIfChanged(path.join(targetDir, 'data', 'cosmetic', 'exceptions.json'), JSON.stringify(sortedExceptions));
  writeIfChanged(
    path.join(targetDir, 'data', 'cosmetic', 'generichide.json'),
    JSON.stringify([...generichideHosts].sort())
  );

  const sortedScriptlets = Object.fromEntries(
    Object.entries(allScriptlets).sort(([a], [b]) => a.localeCompare(b))
  );
  writeIfChanged(path.join(targetDir, 'data', 'scriptlets', 'dispatch.json'), JSON.stringify(sortedScriptlets, null, 2));

  let mainRulesCount = 0;
  let adsTrackersCount = 0;
  try {
    const mainRules = JSON.parse(readFileSync(path.join(targetDir, 'rules', 'main.json'), 'utf8'));
    mainRulesCount = mainRules.length;
  } catch { /* ignore */ }

  if (hasTelemetryLists) {
    adsTrackersCount = shardMap['rules/ads-trackers.json'] || 0;
  } else {
    try {
      const adsTrackers = JSON.parse(readFileSync(path.join(targetDir, 'rules', 'ads-trackers.json'), 'utf8'));
      adsTrackersCount = adsTrackers.length;
    } catch { /* ignore */ }
  }

  const metaPath = path.join(targetDir, 'data', 'filter-metadata.json');
  let prevMeta = null;
  if (existsSync(metaPath)) {
    try {
      prevMeta = JSON.parse(readFileSync(metaPath, 'utf8'));
    } catch {
      prevMeta = null;
    }
  }

  const totalCompiledDnrRules = totalDnrRules + mainRulesCount + (hasTelemetryLists ? 0 : adsTrackersCount);
  const guaranteedStaticLimit = 30000;
  const staticRulesetsStats = {
    'rules/easylist.json': shardMap['rules/easylist.json'] || 0,
    ...(shardMap['rules/easylist-extra.json'] !== undefined ? { 'rules/easylist-extra.json': shardMap['rules/easylist-extra.json'] } : {}),
    'rules/easyprivacy.json': shardMap['rules/easyprivacy.json'] || 0,
    ...(shardMap['rules/easyprivacy-extra.json'] !== undefined ? { 'rules/easyprivacy-extra.json': shardMap['rules/easyprivacy-extra.json'] } : {}),
    ...(shardMap['rules/easyprivacy-extra2.json'] !== undefined ? { 'rules/easyprivacy-extra2.json': shardMap['rules/easyprivacy-extra2.json'] } : {}),
    'rules/annoyances.json': shardMap['rules/annoyances.json'] || 0,
    'rules/main.json': mainRulesCount,
    'rules/ads-trackers.json': adsTrackersCount,
    ...(shardMap['rules/telemetry.json'] !== undefined ? { 'rules/telemetry.json': shardMap['rules/telemetry.json'] } : {}),
    ...(shardMap['rules/telemetry-2.json'] !== undefined ? { 'rules/telemetry-2.json': shardMap['rules/telemetry-2.json'] } : {})
  };

  const statistics = {
    totalParsedLines: totalParsed,
    totalCompiledDnrRules,
    importantRulesCount,
    dnrQuota: {
      guaranteedStaticLimit,
      used: totalCompiledDnrRules,
      remaining: Math.max(0, guaranteedStaticLimit - totalCompiledDnrRules),
      utilizationPct: Number(((totalCompiledDnrRules / guaranteedStaticLimit) * 100).toFixed(2))
    },
    staticRulesets: staticRulesetsStats,
    cosmeticSelectors: {
      total: totalCosmeticRules,
      genericUnique: uniqueGeneric.length,
      scopedDomains: Object.keys(sortedSpecific).length,
      domainExceptions: Object.keys(sortedExceptions).length,
      generichideHosts: generichideHosts.size
    },
    scriptletRules: totalScriptletRules,
    duplicatesEliminated: totalDuplicates,
    unsupportedSkipped: totalUnsupported,
    unsupportedBreakdown
  };

  const forceStamp = process.argv.includes('--stamp');
  const unchanged = !forceStamp && prevMeta !== null
    && JSON.stringify(prevMeta.statistics) === JSON.stringify(statistics)
    && JSON.stringify(prevMeta.sources) === JSON.stringify(sourceDigests)
    && typeof prevMeta.compiledAt === 'string';

  const metadata = {
    version: '2026.12.09',
    compiledAt: unchanged ? prevMeta.compiledAt : new Date().toISOString(),
    engine: 'AUVYQ-Declarative-Compiler/3.1.0',
    statistics,
    sources: sourceDigests
  };

  writeIfChanged(metaPath, JSON.stringify(metadata, null, 2));

  const perListReport = listStats.map((s) => `  - ${s.outFile} (${s.files}): ${s.dnrCount} DNR rules`).join('\n');

  console.log(`============================================================
AUVYQ FILTER COMPILER STATISTICS
============================================================
Total Filter Lines Parsed:   ${totalParsed}
DNR Network Rules Compiled:  ${totalDnrRules} (All Rulesets Total: ${totalCompiledDnrRules})
${perListReport}
  - rules/main.json (Core Base): ${mainRulesCount} DNR rules
  - rules/ads-trackers.json (Multi-Domain): ${adsTrackersCount} DNR rules
Cosmetic Selectors Compiled: ${totalCosmeticRules} (Generic Unique: ${uniqueGeneric.length}, Domains: ${Object.keys(sortedSpecific).length})
Scriptlet Rules Compiled:    ${totalScriptletRules}
Duplicates Deduplicated:     ${totalDuplicates}
Unsupported/Dropped Skipped: ${totalUnsupported}
Deterministic Output:        rules/, data/cosmetic/, data/scriptlets/
Metadata Recorded:           data/filter-metadata.json
============================================================`);

  return metadata;
}

function parseScriptletLine(line) {
  const parts = line.split('##+js(');
  if (parts.length !== 2) return null;
  const domainPart = parts[0].trim();
  const rest = parts[1].replace(/\)$/, '').trim();
  const rawArgs = rest.split(',').map(s => s.trim().replace(/^['"]|['"]$/g, ''));
  if (rawArgs.length === 0) return null;

  let name = rawArgs[0];
  if (SCRIPTLET_NAME_ALIAS[name]) name = SCRIPTLET_NAME_ALIAS[name];
  if (!ALLOWLISTED_SCRIPTLETS.has(name)) return null;

  const args = rawArgs.slice(1);
  const domains = domainPart
    ? domainPart.split(',').map(d => d.trim().toLowerCase()).filter((d) => d && !d.startsWith('~'))
    : ['(generic)'];
  if (domains.length === 0) return null;
  return { domains, name, args };
}

function parseCosmeticLine(line) {
  const idx = line.indexOf('##');
  if (idx < 0) return null;
  const domainPart = line.slice(0, idx).trim();
  const selector = line.slice(idx + 2).trim();
  if (!isSafeCosmeticSelector(selector)) return null;

  if (!domainPart) {
    return { isGeneric: true, selector };
  }

  const rawDomains = domainPart.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
  const includeDomains = rawDomains.filter((d) => !d.startsWith('~') && isValidDnrHostname(d));
  // If rule only has ~domain exclusions (e.g. ~site.com##.ad), skip rather than breaking exempted sites globally
  if (includeDomains.length === 0) return null;
  return { isGeneric: false, domains: includeDomains, selector };
}

function splitNetworkOptions(line) {
  if (line.startsWith('/')) {
    const regexWithOpts = line.match(/^(\/(?:\\.|[^/])+\/)(?:\$(.*))?$/);
    if (regexWithOpts) {
      return {
        pattern: regexWithOpts[1] || line,
        options: regexWithOpts[2] ? regexWithOpts[2].split(',') : []
      };
    }
  }
  const dollar = line.lastIndexOf('$');
  if (dollar > 0) {
    return { pattern: line.slice(0, dollar), options: line.slice(dollar + 1).split(',') };
  }
  return { pattern: line, options: [] };
}

function parseNetworkRule(line, onReject, lookaroundRe, backrefRe) {
  let isAllow = false;
  if (line.startsWith('@@')) {
    isAllow = true;
    line = line.slice(2);
  }

  const { pattern: rawPat, options } = splitNetworkOptions(line);
  const pattern = rawPat.trim();
  if (!pattern || pattern === '||' || pattern === '*') {
    if (onReject) onReject('network:empty-pattern');
    return null;
  }

  const condition = {};
  let action = { type: isAllow ? 'allow' : 'block' };
  let isPureDomain = false;
  let pureDomain = '';

  if (pattern.startsWith('||')) {
    const rawRest = pattern.slice(2);
    if (!rawRest.includes('/') && !rawRest.includes('?') && !rawRest.includes('*')) {
      const candidate = rawRest.replace(/\^.*$/, '').toLowerCase();
      if ((rawRest === candidate || rawRest === `${candidate}^`) && isValidDnrHostname(candidate)) {
        isPureDomain = true;
        pureDomain = candidate;
        condition.requestDomains = [candidate];
      } else {
        condition.urlFilter = pattern;
      }
    } else {
      condition.urlFilter = pattern;
    }
  } else if (pattern.startsWith('|') && pattern.endsWith('|') && pattern.length > 2) {
    condition.urlFilter = pattern.slice(1, -1);
  } else if (pattern.startsWith('/') && pattern.endsWith('/') && pattern.length > 2) {
    const regex = pattern.slice(1, -1);
    if ((lookaroundRe && lookaroundRe.test(regex)) || (backrefRe && backrefRe.test(regex))) {
      if (onReject) onReject('regex:invalid-re2');
      return null;
    }
    if (regex.length > 1000) {
      if (onReject) onReject('regex:too-long');
      return null;
    }
    try {
      new RegExp(regex);
      condition.regexFilter = regex;
    } catch {
      if (onReject) onReject('regex:syntax-error');
      return null;
    }
  } else {
    condition.urlFilter = pattern;
  }

  // Chrome DNR rejects non-ASCII or >1000 char urlFilter/regexFilter
  if (condition.urlFilter && (condition.urlFilter.length > 1000 || /[^\x20-\x7e]/.test(condition.urlFilter))) {
    if (onReject) onReject('urlFilter:invalid');
    return null;
  }
  if (condition.regexFilter && /[^\x20-\x7e]/.test(condition.regexFilter)) {
    if (onReject) onReject('regex:non-ascii');
    return null;
  }

  const resourceTypes = [];
  const excludedResourceTypes = [];
  const requestMethods = [];
  const excludedRequestMethods = [];
  let isImportant = false;
  let isDocument = false;
  let isAll = false;

  for (const rawOpt of options) {
    const trimmed = rawOpt.trim();
    if (!trimmed) continue;

    if (trimmed === 'important') {
      isImportant = true;
    } else if (trimmed === 'third-party' || trimmed === '3p') {
      condition.domainType = 'thirdParty';
    } else if (trimmed === '~third-party' || trimmed === 'first-party' || trimmed === '1p') {
      condition.domainType = 'firstParty';
    } else if (trimmed === 'match-case') {
      condition.isUrlFilterCaseSensitive = true;
    } else if (trimmed === 'all') {
      isAll = true;
    } else if (trimmed === 'document' || trimmed === 'doc') {
      if (!isAllow) {
        if (onReject) onReject('option:document-block');
        return null;
      }
      isDocument = true;
    } else if (trimmed === '~document' || trimmed === '~doc') {
      excludedResourceTypes.push('main_frame');
    } else if (trimmed.startsWith('domain=') || trimmed.startsWith('from=')) {
      const domains = trimmed.slice(trimmed.indexOf('=') + 1).split('|');
      const reqDomains = [];
      const excDomains = [];
      for (const d of domains) {
        const clean = d.startsWith('~') ? d.slice(1).toLowerCase() : d.toLowerCase();
        if (!isValidDnrHostname(clean)) {
          if (onReject) onReject('option:invalid-domain-scope');
          return null;
        }
        if (d.startsWith('~')) excDomains.push(clean);
        else reqDomains.push(clean);
      }
      if (reqDomains.length > 0) condition.initiatorDomains = reqDomains;
      if (excDomains.length > 0) condition.excludedInitiatorDomains = excDomains;
    } else if (trimmed.startsWith('denyallow=')) {
      const vals = trimmed.slice(10).split('|').map((d) => d.trim().toLowerCase()).filter(Boolean);
      if (vals.length === 0 || !vals.every(isValidDnrHostname)) {
        if (onReject) onReject('option:invalid-denyallow');
        return null;
      }
      condition.excludedRequestDomains = vals;
    } else if (trimmed.startsWith('method=')) {
      const vals = trimmed.slice(7).split('|').map((m) => m.trim().toLowerCase()).filter(Boolean);
      if (vals.length === 0) {
        if (onReject) onReject('option:method');
        return null;
      }
      for (const m of vals) {
        if (m.startsWith('~') && DNR_HTTP_METHODS.has(m.slice(1))) excludedRequestMethods.push(m.slice(1));
        else if (DNR_HTTP_METHODS.has(m)) requestMethods.push(m);
        else {
          if (onReject) onReject('option:method');
          return null;
        }
      }
    } else if (trimmed.startsWith('removeparam=')) {
      const param = trimmed.slice(12);
      if (!param || param === '*' || param.startsWith('/') || param.startsWith('~')) {
        if (onReject) onReject('option:removeparam-unsupported');
        return null;
      }
      action = {
        type: 'redirect',
        redirect: {
          transform: {
            queryTransform: {
              removeParams: [param]
            }
          }
        }
      };
    } else if (trimmed.startsWith('redirect=') || trimmed.startsWith('rewrite=')) {
      const target = trimmed.slice(trimmed.indexOf('=') + 1);
      if (target === '1x1.gif' || target === '1x1-transparent.gif' || target === 'abp-resource:1x1-transparent-gif') {
        action = { type: 'redirect', redirect: { extensionPath: '/resources/1x1.gif' } };
      } else if (target === 'noop.js' || target === 'noopjs' || target === 'abp-resource:blank-js') {
        action = { type: 'redirect', redirect: { extensionPath: '/resources/noop.js' } };
      } else {
        if (onReject) onReject('option:redirect-unsupported');
        return null;
      }
    } else if (RESOURCE_MAP[trimmed]) {
      resourceTypes.push(RESOURCE_MAP[trimmed]);
    } else if (trimmed.startsWith('~') && RESOURCE_MAP[trimmed.slice(1)]) {
      excludedResourceTypes.push(RESOURCE_MAP[trimmed.slice(1)]);
    } else {
      // STRICT REJECTION: never strip unrecognized options, which could turn scoped rules into overbroad blocks
      if (onReject) onReject(`option:${trimmed.split('=')[0]}`);
      return null;
    }
  }

  if (isDocument) {
    if (!isPureDomain) {
      if (onReject) onReject('option:document-pattern');
      return null;
    }
    action = { type: 'allowAllRequests' };
    condition.resourceTypes = ['main_frame', 'sub_frame'];
  } else if (resourceTypes.length > 0 && excludedResourceTypes.length > 0) {
    if (onReject) onReject('option:mixed-resource-types');
    return null;
  } else if (isAll) {
    condition.resourceTypes = [...ALL_RESOURCE_TYPES];
  } else if (resourceTypes.length > 0) {
    condition.resourceTypes = [...new Set(resourceTypes)];
  } else if (excludedResourceTypes.length > 0) {
    condition.excludedResourceTypes = [...new Set(excludedResourceTypes)];
  } else if (action.type === 'block') {
    if (isPureDomain) {
      condition.resourceTypes = [...DEFAULT_RESOURCE_TYPES];
    } else {
      condition.excludedResourceTypes = ['main_frame'];
    }
  }

  if (requestMethods.length > 0 && excludedRequestMethods.length > 0) {
    if (onReject) onReject('option:method');
    return null;
  }
  if (requestMethods.length > 0) condition.requestMethods = [...new Set(requestMethods)];
  if (excludedRequestMethods.length > 0) condition.excludedRequestMethods = [...new Set(excludedRequestMethods)];

  if (action.type === 'redirect' && action.redirect?.transform?.queryTransform &&
      !condition.resourceTypes && !condition.excludedResourceTypes) {
    condition.resourceTypes = ['main_frame'];
  }

  if (Object.keys(condition).length === 0) {
    if (onReject) onReject('network:empty-condition');
    return null;
  }

  const priority = isImportant
    ? (isAllow ? 4 : 3)
    : (isAllow ? 2 : 1);

  const isBatchablePureDomain = isPureDomain &&
    action.type === 'block' &&
    !condition.initiatorDomains &&
    !condition.excludedInitiatorDomains &&
    !condition.excludedRequestDomains &&
    !condition.requestMethods &&
    !condition.excludedRequestMethods &&
    !condition.isUrlFilterCaseSensitive;

  return {
    rule: {
      id: 0,
      priority,
      action,
      condition
    },
    isBatchablePureDomain,
    pureDomain
  };
}

if (process.argv[1] && process.argv[1].endsWith('compile-filters.mjs')) {
  compileFilters(rootDir);
}
