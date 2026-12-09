/*
 * Resource validator for AUVYQ.
 * Verifies all bundled static assets, brand SVG/PNG files, rules, and scripts exist.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const REQUIRED_FILES = [
  'manifest.json',
  'offscreen.html',
  'sw.js',
  'offscreen.js',
  'assets/logo.svg',
  'assets/logo-light.svg',
  'assets/logo-dark.svg',
  'assets/logo-mono.svg',
  'assets/wordmark.svg',
  'assets/icon16.png',
  'assets/icon32.png',
  'assets/icon48.png',
  'assets/icon128.png',
  'content/cosmetic-injector.js',
  'content/scriptlet-dispatch.js',
  'content/fp-shields.js',
  'content/warning-banner.js',
  'content/consent-assistant.js',
  'content/element-picker.js',
  'ui/tokens.css',
  'ui/motion.css',
  'ui/motion.js',
  'ui/popup/popup.html',
  'ui/popup/popup.js',
  'ui/popup/popup.css',
  'ui/dashboard/dashboard.html',
  'ui/dashboard/dashboard.js',
  'ui/dashboard/dashboard.css',
  'ui/dashboard/shared.js',
  'ui/dashboard/panels/activity-rules.js',
  'ui/dashboard/panels/threats-cookies.js',
  'ui/dashboard/panels/ai-intelligence.js',
  'ui/site-report/report.html',
  'ui/site-report/report.js',
  'ui/site-report/report.css',
  'ui/onboarding/onboarding.html',
  'ui/onboarding/onboarding.js',
  'ui/onboarding/onboarding.css',
  'ui/threat-warning/warning.html',
  'ui/threat-warning/warning.js',
  'ui/threat-warning/warning.css',
  'resources/1x1.gif',
  'resources/noop.js',
  'rules/main.json',
  'rules/annoyances.json',
  'rules/ads-trackers.json',
  'rules/telemetry.json',
  'rules/telemetry-2.json',
  'rules/easylist.json',
  'rules/easylist-extra.json',
  'rules/easyprivacy.json',
  'rules/easyprivacy-extra.json',
  'rules/easyprivacy-extra2.json',
  'data/cosmetic/generic.css',
  'data/cosmetic/generic.json',
  'data/cosmetic/specific.json',
  'data/cosmetic/exceptions.json',
  'data/cosmetic/generichide.json',
  'data/scriptlets/dispatch.json',
  'licenses/EASYLIST-LICENSE.txt',
  'licenses/EASYPRIVACY-LICENSE.txt',
  'licenses/PETER-LOWE-LICENSE.txt',
  'licenses/UBLOCK-LICENSE.txt',
  'licenses/HAGEZI-LICENSE.txt',
  'data/tracking-params.json',
  'data/default-filters.txt',
  'data/filter-metadata.json',
  'data/malicious-domains.json',
  'data/scriptlet-map.json',
  'data/top-domains.json',
  'data/cookie-classification.json',
  '_locales/en/messages.json'
];

const MAX_DIST_FILE_BYTES = 1024 * 1024; // 1 MiB ceiling per shipped file
const FORBIDDEN_DIST_PREFIXES = ['data/ml', 'assets/banner.png', 'assets/banner.svg'];

function walkFiles(dir, baseDir = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, baseDir));
    } else {
      out.push({ full, rel: path.relative(baseDir, full).replace(/\\/g, '/') });
    }
  }
  return out;
}

export function validateResources(targetDir) {
  for (const relPath of REQUIRED_FILES) {
    const fullPath = path.join(targetDir, relPath);
    if (!existsSync(fullPath)) {
      throw new Error(`Required file missing: ${relPath} (expected at ${fullPath})`);
    }
    const stat = statSync(fullPath);
    if (stat.size === 0 && !relPath.endsWith('noop.js')) {
      throw new Error(`Required file is empty: ${relPath}`);
    }
  }

  // Enforce lean production bundle hygiene when inspecting a dist/ directory.
  if (path.basename(path.resolve(targetDir)) === 'dist') {
    if (existsSync(path.join(targetDir, 'data', 'ml'))) {
      throw new Error('Forbidden offline ML directory data/ml found inside dist/');
    }
    for (const file of walkFiles(targetDir)) {
      if (FORBIDDEN_DIST_PREFIXES.some((prefix) => file.rel === prefix || file.rel.startsWith(`${prefix}/`))) {
        throw new Error(`Forbidden non-runtime asset in dist/: ${file.rel}`);
      }
      if (file.rel.endsWith('.local.json')) {
        throw new Error(`Forbidden local artifact in dist/: ${file.rel}`);
      }
      const stat = statSync(file.full);
      if (stat.size > MAX_DIST_FILE_BYTES) {
        throw new Error(`Asset in dist/ exceeds maximum 1 MiB size limit (${stat.size} bytes): ${file.rel}`);
      }
    }
  }

  return true;
}

if (process.argv[1] && process.argv[1].endsWith('validate-resources.mjs')) {
  const dir = process.argv[2] || (existsSync(path.join(process.cwd(), 'dist', 'manifest.json')) ? path.join(process.cwd(), 'dist') : process.cwd());
  validateResources(dir);
  console.log('Resource validation passed.');
}
