/*
 * Trusted Service Worker -> MAIN-world configuration & scriptlet deployer.
 *
 * Replaces page-visible DOM CustomEvents and shared nonces with
 * chrome.scripting.executeScript({ world: 'MAIN', injectImmediately: true, func, args }).
 * Website JavaScript cannot observe, hijack, forge, or replay configuration args.
 */
import type { Settings } from '../../types/schemas.js';
import { STORAGE_KEYS } from '../../core/storage/schema.js';
import { isSitePaused } from '../../core/storage/settings.js';
import { normalizeHostname, getDomainCandidates } from '../../core/domain/normalize.js';
import { isRecord, LIMITS } from '../../core/validation/schemas.js';
import { dispatchCache, createDispatchKey } from '../../core/cosmetic-engine/cache.js';
import { validateScriptlet } from '../../core/scriptlet-engine/validate.js';
import staticScriptletDispatch from '../../data/scriptlets/dispatch.json';
import { applyScriptletsMainWorld, type MainWorldScriptletEntry } from '../../content/scriptlet-dispatch.js';
import { applyFpShieldsMainWorld, type FpShieldFlags } from '../../content/fp-shields.js';

const RECENT_DOCS_MAX = 256;
const recentDocumentIds = new Set<string>();

function markAndCheckDocumentDeployed(documentId?: string): boolean {
  if (typeof documentId !== 'string' || documentId.length === 0) return false;
  if (recentDocumentIds.has(documentId)) return true;
  if (recentDocumentIds.size >= RECENT_DOCS_MAX) {
    const oldest = recentDocumentIds.values().next().value;
    if (oldest !== undefined) recentDocumentIds.delete(oldest);
  }
  recentDocumentIds.add(documentId);
  return false;
}

export function resetMainWorldBridgeForTesting(): void {
  recentDocumentIds.clear();
}

function collectValidatedScriptlets(
  candidates: string[],
  dynamicMap: Record<string, unknown>,
  staticMap: Record<string, unknown>
): MainWorldScriptletEntry[] {
  const seen = new Set<string>();
  const entries: MainWorldScriptletEntry[] = [];
  for (const candidate of candidates) {
    for (const list of [dynamicMap[candidate], staticMap[candidate]]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!isRecord(item) || typeof item['name'] !== 'string') continue;
        const name = item['name'];
        const rawArgs = Array.isArray(item['args']) ? (item['args'] as (string | number)[]) : [];
        const checked = validateScriptlet(name, rawArgs);
        if (!checked.ok) continue;
        const key = `${name}:${JSON.stringify(rawArgs)}`;
        if (!seen.has(key)) {
          seen.add(key);
          entries.push({ name, args: rawArgs });
        }
      }
    }
  }
  return entries.slice(0, LIMITS.dispatchEntriesPerHost);
}

/** Resolves and validates scriptlet entries for a verified host without DOM exposure. */
export async function resolveDispatchEntriesForHost(
  host: string,
  settings: Settings
): Promise<MainWorldScriptletEntry[]> {
  const normalized = normalizeHostname(host);
  if (normalized.length === 0) return [];
  const paused = isSitePaused(settings, normalized);
  if (!settings.masterEnabled || !settings.modules.ads || paused) return [];

  const cacheKey = createDispatchKey(normalized, settings.modules.ads, paused);
  const cached = dispatchCache.get(cacheKey);
  if (cached !== undefined) {
    return cached.entries;
  }

  const result = await chrome.storage?.local?.get?.(STORAGE_KEYS.pack).catch(() => ({})) ?? {};
  const pack = (result as Record<string, unknown>)[STORAGE_KEYS.pack];
  const staticMap = isRecord(staticScriptletDispatch) ? staticScriptletDispatch : {};
  const dynamicMap = isRecord(pack) && isRecord(pack['scriptletDispatch']) ? pack['scriptletDispatch'] : {};
  const entries = collectValidatedScriptlets([...getDomainCandidates(normalized), '(generic)'], dynamicMap, staticMap);
  dispatchCache.set(cacheKey, { entries });
  return entries;
}

/** Resolves validated FP shield booleans for a verified host. */
export function resolveFpShieldsForHost(host: string, settings: Settings): FpShieldFlags | null {
  const normalized = normalizeHostname(host);
  if (normalized.length === 0) return null;
  if (!settings.masterEnabled || !settings.modules.fingerprintShields || isSitePaused(settings, normalized)) {
    return null;
  }
  const active: FpShieldFlags = {
    canvas: settings.fpShields.canvas === true,
    webgl: settings.fpShields.webgl === true,
    navigator: settings.fpShields.navigator === true,
    screen: settings.fpShields.screen === true,
    timing: settings.fpShields.timing === true
  };
  return Object.values(active).some(Boolean) ? active : null;
}

export interface DeployMainWorldInput {
  tabId: number;
  frameId: number;
  url: string;
  settings: Settings;
  documentId?: string;
}

export interface DeployMainWorldOutcome {
  scriptletsInjected: number;
  fpApplied: boolean;
  skipped?: string;
}

/**
 * Injects validated scriptlets and FP shields directly into the frame's MAIN world
 * using chrome.scripting.executeScript (isolated from website JS interception/forgery).
 */
export async function deployMainWorldForFrame(input: DeployMainWorldInput): Promise<DeployMainWorldOutcome> {
  const { tabId, frameId, url, settings, documentId } = input;
  if (!Number.isInteger(tabId) || tabId < 0 || !Number.isInteger(frameId) || frameId < 0) {
    return { scriptletsInjected: 0, fpApplied: false, skipped: 'invalid-target' };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { scriptletsInjected: 0, fpApplied: false, skipped: 'invalid-url' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { scriptletsInjected: 0, fpApplied: false, skipped: 'non-http' };
  }

  const host = normalizeHostname(parsed.hostname);
  if (host.length === 0 || !settings.masterEnabled || isSitePaused(settings, host)) {
    return { scriptletsInjected: 0, fpApplied: false, skipped: 'inactive-or-paused' };
  }

  if (markAndCheckDocumentDeployed(documentId)) {
    return { scriptletsInjected: 0, fpApplied: false, skipped: 'already-deployed-doc' };
  }

  if (typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    return { scriptletsInjected: 0, fpApplied: false, skipped: 'scripting-unavailable' };
  }

  const entries = await resolveDispatchEntriesForHost(host, settings);
  const fpFlags = resolveFpShieldsForHost(host, settings);
  let scriptletsInjected = 0;
  let fpApplied = false;

  if (entries.length > 0) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        world: 'MAIN',
        injectImmediately: true,
        func: applyScriptletsMainWorld,
        args: [entries]
      });
      scriptletsInjected = entries.length;
    } catch {
      // Frame navigated away, closed, or restricted during commit: non-fatal
    }
  }

  if (fpFlags !== null) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        world: 'MAIN',
        injectImmediately: true,
        func: applyFpShieldsMainWorld,
        args: [fpFlags]
      });
      fpApplied = true;
    } catch {
      // Frame navigated away, closed, or restricted during commit: non-fatal
    }
  }

  return { scriptletsInjected, fpApplied };
}
