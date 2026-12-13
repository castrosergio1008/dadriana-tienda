// Type declarations for the F3 orphan reconciliation (`reconcile-media.mjs`).

export type ReconcileObject = { key: string };
export type ReconcileRow = { storageKey: string };

export type ReconcileResult = {
  totalObjects: number;
  totalRows: number;
  matched: string[];
  objectOrphans: string[];
  rowOrphans: string[];
};

export function computeReconcile(options: {
  objects?: ReconcileObject[];
  rows?: ReconcileRow[];
}): ReconcileResult;

export function assertReconcileConfig(config: {
  accountId: string;
  bucket: string;
  apiToken: string;
  databaseUrl: string;
}): void;

export type ReconcileClient = {
  listObjects(prefix?: string): Promise<ReconcileObject[]>;
  deleteObject(key: string): Promise<unknown>;
};
export type ReconcilePrisma = {
  media: {
    findMany(args: unknown): Promise<Array<{ id: string; storageKey: string; url: string }>>;
  };
  adminSession: { deleteMany(args: unknown): Promise<{ count: number }> };
  rateLimitEvent: { deleteMany(args: unknown): Promise<{ count: number }> };
};
export type ReconcileLogger = {
  log: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
};

export function runReconcile(options?: {
  env?: Record<string, string | undefined>;
  prisma?: ReconcilePrisma;
  client?: ReconcileClient;
  logger?: ReconcileLogger;
  now?: () => Date;
  deleteOrphans?: boolean;
  yes?: boolean;
}): Promise<
  ReconcileResult & {
    ok: boolean;
    purgedSessions: number;
    purgedRateLimits: number;
    deleted: string[];
  }
>;
