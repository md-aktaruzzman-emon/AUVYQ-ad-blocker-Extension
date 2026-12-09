/*
 * Loads the production TypeScript modules (features, classifier, Tier-1, eval helpers) into Node via esbuild,
 * so offline tools run EXACTLY the code the extension ships (zero train/serve skew).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

export const toolsDir = path.dirname(fileURLToPath(import.meta.url));
export const extRoot = path.resolve(toolsDir, '..', '..');
export const realWorldDir = path.join(extRoot, 'data', 'ml', 'real-world');
export const rawDir = path.join(realWorldDir, 'raw');
export const candidatesDir = path.join(extRoot, 'data', 'ml', 'candidates');
export const baselineDir = path.join(extRoot, 'data', 'ml', 'baseline', 'v2.1.0-int8-lr');

export async function loadRuntime() {
  const outFile = path.join(extRoot, `.tmp-ml-rt-${process.pid}.mjs`);
  await esbuild.build({
    stdin: {
      contents: `
        export * as features from './core/ml/features.ts';
        export * as classifier from './core/ml/url-classifier.ts';
        export * as tier1 from './core/heuristic/tier1.ts';
        export * as normalize from './core/domain/normalize.ts';
        export * as minimizer from './core/ml/privacy-minimizer.ts';
        export * as metrics from './core/ml/eval/metrics.ts';
        export * as dataset from './core/ml/eval/dataset-tools.ts';
        export * as promotion from './core/ml/eval/promotion.ts';
      `,
      resolveDir: extRoot,
      loader: 'ts'
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: outFile,
    logLevel: 'silent'
  });
  try {
    return await import(pathToFileURL(outFile).href);
  } finally {
    fs.rmSync(outFile, { force: true });
  }
}

export function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function sha256Text(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

/** SHA-256 of the integrity subject, identical to the formula used by train-ml-model.mjs / verifyModelIntegrity. */
export function artifactIntegrityDigest(a) {
  return sha256Text(
    JSON.stringify({
      version: a.version,
      featureNames: a.featureNames,
      intercept: a.intercept,
      scale: a.quantization.scale,
      quantizedWeights: a.quantization.quantizedWeights,
      decisionThreshold: a.hyperparameters.decisionThreshold
    })
  );
}
