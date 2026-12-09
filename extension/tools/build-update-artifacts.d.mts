export function buildUpdateArtifacts(outDir: string): {
  outDir: string;
  version: string;
  targets: string[];
  defaultSha: string;
  cosmeticSha: string;
  provenance: {
    filterMetadataVersion: string;
    sourcesCount: number;
    deterministicExpires: string;
  };
};

export function verifyUpdateArtifacts(outDir: string): {
  valid: boolean;
  targetCount: number;
};
