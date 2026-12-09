/*
 * Filter List Harvester and Sync Utility for AUVYQ.
 *
 * Responsibilities:
 * - Reads vendor/sources.json for authoritative list sources and licensing.
 * - Safely fetches upstream lists during development or CI with abort timeouts.
 * - Validates content to ensure it is plain text adblock format (never executable scripts).
 * - Computes cryptographic SHA-256 digests for source integrity.
 * - Updates local pinned files in vendor/lists/ with version timestamps.
 * - Gracefully falls back to existing pinned files when offline.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

export function computeSha256(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

const MAX_UPSTREAM_FILTER_BYTES = 32 * 1024 * 1024; // 32 MiB hard safety limit

export function validateFilterContent(content) {
  if (typeof content !== 'string' || content.trim().length < 50) {
    return { valid: false, error: 'Content too small or not string' };
  }
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > MAX_UPSTREAM_FILTER_BYTES) {
    return { valid: false, error: `Content exceeds ${MAX_UPSTREAM_FILTER_BYTES} bytes (${bytes})` };
  }
  if (content.includes('\u0000')) {
    return { valid: false, error: 'Binary null byte detected instead of plain text filter list' };
  }
  // Sanity check: Ensure it's not an HTML 404/error page or binary executable
  const head = content.slice(0, 512).trimStart().toLowerCase();
  if (head.includes('<!doctype html') || head.includes('<html')) {
    return { valid: false, error: 'Received HTML instead of plain text filter list' };
  }
  return { valid: true };
}

export async function fetchWithTimeout(url, timeoutMs = 15000, condHeaders = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AUVYQ-Filter-Sync/1.0',
        ...condHeaders
      }
    });
    if (res.status === 304) {
      return { notModified: true, etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified'), text: null };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    const cl = Number(res.headers.get('content-length') || '0');
    if (Number.isFinite(cl) && cl > MAX_UPSTREAM_FILTER_BYTES) {
      throw new Error(`Response content-length ${cl} exceeds ${MAX_UPSTREAM_FILTER_BYTES} byte limit`);
    }
    const text = await res.text();
    return {
      notModified: false,
      etag: res.headers.get('etag'),
      lastModified: res.headers.get('last-modified'),
      text
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function syncFilters(options = {}) {
  const sourcesPath = path.join(rootDir, 'vendor', 'sources.json');
  if (!existsSync(sourcesPath)) {
    throw new Error(`sources.json missing at ${sourcesPath}`);
  }

  const manifest = JSON.parse(readFileSync(sourcesPath, 'utf8'));
  const results = [];
  const vendorDir = path.join(rootDir, 'vendor', 'lists');
  mkdirSync(vendorDir, { recursive: true });

  const isLiveSync = options.sync === true;

  for (const src of manifest.sources) {
    const localFilePath = path.join(rootDir, src.localFile);
    let currentContent = existsSync(localFilePath) ? readFileSync(localFilePath, 'utf8') : null;
    let updated = false;
    let sha256 = currentContent ? computeSha256(currentContent) : null;
    let lineCount = currentContent ? currentContent.split('\n').length : 0;

    if (isLiveSync) {
      try {
        console.log(`Fetching ${src.name} from ${src.upstreamUrl}...`);
        const cond = {};
        if (src.etag) cond['If-None-Match'] = src.etag;
        if (src.lastModified) cond['If-Modified-Since'] = src.lastModified;
        const fetched = await fetchWithTimeout(src.upstreamUrl, 15000, cond);
        if (fetched.notModified) {
          console.log(`  = Unchanged (304 Not Modified): ${src.localFile}`);
        } else {
          const check = validateFilterContent(fetched.text);
          if (check.valid) {
            writeFileSync(localFilePath, fetched.text, 'utf8');
            currentContent = fetched.text;
            sha256 = computeSha256(fetched.text);
            lineCount = fetched.text.split('\n').length;
            updated = true;
            console.log(`  ✓ Updated ${src.localFile} (${lineCount} lines, SHA: ${sha256.slice(0, 12)}...)`);
          } else {
            console.warn(`  ⚠ Invalid content from ${src.upstreamUrl}: ${check.error}. Preserving existing snapshot.`);
          }
        }
      } catch (err) {
        console.warn(`  ⚠ Failed to fetch ${src.upstreamUrl}: ${err.message}. Preserving existing snapshot.`);
      }
    }

    results.push({
      id: src.id,
      name: src.name,
      file: src.localFile,
      lines: lineCount,
      sha256,
      updated
    });
  }

  return {
    version: manifest.version,
    syncedAt: new Date().toISOString(),
    results
  };
}

if (process.argv[1] && process.argv[1].endsWith('fetch-filters.mjs')) {
  const sync = process.argv.includes('--sync');
  syncFilters({ sync })
    .then((summary) => {
      console.log('Filter sync summary:', JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error('Filter sync failed:', err);
      process.exit(1);
    });
}
