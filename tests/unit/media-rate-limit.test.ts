import { describe, expect, it } from 'vitest';

import {
  buildApiKey,
  buildLoginKey,
  buildUploadKey,
  InMemoryRateLimitStore,
  normalizeUsername,
  PostgresRateLimitStore,
  RATE_LIMITS,
  type RateLimitDb,
} from '../../lib/media-rate-limit';

describe('InMemoryRateLimitStore', () => {
  it('allows up to the limit and blocks the next attempt with a retry hint', async () => {
    const store = new InMemoryRateLimitStore();
    const now = new Date('2026-12-11T12:00:00.000Z');
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const outcome = await store.hit('login:key', 5, 900, now);
      expect(outcome.allowed).toBe(true);
      expect(outcome.count).toBe(attempt);
      expect(outcome.retryAfterSeconds).toBe(0);
    }
    const blocked = await store.hit('login:key', 5, 900, now);
    expect(blocked.allowed).toBe(false);
    expect(blocked.count).toBe(6);
    expect(blocked.retryAfterSeconds).toBe(900);
  });

  it('starts a new window once the previous one expires', async () => {
    const store = new InMemoryRateLimitStore();
    const start = new Date('2026-12-11T12:00:00.000Z');
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await store.hit('k', 5, 900, start);
    }
    const blocked = await store.hit('k', 5, 900, start);
    expect(blocked.allowed).toBe(false);
    const afterWindow = await store.hit('k', 5, 900, new Date(start.getTime() + 901_000));
    expect(afterWindow.allowed).toBe(true);
    expect(afterWindow.count).toBe(1);
  });

  it('purges expired rows only', async () => {
    const store = new InMemoryRateLimitStore();
    const start = new Date('2026-12-11T12:00:00.000Z');
    await store.hit('short', 5, 60, start);
    await store.hit('long', 5, 3600, start);
    const removed = await store.purge(new Date(start.getTime() + 61_000));
    expect(removed).toBe(1);
    expect(store.size).toBe(1);
  });

  it('keeps keys independent', async () => {
    const store = new InMemoryRateLimitStore();
    const now = new Date();
    await store.hit('a', 1, 60, now);
    const second = await store.hit('b', 1, 60, now);
    expect(second.allowed).toBe(true);
  });
});

describe('PostgresRateLimitStore', () => {
  function fakeDb(rows: unknown[], deleted = 0): RateLimitDb & { queries: string[] } {
    const queries: string[] = [];
    return {
      queries,
      async $queryRawUnsafe<T>(query: string): Promise<T[]> {
        queries.push(query);
        return rows as T[];
      },
      async $executeRawUnsafe(query: string): Promise<number> {
        queries.push(query);
        return deleted;
      },
    };
  }

  it('allows a count within the limit and computes the retry window', async () => {
    const db = fakeDb([{ count: 3, windowEnd: new Date('2026-12-11T12:15:00.000Z') }]);
    const store = new PostgresRateLimitStore(db);
    const outcome = await store.hit('login:key', 5, 900, new Date('2026-12-11T12:00:00.000Z'));
    expect(outcome).toEqual({ allowed: true, count: 3, retryAfterSeconds: 0 });
    expect(db.queries[0]).toContain('INSERT INTO "rate_limit_events"');
  });

  it('blocks a count above the limit and returns a positive retry hint', async () => {
    const db = fakeDb([{ count: '6', windowEnd: new Date('2026-12-11T12:10:00.000Z') }]);
    const store = new PostgresRateLimitStore(db);
    const outcome = await store.hit('login:key', 5, 900, new Date('2026-12-11T12:00:00.000Z'));
    expect(outcome.allowed).toBe(false);
    expect(outcome.count).toBe(6);
    expect(outcome.retryAfterSeconds).toBe(600);
  });

  it('fails closed when the counter cannot be read', async () => {
    const db = fakeDb([]);
    const store = new PostgresRateLimitStore(db);
    const outcome = await store.hit('login:key', 5, 900, new Date('2026-12-11T12:00:00.000Z'));
    expect(outcome.allowed).toBe(false);
    expect(outcome.count).toBe(6);
  });

  it('purges expired rows through the raw delete', async () => {
    const db = fakeDb([], 4);
    const store = new PostgresRateLimitStore(db);
    await expect(store.purge(new Date('2026-12-11T12:00:00.000Z'))).resolves.toBe(4);
    expect(db.queries[0]).toContain('DELETE FROM "rate_limit_events"');
  });

  it('fails closed when the counter query throws', async () => {
    const db = {
      async $queryRawUnsafe<T>(): Promise<T[]> {
        throw new Error('database down');
      },
      async $executeRawUnsafe(): Promise<number> {
        throw new Error('database down');
      },
    } as unknown as RateLimitDb;
    const store = new PostgresRateLimitStore(db);
    const outcome = await store.hit('login:key', 5, 900, new Date('2026-12-11T12:00:00.000Z'));
    expect(outcome).toEqual({ allowed: false, count: 6, retryAfterSeconds: 900 });
  });
});

describe('keys and constants', () => {
  it('normalizes usernames and builds stable keys', () => {
    expect(normalizeUsername('  Admin ')).toBe('admin');
    expect(buildLoginKey('hash', 'Admin')).toBe('login:hash:admin');
    expect(buildUploadKey('jti')).toBe('upload:jti');
    expect(buildApiKey('token')).toBe('api:token');
  });

  it('documents the SEC-011 limits', () => {
    expect(RATE_LIMITS.login).toEqual({ limit: 5, windowSeconds: 900 });
    expect(RATE_LIMITS.uploadPerSessionPerHour.limit).toBe(20);
    expect(RATE_LIMITS.apiPerTokenPerMinute.limit).toBe(120);
  });
});
