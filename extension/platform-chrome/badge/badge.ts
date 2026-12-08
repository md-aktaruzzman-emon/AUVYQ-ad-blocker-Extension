/*
 * AUVYQ browser action badge & tooltip status manager.
 */
import type { Settings, RiskResult } from '../../types/schemas.js';

export async function updateBadge(settings: Settings, threat?: RiskResult, tabId?: number): Promise<void> {
  try {
    if (!chrome.action?.setBadgeText) return;
    const scope = typeof tabId === 'number' && tabId >= 0 ? { tabId } : {};

    if (!settings.masterEnabled) {
      await chrome.action.setBadgeText({ text: '×' });
      await chrome.action.setBadgeBackgroundColor({ color: '#77738F' });
      await chrome.action.setTitle({ title: 'AUVYQ — Protection disabled' });
      return;
    }

    if (threat !== undefined && (threat.severity === 'high' || threat.severity === 'malicious')) {
      await chrome.action.setBadgeText({ text: '!', ...scope });
      await chrome.action.setBadgeBackgroundColor({ color: '#EF4444', ...scope });
      await chrome.action.setTitle({ title: 'AUVYQ — Threat detected', ...scope });
      return;
    }

    await chrome.action.setBadgeText({ text: '', ...scope });
    await chrome.action.setBadgeBackgroundColor({ color: '#10B981', ...scope });
    await chrome.action.setTitle({ title: 'AUVYQ — Protected', ...scope });
  } catch {
    // non-fatal in mock/test contexts
  }
}
