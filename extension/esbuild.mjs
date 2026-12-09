/*
 * AUVYQ build pipeline:
 *   clean dist -> generate brand assets (icons, gif) -> bundle TS entries -> copy static assets -> validate
 * Output: dist/ (load as an unpacked extension in Chrome).
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mkdir, cp, rm, access } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import * as esbuild from 'esbuild';
import { generateIcons } from './tools/gen-icons.mjs';
import { writeNoopGif } from './tools/gen-gif.mjs';
import { compileFilters } from './tools/compile-filters.mjs';
import { validateManifest } from './tools/validate-manifest.mjs';
import { validateResources } from './tools/validate-resources.mjs';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(rootDir, 'dist');

const STATIC_ASSETS = [
  'manifest.json',
  'offscreen.html',
  'content',
  'ui',
  'resources',
  'rules',
  'licenses',
  '_locales'
];

const RUNTIME_ASSETS = [
  'assets/icon16.png',
  'assets/icon32.png',
  'assets/icon48.png',
  'assets/icon128.png',
  'assets/logo.svg',
  'assets/logo-light.svg',
  'assets/logo-dark.svg',
  'assets/logo-mono.svg',
  'assets/wordmark.svg'
];

const RUNTIME_DATA = [
  'data/cosmetic',
  'data/scriptlets',
  'data/cookie-classification.json',
  'data/default-filters.txt',
  'data/filter-metadata.json',
  'data/malicious-domains.json',
  'data/scriptlet-map.json',
  'data/top-domains.json',
  'data/tracking-params.json'
];

async function exists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function copyStatic() {
  for (const entry of [...STATIC_ASSETS, ...RUNTIME_ASSETS, ...RUNTIME_DATA]) {
    const src = path.join(rootDir, entry);
    if (!(await exists(src))) throw new Error(`Required static asset missing: ${entry}`);
    await cp(src, path.join(distDir, entry), { recursive: true });
  }
}

function stampDistVersions(version) {
  for (const relHtml of ['ui/popup/popup.html', 'ui/dashboard/dashboard.html']) {
    const filePath = path.join(distDir, relHtml);
    const html = readFileSync(filePath, 'utf8');
    const stamped = html.replace(
      /(<[^>]*data-version-template="([^"]+)"[^>]*>)([^<]*)(<\/[^>]+>)/g,
      (_match, openTag, template, _inner, closeTag) => `${openTag}${template.replaceAll('{version}', version)}${closeTag}`
    );
    writeFileSync(filePath, stamped, 'utf8');
  }
}

async function buildOnce() {
  if (process.env.NODE_ENV === 'production') {
    const channelContent = readFileSync(path.join(rootDir, 'core', 'update-channel', 'channel.ts'), 'utf8');
    // Ensure that no private signing key material ('d' parameter or 'sign' operation) is bundled in production
    if (channelContent.includes('"d":') || channelContent.includes("'d':") || channelContent.includes("'sign'")) {
      throw new Error('SECURITY: Production build rejected because private signing key material was detected in channel.ts');
    }
  }

  await rm(distDir, { recursive: true, force: true });
  await mkdir(distDir, { recursive: true });

  // 1. Build-time filter compiler: compile EasyList, EasyPrivacy, annoyances & scriptlets
  compileFilters(rootDir);

  // 2. Brand assets are generated from the authoritative geometry before copying.
  await generateIcons(rootDir);
  await writeNoopGif(path.join(rootDir, 'resources'));

  await esbuild.build({
    entryPoints: [path.join(rootDir, 'sw.ts'), path.join(rootDir, 'offscreen.ts')],
    outdir: distDir,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['chrome120'],
    sourcemap: false,
    legalComments: 'none',
    logLevel: 'info'
  });

  await copyStatic();
  const manifestData = JSON.parse(readFileSync(path.join(distDir, 'manifest.json'), 'utf8'));
  stampDistVersions(manifestData.version);
  if (process.argv.includes('--dev')) {
    const manifestPath = path.join(distDir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (Array.isArray(manifest.permissions) && !manifest.permissions.includes('declarativeNetRequestFeedback')) {
      manifest.permissions.push('declarativeNetRequestFeedback');
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    }
  }
  validateManifest(distDir);
  validateResources(distDir);
  console.log('AUVYQ build complete: dist/');
}

const watch = process.argv.includes('--watch');
if (watch) {
  const ctx = await esbuild.context({});
  void ctx;
  // Rebuild loop: run buildOnce on change of any source tree.
  const { watch: fsWatch } = await import('node:fs');
  const dirs = ['core', 'platform-chrome', 'ui', 'content', 'assets', 'rules', 'data', '_locales'];
  for (const dir of dirs) fsWatch(path.join(rootDir, dir), { recursive: true }, () => {
    buildOnce().catch((err) => console.error('rebuild failed:', err.message));
  });
  await buildOnce();
  console.log('watching for changes...');
} else {
  await buildOnce();
}
