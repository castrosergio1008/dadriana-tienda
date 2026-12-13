// Type declarations for the F3 image gate (`check-images.mjs`).

export type CheckPrisma = {
  appConfig: {
    findUnique(args: unknown): Promise<{ value: unknown } | null>;
  };
  mediaAssignment: {
    findMany(args: unknown): Promise<
      Array<{
        slot: string;
        position: number;
        refKey: string | null;
        media: { bytes: number; mimeType: string };
      }>
    >;
  };
};

export type EffectiveMode = {
  mode: 'local' | 'db';
  source: string;
  warning: string | null;
};

export function resolveEffectiveMode(options?: {
  env?: Record<string, string | undefined>;
  prisma?: CheckPrisma | null;
  override?: string | null;
}): Promise<EffectiveMode>;

export type CheckReport = {
  ok: boolean;
  mode: 'local' | 'db';
  source: string;
  generatedAt: string;
  counts: {
    publicFiles: number;
    rootFiles: number;
    duplicateGroups: number;
    unreferencedPublic: number;
    unreferencedRoot: number;
    trackedZips: number;
    assignments: number;
  };
  failures: string[];
  warnings: string[];
};

export type CheckLogger = {
  log: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
};

export function runCheckImages(options?: {
  rootDir?: string;
  mode?: string | null;
  prisma?: CheckPrisma | null;
  env?: Record<string, string | undefined>;
  logger?: CheckLogger;
  reportPath?: string;
}): Promise<CheckReport>;
