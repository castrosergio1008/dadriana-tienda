import { createHash, randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { ADMIN_SESSION_COOKIE, createAdminSession } from '@/lib/admin-auth';
import * as mediaRoute from '../../app/api/v1/media/route';
import {
  adminHeaders,
  applyMediaSchema,
  installTestRuntime,
  jsonRequest,
  resetMediaData,
} from './helpers/media-admin-harness';

type ListPayload = {
  ok: boolean;
  data: {
    items: Array<{
      id: string;
      url: string;
      mimeType: string;
      width: number;
      height: number;
      bytes: number;
      checksum: string;
      alt: string | null;
      folder?: { id: string; name: string; slug: string } | null;
      assignment: { slot: string; position: number; refKey: string | null; alt: string | null } | null;
      assignments: Array<{
        slot: string;
        position: number;
        refKey: string | null;
        alt: string | null;
      }>;
    }>;
    nextCursor: string | null;
  };
};

const BASE_MS = Date.UTC(2026, 0, 1, 0, 0, 0);
let prisma: PrismaClient;
let cookie: string;

function buildRows(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const id = randomUUID();
    return {
      id,
      storageKey: `media/${id}/original.jpg`,
      url: `https://pub-example.r2.dev/media/${id}/original.jpg`,
      mimeType: 'image/jpeg',
      width: 800,
      height: 600,
      bytes: 10_000 + index,
      checksum: createHash('sha256').update(`row-${index}`).digest('hex'),
      alt: `Image ${index}`,
      // Strictly increasing timestamps: descending order is then deterministic.
      createdAt: new Date(BASE_MS + index * 1000),
    };
  });
}

async function seed(count: number): Promise<string[]> {
  const rows = buildRows(count);
  await prisma.media.createMany({ data: rows });
  return rows.map((row) => row.id);
}

async function getList(query = '', headers: Headers = adminHeaders({ cookie })): Promise<Response> {
  return mediaRoute.GET(jsonRequest(`/api/v1/media${query}`, { headers }));
}

