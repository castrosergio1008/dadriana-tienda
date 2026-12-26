import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { ApiError } from '../../lib/admin-errors';
import {
  decodeFolderCursor,
  encodeFolderCursor,
  isMediaFolderUuid,
  MEDIA_FOLDER_RULES,
  parseFolderListQuery,
  parseFolderPatchPayload,
  parseFolderPayload,
  proposeFolderSlug,
  resolveFolderRef,
  toFolderAuditSnapshot,
  toMediaFolderDto,
  toMediaFolderRef,
  type PrismaClientLike,
} from '../../lib/media-folders';
import { parseMediaListQuery } from '../../lib/media-pagination';
import { isSlugUniqueViolation } from '../../lib/media-route-utils';
import { toMediaDto } from '../../lib/media-content';

describe('proposeFolderSlug', () => {
  it('folds accents and ñ and builds kebab-case', () => {
    expect(proposeFolderSlug('  Banners Home  ')).toBe('banners-home');
    expect(proposeFolderSlug('Campaña de Otoño / Promos')).toBe('campana-de-otono-promos');
    expect(proposeFolderSlug('Ñandú & Açaí')).toBe('nandu-acai');
    expect(proposeFolderSlug('---___!!!')).toBe('carpeta');
    expect(proposeFolderSlug('')).toBe('carpeta');
  });

  it('truncates to 140 chars without trailing hyphens', () => {
    const proposal = proposeFolderSlug('a'.repeat(200));
    expect(proposal).toHaveLength(MEDIA_FOLDER_RULES.maxSlugLength);
    const withWord = proposeFolderSlug(`${'a'.repeat(139)} xyz`);
    expect(withWord).toHaveLength(139);
    expect(withWord.endsWith('-')).toBe(false);
  });
});

describe('folder payload validation', () => {
  it('parses a complete creation payload with proposed slug and defaults', () => {
    expect(parseFolderPayload({ name: '  Productos  ' })).toEqual({
      name: 'Productos',
      slug: 'productos',
      description: null,
      position: 0,
    });
    expect(
      parseFolderPayload({
        name: 'Campañas',
        slug: ' campanas-2026 ',
        description: '  Fotos de campaña  ',
        position: 10,
      }),
    ).toEqual({
      name: 'Campañas',
      slug: 'campanas-2026',
      description: 'Fotos de campaña',
      position: 10,
    });
  });

  it('rejects missing/over-long name, description and position', () => {
    for (const payload of [null, [], 'x', 1, {}, { name: '   ' }, { name: 42 }]) {
      const result = parseFolderPayload(payload);
      expect(result).toBeInstanceOf(ApiError);
      expect((result as ApiError).code).toBe('INVALID_FOLDER');
    }
    expect(parseFolderPayload({ name: 'a'.repeat(121) })).toBeInstanceOf(ApiError);
    expect(parseFolderPayload({ name: 'Ok', description: 'a'.repeat(401) })).toBeInstanceOf(ApiError);
    expect(parseFolderPayload({ name: 'Ok', position: -1 })).toBeInstanceOf(ApiError);
    expect(parseFolderPayload({ name: 'Ok', position: 10_001 })).toBeInstanceOf(ApiError);
    expect(parseFolderPayload({ name: 'Ok', position: 1.5 })).toBeInstanceOf(ApiError);
    expect(parseFolderPayload({ name: 'Ok', position: '1' })).toBeInstanceOf(ApiError);
    expect(parseFolderPayload({ name: 'Ok', description: 42 })).toBeInstanceOf(ApiError);
  });

  it('enforces the kebab-case slug pattern with INVALID_SLUG', () => {
    for (const slug of [
      'Mayusculas',
      'con espacios',
      '-leading',
      'trailing-',
      'doble--guion',
      'sin/barra',
      'a'.repeat(141),
      '',
    ]) {
      const result = parseFolderPayload({ name: 'Ok', slug });
      expect(result).toBeInstanceOf(ApiError);
      expect((result as ApiError).code).toBe('INVALID_SLUG');
    }
    expect(parseFolderPayload({ name: 'Ok', slug: 42 })).toBeInstanceOf(ApiError);
  });

  it('validates only present fields on PATCH and requires at least one', () => {
    expect(parseFolderPatchPayload({ position: 3 })).toEqual({ position: 3 });
    expect(parseFolderPatchPayload({ description: null })).toEqual({ description: null });
    expect(parseFolderPatchPayload({ name: '  Editada  ', slug: 'editada' })).toEqual({
      name: 'Editada',
      slug: 'editada',
    });
    const empty = parseFolderPatchPayload({});
    expect(empty).toBeInstanceOf(ApiError);
    expect((empty as ApiError).status).toBe(422);
    expect((parseFolderPatchPayload({ position: -1 }) as ApiError).code).toBe('INVALID_FOLDER');
    expect((parseFolderPatchPayload({ slug: 'Bad Slug' }) as ApiError).code).toBe('INVALID_SLUG');
  });
});

