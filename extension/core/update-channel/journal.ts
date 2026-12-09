/*
 * Update transaction journal and IndexedDB/storage staging helpers.
 *
 * Chrome guarantees atomicity per DNR API call, NOT across DNR + IndexedDB +
 * chrome.storage.local. This journal records state transitions so interrupted
 * activations can be reconciled safely on service-worker startup.
 */
import { STORAGE_KEYS } from '../storage/schema.js';
import { getIdb } from '../storage/idb.js';

export type UpdateLifecycleState =
  | 'IDLE'
  | 'CHECKING'
  | 'DOWNLOADING'
  | 'VERIFYING'
  | 'VALIDATING'
  | 'STAGING'
  | 'ACTIVATING'
  | 'COMMITTED';

export type UpdateFailureCategory =
  | 'NETWORK_ERROR'
  | 'SIGNATURE_REJECTED'
  | 'EXPIRED_METADATA'
  | 'ROLLBACK_REJECTED'
  | 'HASH_MISMATCH'
  | 'SIZE_MISMATCH'
  | 'INVALID_SCHEMA'
  | 'QUOTA_EXCEEDED'
  | 'ACTIVATION_FAILED'
  | 'RECOVERY_PENDING'
  | 'NOT_CONFIGURED';

export interface UpdateTransactionJournal {
  state: UpdateLifecycleState;
  stagingGenerationId: string | null;
  activeGenerationId: string | null;
  lastGoodGenerationId: string | null;
  failureCategory: UpdateFailureCategory | null;
  lastError: string | null;
  artifactHashes: Record<string, string>;
  updatedAt: number;
}

export function defaultTransactionJournal(): UpdateTransactionJournal {
  return {
    state: 'IDLE',
    stagingGenerationId: null,
    activeGenerationId: 'bundled-baseline',
    lastGoodGenerationId: 'bundled-baseline',
    failureCategory: null,
    lastError: null,
    artifactHashes: {},
    updatedAt: 0
  };
}

export async function loadTransactionJournal(): Promise<UpdateTransactionJournal> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return defaultTransactionJournal();
  }
  try {
    const res = await chrome.storage.local.get(STORAGE_KEYS.updateJournal);
    const raw = res[STORAGE_KEYS.updateJournal];
    if (raw && typeof raw === 'object' && 'state' in raw) {
      return raw as UpdateTransactionJournal;
    }
  } catch {
    // fallback to default
  }
  return defaultTransactionJournal();
}

export async function saveTransactionJournal(journal: UpdateTransactionJournal): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  await chrome.storage.local.set({
    [STORAGE_KEYS.updateJournal]: { ...journal, updatedAt: Date.now() }
  });
}

/** Stages an opaque validated candidate payload in IndexedDB when available. */
export async function stageCandidateInIdb(generationId: string, payload: unknown): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return false;
  try {
    const idb = await getIdb();
    await idb.put('kv', `update:staged:${generationId}`, payload);
    return true;
  } catch {
    return false;
  }
}

export async function readStagedFromIdb<T>(generationId: string): Promise<T | undefined> {
  if (typeof indexedDB === 'undefined') return undefined;
  try {
    const idb = await getIdb();
    return await idb.get<T>('kv', `update:staged:${generationId}`);
  } catch {
    return undefined;
  }
}

export async function clearStagedFromIdb(generationId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const idb = await getIdb();
    await idb.delete('kv', `update:staged:${generationId}`);
  } catch {
    // non-fatal
  }
}
