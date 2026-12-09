export function buildUpdateArtifacts(outDir: string): {
  outDir: string;
  version: string;
  targets: string[];
  defaultSha: string;
  cosmeticSha: string;
};