async function jpeg(): Promise<Buffer> {
  return sharp({
    create: { width: 800, height: 600, channels: 3, background: '#3366cc' },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
}

function filePayload(
  buffer: Buffer,
  filename: string,
  contentType: string,
  fields: Record<string, string> = {},
): FormData {
  const form = new FormData();
  // Test boundary: Node's Buffer and DOM BlobPart use different ArrayBuffer
  // generics; the bytes are identical and this is the only safe bridge.
  form.append('file', new Blob([buffer as unknown as BlobPart], { type: contentType }), filename);
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return form;
}

beforeAll(() => {
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  prisma = new PrismaClient();
});

beforeAll(async () => {
  await prisma.$connect();
  await applyMediaSchema(prisma);
});

beforeEach(async () => {
  await resetMediaData(prisma);
  const runtime = installTestRuntime(prisma);
  const { token } = await createAdminSession({
    store: runtime.sessionStore,
    secret: runtime.env.adminSessionSecret,
    adminId: 'admin',
    userAgent: 'integration',
  });
  cookie = `${ADMIN_SESSION_COOKIE}=${token}`;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('GET /api/v1/media', () => {
  it('requires an authenticated admin session', async () => {
    const response = await mediaRoute.GET(jsonRequest('/api/v1/media'));

    expect(response.status).toBe(401);
    const payload = (await response.json()) as { error: { code: string } };
    expect(payload.error.code).toBe('UNAUTHORIZED');
  });

  it('returns a page of public DTOs with no internal fields', async () => {
    await seed(3);

    const response = await getList('?limit=2');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');

    const payload = (await response.json()) as ListPayload;
    expect(payload.ok).toBe(true);
    expect(payload.data.items).toHaveLength(2);
    expect(typeof payload.data.nextCursor).toBe('string');

    const body = JSON.stringify(payload);
    expect(body).not.toContain('storageKey');
    expect(body).not.toContain('idempotencyKey');
    expect(body).not.toContain('createdAt');
    expect(body).not.toContain('updatedAt');

    for (const item of payload.data.items) {
      expect(Object.keys(item).sort()).toEqual([
        'alt',
        'assignment',
        'assignments',
        'bytes',
        'checksum',
        'folder',
        'height',
        'id',
        'mimeType',
        'url',
        'width',
      ]);
      expect(item.assignment).toBeNull();
    }
  });

  it('paginates by cursor with no offset and no overlap', async () => {
    await seed(7);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query = cursor === null ? '?limit=3' : `?limit=3&cursor=${encodeURIComponent(cursor)}`;
      const response = await getList(query);
      expect(response.status).toBe(200);
      const payload = (await response.json()) as ListPayload;
      seen.push(...payload.data.items.map((item) => item.id));
      cursor = payload.data.nextCursor;
      pages += 1;
      expect(pages).toBeLessThan(10);
    } while (cursor !== null);

    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    // Descending createdAt: the newest seeded row comes first.
    const rows = await prisma.media.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    expect(seen).toEqual(rows.map((row) => row.id));
  });

  it('caps a default page at 50 items and finishes the walk', async () => {
    await seed(55);

    const first = (await (await getList()).json()) as ListPayload;
    expect(first.data.items).toHaveLength(50);
    expect(first.data.nextCursor).not.toBeNull();

    const secondResponse = await getList(`?cursor=${encodeURIComponent(first.data.nextCursor ?? '')}`);
    const second = (await secondResponse.json()) as ListPayload;
    expect(second.data.items).toHaveLength(5);
    expect(second.data.nextCursor).toBeNull();
  });

  it('filters by slot without changing the DTO contract', async () => {
    const ids = await seed(4);
    await prisma.mediaAssignment.create({
      data: { mediaId: ids[0] as string, scope: 'HOME', slot: 'HERO_DESKTOP', position: 1 },
    });
    await prisma.mediaAssignment.create({
      data: { mediaId: ids[1] as string, scope: 'HOME', slot: 'LOGO', position: 0 },
    });

    const heroes = (await (await getList('?slot=HERO_DESKTOP')).json()) as ListPayload;
    expect(heroes.data.items).toHaveLength(1);
    expect(heroes.data.items[0]?.id).toBe(ids[0]);
    expect(heroes.data.items[0]?.assignment).toMatchObject({ slot: 'HERO_DESKTOP', position: 1 });

    const logos = (await (await getList('?slot=LOGO')).json()) as ListPayload;
    expect(logos.data.items).toHaveLength(1);
    expect(logos.data.items[0]?.id).toBe(ids[1]);

    const all = (await (await getList()).json()) as ListPayload;
    expect(all.data.items).toHaveLength(4);
  });

  it('returns the assignment of the filtered slot and exposes every assignment', async () => {
    const form = filePayload(await jpeg(), 'hero.jpg', 'image/jpeg', {
      slot: 'HERO_DESKTOP',
      position: '1',
      alt: 'Hero',
    });
    const uploaded = await mediaRoute.POST(
      jsonRequest('/api/v1/media', {
        method: 'POST',
        headers: adminHeaders({ cookie }),
        body: form,
      }),
    );
    expect(uploaded.status).toBe(201);
    const created = (await uploaded.json()) as {
      data: ListPayload['data']['items'][number];
    };
    expect(created.data.assignment?.slot).toBe('HERO_DESKTOP');
    expect(created.data.assignments.map((item) => item.slot).sort()).toEqual([
      'HERO_DESKTOP',
      'HERO_MOBILE',
    ]);

    // Regression: filtering by HERO_MOBILE must not report the desktop slot.
    const listed = (await (await getList('?slot=HERO_MOBILE')).json()) as ListPayload;
    expect(listed.data.items).toHaveLength(1);
    const item = listed.data.items[0];
    expect(item?.id).toBe(created.data.id);
    expect(item?.assignment?.slot).toBe('HERO_MOBILE');
    expect(item?.assignments.map((entry) => entry.slot).sort()).toEqual([
      'HERO_DESKTOP',
      'HERO_MOBILE',
    ]);
  });

  it('breaks identical createdAt ties by id in the cursor walk', async () => {
    const sameCreatedAt = new Date(BASE_MS);
    const lowId = '11111111-1111-4111-8111-111111111111';
    const highId = '99999999-9999-4999-8999-999999999999';
    const row = (id: string, bytes: number, checksum: string) => ({
      id,
      storageKey: `media/${id}/original.jpg`,
      url: `https://pub-example.r2.dev/media/${id}/original.jpg`,
      mimeType: 'image/jpeg',
      width: 800,
      height: 600,
      bytes,
      checksum,
      alt: id,
      createdAt: sameCreatedAt,
    });
    await prisma.media.createMany({
      data: [
        row(lowId, 1, 'b'.repeat(64)),
        row(highId, 2, 'c'.repeat(64)),
      ],
    });

    const first = (await (await getList('?limit=1')).json()) as ListPayload;
    expect(first.data.items.map((item) => item.id)).toEqual([highId]);
    expect(first.data.nextCursor).not.toBeNull();

    const second = (await (
      await getList(`?limit=1&cursor=${encodeURIComponent(first.data.nextCursor ?? '')}`)
    ).json()) as ListPayload;
    expect(second.data.items.map((item) => item.id)).toEqual([lowId]);
    expect(second.data.nextCursor).toBeNull();
  });

  it('combines the slot filter with cursor pagination', async () => {
    const ids = await seed(5);
    for (let index = 0; index < 3; index += 1) {
      await prisma.mediaAssignment.create({
        data: {
          mediaId: ids[index] as string,
          scope: 'HOME',
          slot: 'HERO_MOBILE',
          position: index + 1,
        },
      });
    }

    const first = (await (
      await getList('?slot=HERO_MOBILE&limit=2')
    ).json()) as ListPayload;
    expect(first.data.items).toHaveLength(2);
    expect(first.data.nextCursor).not.toBeNull();

    const second = (await (
      await getList(
        `?slot=HERO_MOBILE&limit=2&cursor=${encodeURIComponent(first.data.nextCursor ?? '')}`,
      )
    ).json()) as ListPayload;
    expect(second.data.items).toHaveLength(1);
    expect(second.data.nextCursor).toBeNull();

    const filteredIds = [...first.data.items, ...second.data.items].map((item) => item.id);
    expect(filteredIds).toEqual([ids[2], ids[1], ids[0]]);
  });

  it.each([
    ['limit=0', 400],
    ['limit=101', 400],
    ['limit=abc', 400],
    ['cursor=not-a-cursor', 400],
    ['slot=NOT_A_SLOT', 422],
  ])('rejects an invalid query (%s)', async (query, status) => {
    await seed(1);

    const response = await getList(`?${query}`);

    expect(response.status).toBe(status);
  });

  it('returns 423 when the media admin is disabled', async () => {
    await seed(1);
    installTestRuntime(prisma, { MEDIA_ADMIN_ENABLED: 'false' });

    const response = await getList();

    expect(response.status).toBe(423);
    const payload = (await response.json()) as { error: { code: string } };
    expect(payload.error.code).toBe('ADMIN_DISABLED');
  });

  it('never uses an offset parameter', async () => {
    await seed(3);

    // An explicit offset is ignored: the route only understands cursor/limit/slot.
    const response = await getList('?offset=2');
    const payload = (await response.json()) as ListPayload;

    expect(response.status).toBe(200);
    expect(payload.data.items).toHaveLength(3);
  });
});
