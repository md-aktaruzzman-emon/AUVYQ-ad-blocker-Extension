/*
 * RPC layer. Malformed messages are rejected safely with a structured error.
 * Every response carries the original requestId.
 */
import { validateRpcEnvelope, LIMITS, isRecord } from '../../core/validation/schemas.js';
import type { RpcHandler } from '../../types/messages.js';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('rpc');
const HANDLER_TIMEOUT_MS = 60000;

export const CONTENT_SCRIPT_ALLOWED_TYPES = new Set([
  'GET_COSMETIC',
  'GET_DISPATCH',
  'GET_FP_SHIELDS',
  'GET_CONSENT_CONFIG',
  'REPORT_COSMETIC',
  'CHECK_LOGIN_FORMS',
  'GET_TAB_STATE',
  'OPEN_THREAT_INTERSTITIAL',
  'ADD_CUSTOM_RULE'
]);

export const PRIVILEGED_MESSAGE_TYPES = new Set([
  'SET_SETTINGS',
  'SET_SITE_PAUSED',
  'CLEAR_AUVYQ_DATA',
  'EXPORT_BACKUP',
  'IMPORT_BACKUP',
  'CHECK_UPDATES',
  'REMOVE_COOKIES',
  'SET_ONBOARDING_DONE',
  'GET_COOKIE_REPORT',
  'GET_THREAT_LOG',
  'GET_STATS_HISTORY',
  'GET_SETTINGS',
  'GET_SNAPSHOT',
  'GET_SITE_STATS',
  'GET_SITE_REPORT',
  'GET_PRIVACY_REPORT',
  'SWEEP_COOKIES',
  'GET_DIAGNOSTICS',
  'GET_UPDATE_STATE',
  'THREAT_ACTION',
  'REPORT_FALSE_POSITIVE',
  'GET_CUSTOM_RULES',
  'UPDATE_CUSTOM_RULE',
  'DELETE_CUSTOM_RULE',
  'IMPORT_CUSTOM_RULES',
  'EXPORT_CUSTOM_RULES',
  'START_ELEMENT_PICKER',
  'GET_AI_STATUS',
  'ANALYZE_URL_INTELLIGENCE',
  'GET_AI_EXPLANATION',
  'GET_AI_PRIVACY_ADVICE',
  'GET_AI_INTELLIGENCE_OVERVIEW'
]);

export function isPrivilegedSender(sender: chrome.runtime.MessageSender): boolean {
  if (typeof chrome === 'undefined' || !chrome.runtime?.id) {
    return true; // Test environments without chrome runtime
  }
  if (!sender || sender.id !== chrome.runtime.id) return false;
  const extOrigin = chrome.runtime.getURL('');
  const extOriginNoSlash = extOrigin.replace(/\/$/, '');

  // 1. If tab is present, the message originates from a tab context (e.g. content script or extension page tab).
  // Content scripts running in web pages will have sender.tab.url pointing to a web URL.
  // Both tab.url and sender.url (if defined) must strictly belong to this extension's origin.
  if (sender.tab !== undefined) {
    const tabUrl = sender.tab.url;
    if (typeof tabUrl !== 'string' || !tabUrl.startsWith(extOrigin)) {
      return false;
    }
    if (typeof sender.url === 'string' && !sender.url.startsWith(extOrigin)) {
      return false;
    }
    return true;
  }

  // 2. Direct sender URL is present (e.g. extension popup, offscreen document, devtools, background).
  if (typeof sender.url === 'string') {
    return sender.url.startsWith(extOrigin);
  }

  // 3. Check sender origin matching extension origin
  if (typeof sender.origin === 'string') {
    return sender.origin === extOriginNoSlash || sender.origin.startsWith(extOrigin);
  }

  // 4. Sender matching extension ID with no verifiable extension origin (fail closed)
  return false;
}

export interface RpcRouter {
  handle(raw: unknown, sender: chrome.runtime.MessageSender): Promise<{ requestId: string; success: boolean; data?: unknown; error?: string }>;
}

export function createRpcRouter(handlers: Record<string, RpcHandler>): RpcRouter {
  async function handle(raw: unknown, sender: chrome.runtime.MessageSender) {
    const envelope = validateRpcEnvelope(raw);
    if (!envelope.ok) {
      return { requestId: '', success: false, error: envelope.error };
    }
    const { requestId, type } = envelope.value;
    const handler = handlers[type];
    if (handler === undefined) {
      return { requestId, success: false, error: `unknown message type: ${type}` };
    }

    // Privilege guard: Deny by default.
    // Unprivileged senders (e.g. content scripts in web pages) can ONLY access explicitly allowlisted types.
    if (!isPrivilegedSender(sender) && !CONTENT_SCRIPT_ALLOWED_TYPES.has(type)) {
      log.warn(`unauthorized RPC attempt for ${type} from ${sender.url ?? 'unknown'}`);
      return { requestId, success: false, error: 'unauthorized: privileged message type' };
    }

    // Payload size guard (defense against resource exhaustion from compromised contexts).
    if (envelope.value.payload !== undefined) {
      try {
        const size = JSON.stringify(envelope.value.payload).length;
        if (size > LIMITS.rpcPayloadChars) {
          return { requestId, success: false, error: 'payload too large' };
        }
      } catch {
        return { requestId, success: false, error: 'payload not serializable' };
      }
    }

    try {
      const result = await Promise.race([
        Promise.resolve(handler(envelope.value.payload, sender)),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('handler timeout')), HANDLER_TIMEOUT_MS))
      ]);
      return { requestId, success: true, data: result };
    } catch (error) {
      log.warn(`handler ${type} failed`, error instanceof Error ? error.message : String(error));
      return { requestId, success: false, error: error instanceof Error ? error.message : 'handler error' };
    }
  }

  return { handle };
}

/** Bridges the router onto chrome.runtime.onMessage (async sendResponse pattern). */
export function registerRpcListener(router: RpcRouter): void {
  chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
    // If message is explicitly targeted to offscreen document, ignore it so offscreen handler responds
    if (isRecord(raw) && raw['target'] === 'offscreen') {
      return false;
    }
    void router.handle(raw, sender).then((response) => {
      try {
        sendResponse(response);
      } catch {
        // Channel closed (popup closed, tab navigated) — nothing to do.
      }
    });
    return true; // keep the message channel open for the async response
  });
}

export class RpcError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RpcError';
  }
}

/** Client helper for UI/content contexts. */
export async function sendRpc(type: string, payload?: unknown): Promise<unknown> {
  const message = {
    v: 1,
    type,
    requestId: (globalThis.crypto?.randomUUID?.() ?? `req-${Date.now()}-${Math.random()}`).slice(0, 64),
    payload
  };
  const response = await chrome.runtime.sendMessage(message) as { success?: boolean; data?: unknown; error?: string } | undefined;
  if (response === undefined) throw new RpcError('no response from background');
  if (response.success !== true) throw new RpcError(response.error ?? 'rpc failed');
  return response.data;
}
