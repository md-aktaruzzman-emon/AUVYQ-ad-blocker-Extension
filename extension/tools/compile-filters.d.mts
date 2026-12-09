export interface CompileMetadata {
  version: string;
  compiledAt: string;
  engine: string;
  statistics: {
    totalCompiledDnrRules: number;
    importantRulesCount: number;
    dnrQuota: {
      guaranteedStaticLimit: number;
      used: number;
      remaining: number;
      utilizationPct: number;
    };
    unsupportedSkipped: number;
    unsupportedBreakdown: Record<string, number>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export function compileFilters(targetDir?: string): CompileMetadata;
