import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { ADMIN_SESSION_COOKIE, createAdminSession } from '@/lib/admin-auth';

import { getMediaRuntime } from '@/lib/media-runtime';
import * as foldersRoute from '../../app/api/v1/media/folders/route';
import * as folderIdRoute from '../../app/api/v1/media/folders/[id]/route';
import * as mediaRoute from '../../app/api/v1/media/route';
import * as mediaIdRoute from '../../app/api/v1/media/[id]/route';
import {
  adminHeaders,
  applyMediaSchema,
  installTestRuntime,
  jsonRequest,
  resetMediaData,
} from './helpers/media-admin-harness';

type Envelope<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
type FolderDto = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  position: number;
  imageCount: number;
  createdAt: string;
  updatedAt: string;
};
type MediaDto = {
  id: string;
  alt: string | null;
  folder?: { id: string; name: string; slug: string } | null;
};

const UNKNOWN_UUID = '00000000-0000-4000-8000-000000000099';
let prisma: PrismaClient;
let cookie: string;

function headers(extra: Record<string, string> = {}): Headers {
  return adminHeaders({ cookie, ...extra });
}

async function readJson<T>(response: Response): Promise<Envelope<T>> {
  return (await response.json()) as Envelope<T>;
}
async function expectOk<T>(response: Response, status = 200): Promise<T> {
  const body = await readJson<T>(response);
  expect(response.status).toBe(status);
  expect(body.ok).toBe(true);
  if (!body.ok) throw new Error(`Expected ok response, got ${body.error.code}`);
  return body.data;
}
async function expectErr(response: Response, status: number, code: string): Promise<void> {
  const body = await readJson<never>(response);
  expect(response.status).toBe(status);
  expect(body.ok).toBe(false);
  if (body.ok) throw new Error('Expected error response');
  expect(body.error.code).toBe(code);
}

