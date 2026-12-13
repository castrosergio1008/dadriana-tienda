import { describe, expect, it } from 'vitest';

import {
  AdminSessionRecord,
  InMemoryAdminSessionStore,
  PrismaAdminSessionStore,
} from '../../lib/admin-auth';

// In-memory fake of the Prisma `adminSession` delegate. It exercises the store
// mapping without a database; the real PostgreSQL round-trip lives in the
// integration suite.
function makeFakePrisma() {
  const rows = new Map<string, AdminSessionRecord>();
  return {
    rows,
    adminSession: {
      async create(args: {
        data: { jti: string; adminId: string; expiresAt: Date; userAgent: string | null };
      }): Promise<AdminSessionRecord> {
        const record: AdminSessionRecord = {
          jti: args.data.jti,
          adminId: args.data.adminId,
          expiresAt: args.data.expiresAt,
          userAgent: args.data.userAgent,
          revokedAt: null,
          createdAt: new Date('2026-12-11T12:00:00.000Z'),
        };
        rows.set(record.jti, record);
        return { ...record };
      },
      async findUnique(args: { where: { jti: string } }): Promise<AdminSessionRecord | null> {
        const record = rows.get(args.where.jti);
        return record ? { ...record } : null;
      },
      async update(args: {
        where: { jti: string };
        data: { revokedAt: Date };
      }): Promise<unknown> {
        const record = rows.get(args.where.jti);
        if (record) record.revokedAt = args.data.revokedAt;
        return record;
      },
      async deleteMany(args: { where: { expiresAt: { lte: Date } } }): Promise<{ count: number }> {
        let count = 0;
        for (const [jti, record] of rows) {
          if (record.expiresAt.getTime() <= args.where.expiresAt.lte.getTime()) {
            rows.delete(jti);
            count += 1;
          }
        }
        return { count };
      },
    },
  };
}

describe('PrismaAdminSessionStore', () => {
  it('creates, reads, revokes and purges sessions', async () => {
    const prisma = makeFakePrisma();
    const store = new PrismaAdminSessionStore(prisma);
    const now = new Date('2026-12-11T12:00:00.000Z');
    const expiresAt = new Date('2026-12-11T20:00:00.000Z');

    const created = await store.create({
      jti: '123e4567-e89b-12d3-a456-426614174000',
      adminId: 'admin',
      expiresAt,
      userAgent: 'vitest',
    });
    expect(created.revokedAt).toBeNull();

    const found = await store.findByJti(created.jti);
    expect(found?.adminId).toBe('admin');

    await store.revoke(created.jti, now);
    expect((await store.findByJti(created.jti))?.revokedAt).toEqual(now);

    const purged = await store.purgeExpired(new Date('2026-12-12T00:00:00.000Z'));
    expect(purged).toBe(1);
    expect(await store.findByJti(created.jti)).toBeNull();
  });
});

describe('InMemoryAdminSessionStore', () => {
  it('treats a missing session on revoke as an idempotent no-op', async () => {
    const missing = {
      adminSession: {
        create: async () => {
          throw new Error('not used');
        },
        findUnique: async () => null,
        update: async () => {
          throw { code: 'P2025' };
        },
        deleteMany: async () => ({ count: 0 }),
      },
    };
    const store = new PrismaAdminSessionStore(missing);
    await expect(store.revoke('123e4567-e89b-12d3-a456-426614174000', new Date())).resolves.toBeUndefined();
  });

  it('purges only expired sessions', async () => {
    const store = new InMemoryAdminSessionStore();
    const now = new Date('2026-12-11T12:00:00.000Z');
    await store.create({
      jti: '123e4567-e89b-12d3-a456-426614174000',
      adminId: 'admin',
      expiresAt: new Date('2026-12-11T20:00:00.000Z'),
      userAgent: null,
    });
    await store.create({
      jti: '223e4567-e89b-12d3-a456-426614174000',
      adminId: 'admin',
      expiresAt: new Date('2026-12-11T13:00:00.000Z'),
      userAgent: null,
    });
    expect(store.size).toBe(2);
    const purged = await store.purgeExpired(new Date('2026-12-11T18:00:00.000Z'));
    expect(purged).toBe(1);
    expect(store.size).toBe(1);
    expect(now).toBeTruthy();
  });
});
