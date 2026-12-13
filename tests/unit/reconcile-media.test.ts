import { describe, expect, it } from 'vitest';

import {
  assertReconcileConfig,
  computeReconcile,
  runReconcile,
  type ReconcileClient,
  type ReconcileLogger,
  type ReconcilePrisma,
} from '../../scripts/reconcile-media.mjs';

const ENV = {
  R2_API_TOKEN: 'op-token',
  R2_ACCOUNT_ID: 'account-id',
  R2_BUCKET: 'adriana-media-staging',
  DATABASE_URL: 'postgresql://localhost/db',
} as Record<string, string | undefined>;

function fakeClient(objects: Array<{ key: string }>, deleted: string[] = []): ReconcileClient {
  return {
    async listObjects() {
      return objects;
    },
    async deleteObject(key: string) {
      deleted.push(key);
      return {};
    },
  } as unknown as ReconcileClient;
}

function fakePrisma(
  rows: Array<{ id: string; storageKey: string; url: string }>,
): ReconcilePrisma {
  return {
    media: { findMany: async () => rows },
    adminSession: { deleteMany: async () => ({ count: 3 }) },
    rateLimitEvent: { deleteMany: async () => ({ count: 5 }) },
  } as unknown as ReconcilePrisma;
}

function logger(): ReconcileLogger & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    log: (message: string) => lines.push(message),
    warn: (message: string) => lines.push(message),
    error: (message: string) => lines.push(message),
  };
}

describe('computeReconcile', () => {
  it('splits matched, object orphans and row orphans', () => {
    const result = computeReconcile({
      objects: [{ key: 'a' }, { key: 'b' }, { key: 'c' }],
      rows: [{ storageKey: 'b' }, { storageKey: 'c' }, { storageKey: 'd' }],
    });
    expect(result.matched).toEqual(['b', 'c']);
    expect(result.objectOrphans).toEqual(['a']);
    expect(result.rowOrphans).toEqual(['d']);
    expect(result.totalObjects).toBe(3);
    expect(result.totalRows).toBe(3);
  });

  it('tolerates missing inputs', () => {
    expect(computeReconcile({})).toMatchObject({ totalObjects: 0, totalRows: 0, matched: [] });
  });
});

describe('assertReconcileConfig', () => {
  const CONFIG = {
    accountId: 'account-id',
    bucket: 'adriana-media-staging',
    apiToken: 'op-token',
    databaseUrl: 'postgresql://localhost/db',
  };

  it('requires the operational token, account, bucket and database', () => {
    expect(() => assertReconcileConfig({ ...CONFIG, apiToken: '' })).toThrow(
      /R2_API_TOKEN is required/,
    );
    expect(() => assertReconcileConfig({ ...CONFIG, accountId: '' })).toThrow(
      /R2_ACCOUNT_ID and R2_BUCKET are required/,
    );
    expect(() => assertReconcileConfig({ ...CONFIG, databaseUrl: '' })).toThrow(
      /DATABASE_URL is required/,
    );
    expect(() => assertReconcileConfig(CONFIG)).not.toThrow();
  });
});

describe('runReconcile', () => {
  it('reports orphans and purges expired rows', async () => {
    const log = logger();
    const result = await runReconcile({
      env: ENV,
      prisma: fakePrisma([{ id: '1', storageKey: 'b', url: 'https://host/b' }]),
      client: fakeClient([{ key: 'a' }, { key: 'b' }]),
      logger: log,
      now: () => new Date('2026-12-12T00:00:00.000Z'),
    });
    expect(result.ok).toBe(false);
    expect(result.objectOrphans).toEqual(['a']);
    expect(result.rowOrphans).toEqual([]);
    expect(result.purgedSessions).toBe(3);
    expect(result.purgedRateLimits).toBe(5);
    expect(log.lines.join('\n')).toContain('object orphan: a');
  });

  it('escapes control characters in orphan keys before logging (CWE-117)', async () => {
    const log = logger();
    const maliciousKey = 'media/x\nINJECTED LOG LINE';
    await runReconcile({
      env: ENV,
      prisma: fakePrisma([]),
      client: fakeClient([{ key: maliciousKey }]),
      logger: log,
    });
    const output = log.lines.join('\n');
    expect(output).toContain('object orphan: media/x\\nINJECTED LOG LINE');
    expect(output).not.toContain('media/x\nINJECTED LOG LINE');
  });

  it('escapes control characters in the deleted orphan list (CWE-117)', async () => {
    const log = logger();
    const maliciousKey = 'media/x\r\nINJECTED';
    await runReconcile({
      env: ENV,
      prisma: fakePrisma([]),
      client: fakeClient([{ key: maliciousKey }]),
      logger: log,
      deleteOrphans: true,
      yes: true,
    });
    const output = log.lines.join('\n');
    expect(output).toContain('deleted object orphan(s): media/x\\r\\nINJECTED');
    expect(output).not.toContain('media/x\r\nINJECTED');
  });

  it('deletes object orphans only with --delete and --yes', async () => {
    const deleted: string[] = [];
    const rows = [{ id: '1', storageKey: 'b', url: 'https://host/b' }];
    const base = {
      env: ENV,
      prisma: fakePrisma(rows),
      client: fakeClient([{ key: 'a' }, { key: 'b' }], deleted),
      logger: logger(),
    };

    const refused = await runReconcile({ ...base, deleteOrphans: true, yes: false });
    expect(refused.ok).toBe(false);
    expect(deleted).toEqual([]);
    expect(refused.deleted).toEqual([]);

    const fixed = await runReconcile({ ...base, deleteOrphans: true, yes: true });
    expect(fixed.ok).toBe(true);
    expect(deleted).toEqual(['a']);
    expect(fixed.deleted).toEqual(['a']);
  });

  it('keeps row orphans failing even after deleting object orphans', async () => {
    const result = await runReconcile({
      env: ENV,
      prisma: fakePrisma([
        { id: '1', storageKey: 'b', url: 'https://host/b' },
        { id: '2', storageKey: 'c', url: 'https://host/c' },
      ]),
      client: fakeClient([{ key: 'a' }, { key: 'b' }]),
      logger: logger(),
      deleteOrphans: true,
      yes: true,
    });
    expect(result.objectOrphans).toEqual([]);
    expect(result.rowOrphans).toEqual(['c']);
    expect(result.ok).toBe(false);
  });

  it('refuses to run without the operational token', async () => {
    await expect(
      runReconcile({
        env: { ...ENV, R2_API_TOKEN: '' },
        prisma: fakePrisma([]),
        client: fakeClient([]),
        logger: logger(),
      }),
    ).rejects.toMatchObject({ code: 'CLOUDFLARE_NOT_CONFIGURED' });
  });

  it('never prints the operational token', async () => {
    const log = logger();
    await runReconcile({
      env: ENV,
      prisma: fakePrisma([]),
      client: fakeClient([]),
      logger: log,
    });
    expect(log.lines.join('\n')).not.toContain('op-token');
  });
});
