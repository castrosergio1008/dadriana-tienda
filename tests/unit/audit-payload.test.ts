import { describe, expect, it } from 'vitest';

import {
  buildAuditData,
  canonicalizeJson,
  computeAuditRowHash,
  writeAudit,
  type AuditPrisma,
} from '../../lib/media-route-utils';

function makeFakePrisma() {
  let lastRowHash: string | null = null;
  const created: Array<Record<string, unknown>> = [];
  const prisma: AuditPrisma = {
    adminAudit: {
      async findFirst() {
        return lastRowHash === null ? null : { rowHash: lastRowHash };
      },
      async create(args: { data: Record<string, unknown> }) {
        created.push(args.data);
        lastRowHash = (args.data.rowHash as string | null) ?? null;
        return {};
      },
    },
  };
  return { prisma, created };
}

describe('audit payload', () => {
  it('maps the actor and entity fields without customer data', () => {
    const data = buildAuditData(
      { actorId: 'admin', actorType: 'ADMIN' },
      {
        action: 'home.assignments.save',
        entityType: 'home',
        after: [{ slot: 'HERO_DESKTOP', position: 1 }],
      },
    );
    expect(data).toMatchObject({
      actorId: 'admin',
      actorType: 'ADMIN',
      action: 'home.assignments.save',
      entityType: 'home',
      entityId: null,
      userAgent: null,
      ipHash: null,
    });
    expect(data.before).toBeUndefined();
    expect(data.after).toEqual([{ slot: 'HERO_DESKTOP', position: 1 }]);
  });

  it('keeps before/after and identity fields when provided', () => {
    const data = buildAuditData(
      { actorId: 'admin', actorType: 'ADMIN' },
      {
        action: 'media.alt',
        entityType: 'media',
        entityId: 'abc',
        before: { alt: 'old' },
        after: { alt: 'new' },
        userAgent: 'vitest',
        ipHash: 'hash',
      },
    );
    expect(data).toMatchObject({
      entityId: 'abc',
      before: { alt: 'old' },
      after: { alt: 'new' },
      userAgent: 'vitest',
      ipHash: 'hash',
    });
  });

  it('writes through the injected prisma delegate', async () => {
    const { prisma, created } = makeFakePrisma();
    await writeAudit(
      prisma,
      { actorId: 'admin', actorType: 'ADMIN' },
      { action: 'media.delete', entityType: 'media', entityId: 'id' },
    );
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      action: 'media.delete',
      entityType: 'media',
      entityId: 'id',
      prevHash: null,
    });
    expect(typeof created[0]?.rowHash).toBe('string');
    expect(created[0]?.rowHash).toHaveLength(64);
  });

  it('supports SYSTEM actors', () => {
    const data = buildAuditData(
      { actorId: 'reconcile-media', actorType: 'SYSTEM' },
      { action: 'media.reconcile', entityType: 'media' },
    );
    expect(data.actorType).toBe('SYSTEM');
  });
});

describe('SEC-017 hash chain', () => {
  it('canonicalizes JSON deterministically regardless of key order', () => {
    expect(canonicalizeJson({ b: 1, a: 2 })).toBe(canonicalizeJson({ a: 2, b: 1 }));
    expect(canonicalizeJson({ a: { d: 4, c: 3 } })).toBe(
      canonicalizeJson({ a: { c: 3, d: 4 } }),
    );
    expect(canonicalizeJson([1, 2])).toBe('[1,2]');
  });

  it('computes sha256(prevHash + canonical(row))', () => {
    const canonical = canonicalizeJson({ a: 1 });
    const hash = computeAuditRowHash(null, canonical);
    expect(hash).toHaveLength(64);
    expect(hash).toBe(computeAuditRowHash(null, canonical));
    expect(hash).not.toBe(computeAuditRowHash('prev', canonical));
  });

  it('chains consecutive audit rows', async () => {
    const { prisma, created } = makeFakePrisma();
    await writeAudit(prisma, { actorId: 'admin', actorType: 'ADMIN' }, {
      action: 'first',
      entityType: 'media',
    });
    await writeAudit(prisma, { actorId: 'admin', actorType: 'ADMIN' }, {
      action: 'second',
      entityType: 'media',
    });

    expect(created).toHaveLength(2);
    const first = created[0];
    const second = created[1];
    expect(first?.prevHash).toBeNull();
    expect(second?.prevHash).toBe(first?.rowHash);
    expect(second?.rowHash).not.toBe(first?.rowHash);
    const secondPrev = (second?.prevHash as string | null | undefined) ?? null;
    expect(second?.rowHash).toBe(
      computeAuditRowHash(
        secondPrev,
        canonicalizeJson({
          ...buildAuditData(
            { actorId: 'admin', actorType: 'ADMIN' },
            { action: 'second', entityType: 'media' },
          ),
          id: second?.id,
        }),
      ),
    );
  });
});
