// Type declarations for the F3 backfill script (`backfill-home-media.mjs`).

export const DEFAULT_OG_IMAGE_ALT: string;

export type BackfillAsset = {
  slot: 'HERO_DESKTOP' | 'HERO_MOBILE' | 'HIGHLIGHT' | 'LOGO' | 'OG_IMAGE';
  position: number;
  file: string;
  refKey?: string;
  alt: string | null;
};

export const BACKFILL_ASSETS: BackfillAsset[];

export function backfillMediaId(asset: BackfillAsset, namespace?: string): string;

export function assertNoBackfillConflict(
  asset: BackfillAsset,
  existingAssignment: { mediaId: string | null; refKey: string | null } | null,
  mediaId: string,
): void;

export interface BackfillTx {
  media: {
    findUnique(args: unknown): Promise<unknown>;
    upsert(args: unknown): Promise<unknown>;
  };
  mediaAssignment: { upsert(args: unknown): Promise<unknown> };
}
export interface BackfillPrisma {
  $transaction<T>(fn: (tx: BackfillTx) => Promise<T>): Promise<T>;
}
export type BackfillStorage = {
  put(input: {
    key: string;
    body: Buffer;
    contentType: string;
    checksumSha256: string;
  }): Promise<{ checksumSha256: string }>;
  delete(key: string): Promise<void>;
};
export type BackfillFailure = {
  asset: string;
  slot: string;
  position: number;
  code: string;
  errorType: string;
};
export type BackfillReport = {
  assets: number;
  uploaded: number;
  failed: number;
  bytes: number;
  slots: Record<string, { count: number; bytes?: number; failed?: number }>;
  failures: BackfillFailure[];
};
export type BackfillLogger = {
  log: (message: string) => void;
  error: (message: string) => void;
};

export function runBackfill(options: {
  prisma: BackfillPrisma | null;
  storage: BackfillStorage;
  env?: Record<string, string | undefined>;
  rootDir?: string;
  assets?: BackfillAsset[];
  dryRun?: boolean;
}): Promise<BackfillReport>;

export function printBackfillReport(
  report: BackfillReport,
  logger?: BackfillLogger,
): void;