describe('folder DTOs', () => {
  const createdAt = new Date('2026-12-25T10:00:00.000Z');
  const updatedAt = new Date('2026-12-25T11:00:00.000Z');
  const row = {
    id: '123e4567-e89b-12d3-a456-426614174000',
    name: 'Productos',
    slug: 'productos',
    description: 'Fotos',
    position: 2,
    createdAt,
    updatedAt,
    deletedAt: null,
  };

  it('exposes an allowlist without deletedAt and defaults imageCount', () => {
    expect(toMediaFolderDto(row)).toEqual({
      id: row.id,
      name: 'Productos',
      slug: 'productos',
      description: 'Fotos',
      position: 2,
      imageCount: 0,
      createdAt: createdAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
    });
    expect(toMediaFolderDto({ ...row, imageCount: 7 })).toMatchObject({ imageCount: 7 });
    expect(toMediaFolderDto(row)).not.toHaveProperty('deletedAt');
    expect(toFolderAuditSnapshot({ ...row, deletedAt: createdAt })).toMatchObject({
      deletedAt: createdAt.toISOString(),
    });
    expect(toMediaFolderRef(row)).toEqual({ id: row.id, name: row.name, slug: row.slug });
  });

  it('emits folder in toMediaDto only when the row carries the relation', () => {
    const base = {
      id: row.id,
      url: 'https://pub-example.r2.dev/media/id/original.jpg',
      mimeType: 'image/jpeg',
      width: 800,
      height: 600,
      bytes: 1000,
      checksum: 'a'.repeat(64),
      alt: null,
      assignments: [],
    };
    expect(toMediaDto(base)).not.toHaveProperty('folder');
    expect(toMediaDto({ ...base, folder: null }).folder).toBeNull();
    expect(toMediaDto({ ...base, folder: toMediaFolderRef(row) }).folder).toEqual({
      id: row.id,
      name: 'Productos',
      slug: 'productos',
    });
  });
});

describe('folder cursor and list query', () => {
  const cursor = {
    position: 3,
    createdAt: new Date('2026-12-25T10:00:00.000Z'),
    id: '123e4567-e89b-12d3-a456-426614174000',
  };

  it('encodes and decodes the folder cursor', () => {
    expect(decodeFolderCursor(encodeFolderCursor(cursor))).toEqual(cursor);
    expect(decodeFolderCursor(null)).toBeNull();
    expect(decodeFolderCursor('')).toBeNull();
    for (const bad of ['not-a-cursor', 'abc.def.ghi', '3.999999999999999999999.invalid']) {
      expect(() => decodeFolderCursor(bad)).toThrow(ApiError);
    }
  });

  it('parses limit, cursor and q', () => {
    const q = parseFolderListQuery(new URLSearchParams('limit=10&q=  Promos  '));
    expect(q).toEqual({ limit: 10, cursor: null, q: 'Promos' });
    expect(parseFolderListQuery(new URLSearchParams()).limit).toBe(50);
    expect(
      parseFolderListQuery(new URLSearchParams(`cursor=${encodeFolderCursor(cursor)}`)).cursor,
    ).toEqual(cursor);
    for (const bad of ['limit=0', 'limit=101', 'limit=abc']) {
      expect(() => parseFolderListQuery(new URLSearchParams(bad))).toThrow(ApiError);
    }
  });

  it('parses the media ?folder= filter as a raw token', () => {
    expect(parseMediaListQuery(new URLSearchParams('folder=none')).folder).toBe('none');
    expect(parseMediaListQuery(new URLSearchParams('folder=productos')).folder).toBe('productos');
    expect(parseMediaListQuery(new URLSearchParams()).folder).toBeNull();
  });
});

describe('folder resolution', () => {
  const folder = {
    id: '123e4567-e89b-12d3-a456-426614174000',
    name: 'Productos',
    slug: 'productos',
  };
  let findFirst: ReturnType<typeof vi.fn>;
  let client: PrismaClientLike;

  const reset = (): void => {
    findFirst = vi.fn().mockResolvedValue(folder);
    client = { mediaFolder: { findFirst: findFirst as unknown as PrismaClientLike['mediaFolder']['findFirst'] } };
  };

  it('recognizes UUIDs', () => {
    expect(isMediaFolderUuid(folder.id)).toBe(true);
    expect(isMediaFolderUuid('not-a-uuid')).toBe(false);
  });

  it('maps absent/null/none to undefined/null without querying', async () => {
    reset();
    expect(await resolveFolderRef(client, undefined)).toBeUndefined();
    expect(await resolveFolderRef(client, null)).toBeNull();
    expect(await resolveFolderRef(client, '  NONE  ')).toBeNull();
    expect(await resolveFolderRef(client, '')).toBeNull();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('resolves by slug or UUID and rejects unknown/malformed values', async () => {
    reset();
    expect(await resolveFolderRef(client, 'productos')).toEqual(folder);
    expect(findFirst).toHaveBeenCalledWith({
      where: { slug: 'productos', deletedAt: null },
      select: { id: true, slug: true, name: true },
    });
    expect(await resolveFolderRef(client, folder.id)).toEqual(folder);
    expect(findFirst).toHaveBeenLastCalledWith({
      where: { id: folder.id, deletedAt: null },
      select: { id: true, slug: true, name: true },
    });
    findFirst.mockResolvedValueOnce(null);
    await expect(resolveFolderRef(client, 'desconocida')).rejects.toMatchObject({
      status: 404,
      code: 'FOLDER_NOT_FOUND',
    });
    await expect(resolveFolderRef(client, 42)).rejects.toMatchObject({
      status: 422,
      code: 'INVALID_FOLDER',
    });
  });
});

describe('slug unique violation detection', () => {
  it('recognizes media_folders_slug_key', () => {
    expect(
      isSlugUniqueViolation({ code: 'P2002', meta: { target: 'media_folders_slug_key' } }),
    ).toBe(true);
    expect(isSlugUniqueViolation({ code: 'P2002', meta: { target: ['slug'] } })).toBe(true);
    expect(isSlugUniqueViolation({ code: 'P2002', meta: { target: 'media_storage_key_key' } })).toBe(
      false,
    );
    expect(isSlugUniqueViolation({ code: 'P2003' })).toBe(false);
  });
});