async function createFolder(body: unknown, extra: Record<string, string> = {}): Promise<Response> {
  return foldersRoute.POST(
    jsonRequest('/api/v1/media/folders', {
      method: 'POST',
      headers: headers(extra),
      body: JSON.stringify(body),
    }),
  );
}
async function listFolders(query = '', extra: Record<string, string> = {}): Promise<Response> {
  return foldersRoute.GET(jsonRequest(`/api/v1/media/folders${query}`, { headers: headers(extra) }));
}
async function getFolder(id: string): Promise<Response> {
  return folderIdRoute.GET(jsonRequest(`/api/v1/media/folders/${id}`, { headers: headers() }), {
    params: Promise.resolve({ id }),
  });
}
async function patchFolder(id: string, body: unknown): Promise<Response> {
  return folderIdRoute.PATCH(
    jsonRequest(`/api/v1/media/folders/${id}`, {
      method: 'PATCH',
      headers: headers(),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}
async function deleteFolder(id: string, body?: unknown): Promise<Response> {
  return folderIdRoute.DELETE(
    jsonRequest(`/api/v1/media/folders/${id}`, {
      method: 'DELETE',
      headers: headers(),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ id }) },
  );
}
async function listMedia(query = ''): Promise<Response> {
  return mediaRoute.GET(jsonRequest(`/api/v1/media${query}`, { headers: headers() }));
}
async function patchMedia(id: string, body: unknown): Promise<Response> {
  return mediaIdRoute.PATCH(
    jsonRequest(`/api/v1/media/${id}`, {
      method: 'PATCH',
      headers: headers(),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}
async function deleteMedia(id: string): Promise<Response> {
  return mediaIdRoute.DELETE(
    jsonRequest(`/api/v1/media/${id}`, { method: 'DELETE', headers: headers() }),
    { params: Promise.resolve({ id }) },
  );
}

const BASE_MS = Date.UTC(2026, 0, 1, 0, 0, 0);
async function seedMedia(
  count: number,
  folderId: string | null = null,
  slot?: 'HERO_DESKTOP' | 'LOGO',
): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = randomUUID();
    ids.push(id);
    await prisma.media.create({
      data: {
        id,
        storageKey: `media/${id}/original.jpg`,
        url: `https://pub-example.r2.dev/media/${id}/original.jpg`,
        mimeType: 'image/jpeg',
        width: 100,
        height: 100,
        bytes: 1000 + index,
        alt: `media-${index}`,
        checksum: randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
        folderId,
        createdAt: new Date(BASE_MS + index * 1000),
        updatedAt: new Date(BASE_MS + index * 1000),
        ...(slot
          ? {
              assignments: {
                create: {
                  scope: 'HOME',
                  slot,
                  position: slot === 'LOGO' ? 0 : index + 1,
                  refKey: null,
                  alt: null,
                },
              },
            }
          : {}),
      },
    });
  }
  return ids;
}

beforeAll(async () => {
  const connectionString = process.env.DATABASE_URL;
  assertLocalDatabaseUrl(connectionString);
  prisma = new PrismaClient({ datasources: { db: { url: connectionString } } });
  await applyMediaSchema(prisma);
  installTestRuntime(prisma);
});

beforeEach(async () => {
  await resetMediaData(prisma);
  const runtime = getMediaRuntime();
  const session = await createAdminSession({
    store: runtime.sessionStore,
    secret: runtime.env.adminSessionSecret,
    adminId: 'admin',
    userAgent: null,
  });
  cookie = `${ADMIN_SESSION_COOKIE}=${session.token}`;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('media folders API', () => {
  it('creates, lists, reads and patches a folder', async () => {
    const created = await expectOk<FolderDto>(
      await createFolder({ name: 'Productos', description: 'Fotos', position: 2 }),
      201,
    );
    expect(created).toMatchObject({
      name: 'Productos',
      slug: 'productos',
      description: 'Fotos',
      position: 2,
      imageCount: 0,
    });

    const listed = await expectOk<{ items: FolderDto[]; nextCursor: string | null }>(
      await listFolders('?limit=10'),
    );
    expect(listed.items.map((f) => f.slug)).toContain('productos');

    const got = await expectOk<FolderDto>(await getFolder(created.id));
    expect(got.id).toBe(created.id);

    const patched = await expectOk<FolderDto>(
      await patchFolder(created.id, { name: 'Productos nuevos', position: 1 }),
    );
    expect(patched.name).toBe('Productos nuevos');
    expect(patched.slug).toBe('productos'); // slug unchanged unless requested
  });

  it('rejects invalid payload, invalid cursor and duplicate slug', async () => {
    await expectErr(await createFolder({ name: '' }), 422, 'INVALID_FOLDER');
    await createFolder({ name: 'Dup' });
    await expectErr(await createFolder({ name: 'Dup', slug: 'dup' }), 409, 'FOLDER_SLUG_CONFLICT');
    await expectErr(await listFolders('?cursor=not-a-cursor'), 400, 'INVALID_REQUEST');
    await expectErr(await getFolder('not-a-uuid'), 422, 'INVALID_FOLDER');
    await expectErr(await getFolder(UNKNOWN_UUID), 404, 'FOLDER_NOT_FOUND');
  });

  it('paginates with a stable cursor', async () => {
    await createFolder({ name: 'A', slug: 'a', position: 0 });
    await createFolder({ name: 'B', slug: 'b', position: 0 });
    await createFolder({ name: 'C', slug: 'c', position: 0 });
    const page1 = await expectOk<{ items: FolderDto[]; nextCursor: string | null }>(
      await listFolders('?limit=2'),
    );
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await expectOk<{ items: FolderDto[]; nextCursor: string | null }>(
      await listFolders(`?limit=2&cursor=${encodeURIComponent(page1.nextCursor ?? '')}`),
    );
    expect(page2.items).toHaveLength(1);
  });

  it('blocks delete when folder has images and supports explicit reassignTo (Q1)', async () => {
    const source = await expectOk<FolderDto>(await createFolder({ name: 'Origen' }), 201);
    const target = await expectOk<FolderDto>(await createFolder({ name: 'Destino' }), 201);
    const mediaIds = await seedMedia(2, source.id);

    await expectErr(await deleteFolder(source.id), 409, 'FOLDER_IN_USE');

    const res = await deleteFolder(source.id, { reassignTo: 'destino' });
    const body = await expectOk<{ deleted: boolean; reassignedCount: number }>(res);
    expect(body).toEqual({ deleted: true, reassignedCount: 2 });
    const rows = await prisma.media.findMany({ where: { id: { in: mediaIds } }, select: { folderId: true } });
    expect(rows.every((r) => r.folderId === target.id)).toBe(true);

    // reassign to none (target now has 2 reassigned + 1 seeded = 3)
    await seedMedia(1, target.id);
    const res2 = await deleteFolder(target.id, { reassignTo: null });
    const body2 = await expectOk<{ deleted: boolean; reassignedCount: number }>(res2);
    expect(body2.reassignedCount).toBe(3);

    // reject unknown/self destination
    const other = await expectOk<FolderDto>(await createFolder({ name: 'Otra' }), 201);
    await seedMedia(1, other.id);
    await expectErr(await deleteFolder(other.id, { reassignTo: 'inexistente' }), 404, 'FOLDER_NOT_FOUND');
    await expectErr(await deleteFolder(other.id, { reassignTo: other.id }), 422, 'INVALID_FOLDER');
  });

  it('frees slug after logical delete (Q2)', async () => {
    const created = await expectOk<FolderDto>(await createFolder({ name: 'Productos' }), 201);
    await expectOk<{ deleted: boolean; reassignedCount: number }>(await deleteFolder(created.id));
    const reused = await expectOk<FolderDto>(
      await createFolder({ name: 'Productos Nuevos', slug: 'productos' }),
      201,
    );
    expect(reused.slug).toBe('productos');
  });

  it('filters media by ?folder=none|<slug> and moves via PATCH', async () => {
    const folder = await expectOk<FolderDto>(await createFolder({ name: 'Productos' }), 201);
    const noFolderIds = await seedMedia(2, null);
    const inFolderIds = await seedMedia(2, folder.id);

    const none = await expectOk<{ items: MediaDto[] }>(await listMedia('?folder=none'));
    expect(none.items.map((m) => m.id).sort()).toEqual([...noFolderIds].sort());
    const bySlug = await expectOk<{ items: MediaDto[] }>(await listMedia('?folder=productos'));
    expect(bySlug.items.map((m) => m.id).sort()).toEqual([...inFolderIds].sort());
    expect(bySlug.items[0]?.folder).toEqual({ id: folder.id, name: 'Productos', slug: 'productos' });
    await expectErr(await listMedia('?folder=no-existe'), 404, 'FOLDER_NOT_FOUND');

    // move image to folder then clear
    const moved = await expectOk<MediaDto>(await patchMedia(noFolderIds[0] as string, { folder: 'productos' }));
    expect(moved.folder?.slug).toBe('productos');
    const cleared = await expectOk<MediaDto>(await patchMedia(noFolderIds[0] as string, { folder: 'none', alt: 'Nuevo' }));
    expect(cleared.folder).toBeNull();
    expect(cleared.alt).toBe('Nuevo');

    await expectErr(await patchMedia(noFolderIds[0] as string, {}), 422, 'INVALID_REQUEST');
  });

  it('keeps MEDIA_ASSIGNED independent of folders', async () => {
    const folder = await expectOk<FolderDto>(await createFolder({ name: 'Asignadas' }), 201);
    const [assignedId] = await seedMedia(1, folder.id, 'HERO_DESKTOP');
    await expectErr(await deleteMedia(assignedId as string), 409, 'MEDIA_ASSIGNED');
  });

  it('deletes an empty folder when client sends JSON content-type with empty body', async () => {
    const created = await expectOk<FolderDto>(await createFolder({ name: 'Vacia' }), 201);
    const res = await folderIdRoute.DELETE(
      new Request(`http://localhost:3000/api/v1/media/folders/${created.id}`, {
        method: 'DELETE',
        headers: adminHeaders({ cookie, 'content-type': 'application/json' }),
        body: '',
      }),
      { params: Promise.resolve({ id: created.id }) },
    );
    const body = await expectOk<{ deleted: boolean; reassignedCount: number }>(res);
    expect(body).toEqual({ deleted: true, reassignedCount: 0 });
  });
});
