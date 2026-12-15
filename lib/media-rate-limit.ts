// DD-MEDIA-01 section 4.6.1 (SEC-011): shared rate-limit counters.
//
// In the temporary no-domain mode Cloudflare WAF is unavailable, so Postgres is
// the source of truth. The window is fixed (not sliding) and rows are purged
// once `windowEnd` passes; no history is retained (C3).

export const RATE_LIMITS = {
  login: { limit: 5, windowSeconds: 15 * 60 },
  uploadPerSessionPerHour: { limit: 20, windowSeconds: 60 * 60 },
  apiPerTokenPerMinute: { limit: 120, windowSeconds: 60 },
  // DD-CAT-02: three public reviews per hour per ipHash.
  review: { limit: 3, windowSeconds: 60 * 60 },
} as const;

export type RateLimitOutcome = {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
};

export interface RateLimitStore {
  hit(
    key: string,
    limit: number,
    windowSeconds: number,
    now?: Date,
  ): Promise<RateLimitOutcome>;
  /** Deletes expired rows. Returns the number of removed rows. */
  purge(now?: Date): Promise<number>;
}

export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly entries = new Map<string, { count: number; windowEnd: number }>();

  async hit(
    key: string,
    limit: number,
    windowSeconds: number,
    now: Date = new Date(),
  ): Promise<RateLimitOutcome> {
    const nowMs = now.getTime();
    const windowEndMs = nowMs + windowSeconds * 1000;
    const existing = this.entries.get(key);

    let count: number;
    let endMs: number;
    if (existing === undefined || existing.windowEnd <= nowMs) {
      count = 1;
      endMs = windowEndMs;
    } else {
      count = existing.count + 1;
      endMs = existing.windowEnd;
    }
    this.entries.set(key, { count, windowEnd: endMs });

    return {
      allowed: count <= limit,
      count,
      retryAfterSeconds: count <= limit ? 0 : Math.max(1, Math.ceil((endMs - nowMs) / 1000)),
    };
  }

  async purge(now: Date = new Date()): Promise<number> {
    const nowMs = now.getTime();
    let removed = 0;
    for (const [key, value] of this.entries) {
      if (value.windowEnd <= nowMs) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  get size(): number {
    return this.entries.size;
  }
}

/** Minimal Prisma raw-query surface used by the Postgres store. */
export interface RateLimitDb {
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T[]>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
}

type RateLimitRow = { count: number | string; windowEnd: Date | string };

export class PostgresRateLimitStore implements RateLimitStore {
  private readonly db: RateLimitDb;

  constructor(db: RateLimitDb) {
    this.db = db;
  }

  async hit(
    key: string,
    limit: number,
    windowSeconds: number,
    now: Date = new Date(),
  ): Promise<RateLimitOutcome> {
    const windowEnd = new Date(now.getTime() + windowSeconds * 1000);
    let rows: RateLimitRow[];
    try {
      rows = await this.db.$queryRawUnsafe<RateLimitRow>(
        `INSERT INTO "rate_limit_events" ("key", "count", "windowEnd", "updatedAt")
         VALUES ($1, 1, $2, $3)
         ON CONFLICT ("key") DO UPDATE
           SET "count" = CASE
                 WHEN "rate_limit_events"."windowEnd" > $3 THEN "rate_limit_events"."count" + 1
                 ELSE 1
               END,
               "windowEnd" = CASE
                 WHEN "rate_limit_events"."windowEnd" > $3 THEN "rate_limit_events"."windowEnd"
                 ELSE $2
               END,
               "updatedAt" = $3
         RETURNING "count", "windowEnd"`,
        key,
        windowEnd,
        now,
      );
    } catch {
      // Fail closed: without a readable counter the request is not allowed.
      return { allowed: false, count: limit + 1, retryAfterSeconds: windowSeconds };
    }

    const row = rows[0];
    if (row === undefined) {
      // Fail closed: without a readable counter the request is not allowed.
      return { allowed: false, count: limit + 1, retryAfterSeconds: windowSeconds };
    }
    const count = typeof row.count === 'string' ? Number.parseInt(row.count, 10) : row.count;
    const end = row.windowEnd instanceof Date ? row.windowEnd : new Date(row.windowEnd);
    const retryAfterSeconds = Number.isFinite(count) && count <= limit
      ? 0
      : Math.max(1, Math.ceil((end.getTime() - now.getTime()) / 1000));
    return {
      allowed: Number.isFinite(count) && count <= limit,
      count: Number.isFinite(count) ? count : limit + 1,
      retryAfterSeconds,
    };
  }

  async purge(now: Date = new Date()): Promise<number> {
    return this.db.$executeRawUnsafe(
      `DELETE FROM "rate_limit_events" WHERE "windowEnd" <= $1`,
      now,
    );
  }
}

/** Normalizes a username for use inside a rate-limit key. */
export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase().slice(0, 120);
}

export function buildLoginKey(ipHash: string, username: string): string {
  return `login:${ipHash}:${normalizeUsername(username)}`;
}

export function buildUploadKey(sessionJti: string): string {
  return `upload:${sessionJti}`;
}

export function buildApiKey(tokenOrIp: string): string {
  return `api:${tokenOrIp}`;
}
