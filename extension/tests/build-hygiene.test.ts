import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateManifest } from '../tools/validate-manifest.mjs';
import { validateResources } from '../tools/validate-resources.mjs';

const EXT_ROOT = path.resolve(__dirname, '..');
const tempDirs: string[] = [];

function makeTempDistFixture(): string {
  const base = mkdtempSync(path.join(os.tmpdir(), 'auvyq-phase-a-'));
  tempDirs.push(base);
  const fakeDist = path.join(base, 'dist');
  mkdirSync(fakeDist, { recursive: true });
  return fakeDist;
}

function populateMinimalDist(distDir: string, version = '0.4.0'): void {
  const copy = (rel: string) => {
    const src = path.join(EXT_ROOT, rel);
    const dst = path.join(distDir, rel);
    mkdirSync(path.dirname(dst), { recursive: true });
    cpSync(src, dst, { recursive: true });
  };
  copy('manifest.json');
  copy('offscreen.html');
  copy('_locales');
  copy('content');
  copy('resources');
  copy('rules');
  copy('licenses');
  copy('ui');
  for (const file of [
    'assets/logo.svg',
    'assets/logo-light.svg',
    'assets/logo-dark.svg',
    'assets/logo-mono.svg',
    'assets/wordmark.svg',
    'assets/icon16.png',
    'assets/icon32.png',
    'assets/icon48.png',
    'assets/icon128.png'
  ]) {
    copy(file);
  }
  for (const file of [
    'data/cosmetic/generic.css',
    'data/cosmetic/generic.json',
    'data/cosmetic/specific.json',
    'data/cosmetic/exceptions.json',
    'data/cosmetic/generichide.json',
    'data/scriptlets/dispatch.json',
    'data/tracking-params.json',
    'data/default-filters.txt',
    'data/filter-metadata.json',
    'data/malicious-domains.json',
    'data/scriptlet-map.json',
    'data/top-domains.json',
    'data/cookie-classification.json'
  ]) {
    copy(file);
  }
  writeFileSync(path.join(distDir, 'sw.js'), '// stub\n', 'utf8');
  writeFileSync(path.join(distDir, 'offscreen.js'), '// stub\n', 'utf8');
  const popupPath = path.join(distDir, 'ui/popup/popup.html');
  const dashPath = path.join(distDir, 'ui/dashboard/dashboard.html');
  writeFileSync(
    popupPath,
    readFileSync(popupPath, 'utf8').replace(
      /(<[^>]*data-version-template="v\{version\}"[^>]*>)([^<]*)(<\/[^>]+>)/g,
      `$1v${version}$3`
    ),
    'utf8'
  );
  writeFileSync(
    dashPath,
    readFileSync(dashPath, 'utf8')
      .replace(/(<[^>]*data-version-template="v\{version\}"[^>]*>)([^<]*)(<\/[^>]+>)/g, `$1v${version}$3`)
      .replace(/(<[^>]*data-version-template="Version \{version\} — Manifest V3, local-first\."[^>]*>)([^<]*)(<\/[^>]+>)/g, `$1Version ${version} — Manifest V3, local-first.$3`),
    'utf8'
  );
}

describe('Phase A — Lean Build Packaging, Version Consistency & Asset Hygiene', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps package.json and manifest.json versions identical and removes stale UI version flashes', () => {
    const manifest = JSON.parse(readFileSync(path.join(EXT_ROOT, 'manifest.json'), 'utf8')) as { version: string };
    const pkg = JSON.parse(readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8')) as { version: string };
    expect(pkg.version).toBe(manifest.version);

    const popupHtml = readFileSync(path.join(EXT_ROOT, 'ui/popup/popup.html'), 'utf8');
    const dashboardHtml = readFileSync(path.join(EXT_ROOT, 'ui/dashboard/dashboard.html'), 'utf8');
    expect(popupHtml).not.toMatch(/v0\.3\.\d/);
    expect(popupHtml).toContain('data-version-template="v{version}"');
    expect(dashboardHtml).toContain('data-version-template="v{version}"');
    expect(dashboardHtml).not.toMatch(/>v0\.\d+\.\d+</);
  });

  it('rejects excluded offline ML datasets and banners in production dist validation', () => {
    const cleanDist = makeTempDistFixture();
    populateMinimalDist(cleanDist);
    expect(validateManifest(cleanDist)).toBe(true);
    expect(validateResources(cleanDist)).toBe(true);

    const pollutedMlDist = makeTempDistFixture();
    populateMinimalDist(pollutedMlDist);
    mkdirSync(path.join(pollutedMlDist, 'data/ml'), { recursive: true });
    writeFileSync(path.join(pollutedMlDist, 'data/ml/top-1m.csv'), '1,example.com\n', 'utf8');
    expect(() => validateResources(pollutedMlDist)).toThrow(/offline ML directory/i);

    const pollutedBannerDist = makeTempDistFixture();
    populateMinimalDist(pollutedBannerDist);
    writeFileSync(path.join(pollutedBannerDist, 'assets/banner.png'), 'png', 'utf8');
    expect(() => validateResources(pollutedBannerDist)).toThrow(/non-runtime asset/i);

    const oversizedDist = makeTempDistFixture();
    populateMinimalDist(oversizedDist);
    writeFileSync(path.join(oversizedDist, 'data/oversized.bin'), Buffer.alloc(1_100_000, 1));
    expect(() => validateResources(oversizedDist)).toThrow(/exceeds maximum/i);
  });

  it('preserves offline ML datasets and evaluation tooling in source tree', () => {
    expect(existsSync(path.join(EXT_ROOT, 'data/ml/url-dataset.json'))).toBe(true);
    expect(existsSync(path.join(EXT_ROOT, 'data/ml/baseline/v2.1.0-int8-lr/model-artifact.json'))).toBe(true);
    expect(existsSync(path.join(EXT_ROOT, 'assets/banner.png'))).toBe(true);
    expect(existsSync(path.join(EXT_ROOT, 'tools/ml-data/evaluate.mjs'))).toBe(true);
  });
});
