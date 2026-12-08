/*
 * AUVYQ RPC handler registry.
 * Composes validated domain handlers for background message dispatch.
 */
import type { RpcHandler } from '../../types/messages.js';
import type { createStatsService } from '../../core/stats/snapshot.js';
import { createPrivacyHandlers, senderTabHost, classifyCookieCategory } from './handlers-privacy.js';
import { createFilterHandlers } from './handlers-filters.js';
import { createSecurityHandlers } from './handlers-security.js';
import { createSystemHandlers } from './handlers-system.js';

export interface RpcContext {
  stats: ReturnType<typeof createStatsService>;
}

export { senderTabHost, classifyCookieCategory };

/** Creates the unified RPC handler table for the background service worker. */
export function createRpcHandlers(ctx: RpcContext): Record<string, RpcHandler> {
  const { stats } = ctx;
  return {
    ...createPrivacyHandlers(stats),
    ...createFilterHandlers(stats),
    ...createSecurityHandlers(stats),
    ...createSystemHandlers(stats)
  };
}
