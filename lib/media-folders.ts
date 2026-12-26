// DD-MEDIA-02: media folder domain rules, validation and projections.
//
// Pure validation/mapping plus the folder resolver used by the admin routes.
// No route plumbing or storage access here: handlers add auth, transactions and
// audit on top. Everything in this module is server-only.

import 'server-only';

import type { Prisma } from '@prisma/client';

import type { MediaFolderDto, MediaFolderRef } from './admin-api';
import { ApiError } from './admin-errors';

export const MEDIA_FOLDER_RULES = {
  slugPattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  maxSlugLength: 140,
  maxNameLength: 120,
  maxDescriptionLength: 400,
  maxQLength: 100,
  maxPosition: 10_000,
  defaultListLimit: 50,
  maxListLimit: 100,
} as const;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MediaFolderPayload = {
  name: string;
  slug?: string;
  description?: string | null;
  position?: number;
};

export type MediaFolderPatchPayload = Partial<MediaFolderPayload>;

export type FolderCursor = {
  position: number;
  createdAt: Date;
  id: string;
};

export type MediaFolderListQuery = {
  limit: number;
  cursor: FolderCursor | null;
  q: string | null;
};

export type MediaFolderRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  position: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
  imageCount?: number;
};

type UnknownRecord = { readonly [key: string]: unknown };

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidFolder(message: string, details?: unknown): ApiError {
  return new ApiError(422, 'INVALID_FOLDER', message, details);
}

export function isMediaFolderUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/**
 * Builds a deterministic kebab-case slug proposal from a folder name:
 * accents/ñ are folded, unsafe runs become one hyphen, edges trimmed.
 * Fallback is `carpeta` (never `producto`).
 */
export function proposeFolderSlug(name: string): string {
  const folded = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const candidate = folded
    .slice(0, MEDIA_FOLDER_RULES.maxSlugLength)
    .replace(/-+$/g, '');
  return candidate.length > 0 ? candidate : 'carpeta';
}

function readRequiredText(
  record: UnknownRecord,
  field: string,
  maxLength: number,
): string | ApiError {
  const value = record[field];
  if (typeof value !== 'string') {
    return invalidFolder(`The ${field} field is required.`, { field });
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return invalidFolder(`The ${field} field is required.`, { field });
  }
  if (trimmed.length > maxLength) {
    return invalidFolder(`The ${field} field is too long.`, { field, maxLength });
  }
  return trimmed;
}

function readOptionalText(
  record: UnknownRecord,
  field: string,
  maxLength: number,
): string | null | ApiError {
  const value = record[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    return invalidFolder(`The ${field} field is not valid.`, { field });
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > maxLength) {
    return invalidFolder(`The ${field} field is too long.`, { field, maxLength });
  }
  return trimmed;
}

function readPosition(record: UnknownRecord): number | ApiError {
  const value = record.position;
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > MEDIA_FOLDER_RULES.maxPosition
  ) {
    return invalidFolder('The position field is not valid.', { field: 'position' });
  }
  return value;
}

function readSlug(record: UnknownRecord): string | ApiError | undefined {
  if (record.slug === undefined) return undefined;
  if (typeof record.slug !== 'string') {
    return invalidFolder('The slug is not valid.', { field: 'slug' });
  }
  const trimmed = record.slug.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MEDIA_FOLDER_RULES.maxSlugLength ||
    !MEDIA_FOLDER_RULES.slugPattern.test(trimmed)
  ) {
    return new ApiError(422, 'INVALID_SLUG', 'The slug is not valid.', { field: 'slug' });
  }
  return trimmed;
}

/** Validates a complete folder creation payload. */
export function parseFolderPayload(input: unknown): MediaFolderPayload | ApiError {
  if (!isRecord(input)) {
    return invalidFolder('The folder payload must be an object.');
  }

  const name = readRequiredText(input, 'name', MEDIA_FOLDER_RULES.maxNameLength);
  if (name instanceof ApiError) return name;

  const explicitSlug = readSlug(input);
  if (explicitSlug instanceof ApiError) return explicitSlug;
  const slug = explicitSlug ?? proposeFolderSlug(name);
  if (!MEDIA_FOLDER_RULES.slugPattern.test(slug)) {
    return new ApiError(422, 'INVALID_SLUG', 'The slug is not valid.', { field: 'slug' });
  }

  const description = readOptionalText(
    input,
    'description',
    MEDIA_FOLDER_RULES.maxDescriptionLength,
  );
  if (description instanceof ApiError) return description;

  let position = 0;
  if (input.position !== undefined) {
    const parsed = readPosition(input);
    if (parsed instanceof ApiError) return parsed;
    position = parsed;
  }

  return { name, slug, description, position };
}

/** Validates a PATCH payload: only present fields are validated and returned. */
export function parseFolderPatchPayload(input: unknown): MediaFolderPatchPayload | ApiError {
  if (!isRecord(input)) {
    return invalidFolder('The folder payload must be an object.');
  }

  const result: MediaFolderPatchPayload = {};
  let hasField = false;

  if (input.name !== undefined) {
    const name = readRequiredText(input, 'name', MEDIA_FOLDER_RULES.maxNameLength);
    if (name instanceof ApiError) return name;
    result.name = name;
    hasField = true;
  }
  if (input.slug !== undefined) {
    const slug = readSlug(input);
    if (slug instanceof ApiError) return slug;
    result.slug = slug;
    hasField = true;
  }
  if (input.description !== undefined) {
    const description = readOptionalText(
      input,
      'description',
      MEDIA_FOLDER_RULES.maxDescriptionLength,
    );
    if (description instanceof ApiError) return description;
    result.description = description;
    hasField = true;
  }
  if (input.position !== undefined) {
    const position = readPosition(input);
    if (position instanceof ApiError) return position;
    result.position = position;
    hasField = true;
  }

  if (!hasField) {
    return invalidFolder('The folder payload must include at least one field.');
  }
  return result;
}

export function toMediaFolderRef(row: { id: string; name: string; slug: string }): MediaFolderRef {
  return { id: row.id, name: row.name, slug: row.slug };
}

/** Admin projection: never exposes deletedAt. */
export function toMediaFolderDto(row: MediaFolderRow): MediaFolderDto {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    position: row.position,
    imageCount: row.imageCount ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Content snapshot stored in AdminAudit.before/after (no storage keys). */
export function toFolderAuditSnapshot(row: MediaFolderRow): Record<string, unknown> {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    position: row.position,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

function parseFolderLimit(value: string | null): number {
  if (value === null || value.trim().length === 0) return MEDIA_FOLDER_RULES.defaultListLimit;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The limit must be a positive integer.');
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MEDIA_FOLDER_RULES.maxListLimit) {
    throw new ApiError(
      400,
      'INVALID_REQUEST',
      `The limit must be between 1 and ${MEDIA_FOLDER_RULES.maxListLimit}.`,
    );
  }
  return parsed;
}

function parseFolderQ(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.slice(0, MEDIA_FOLDER_RULES.maxQLength);
}

/** Encodes folder cursor as base64url (position, createdAt millis, id). */
export function encodeFolderCursor(cursor: FolderCursor): string {
  const payload = `${cursor.position}.${cursor.createdAt.getTime()}.${cursor.id}`;
  return Buffer.from(payload, 'utf8').toString('base64url');
}

/** Decodes an opaque folder cursor. Malformed values are a client error. */
export function decodeFolderCursor(value: string | null): FolderCursor | null {
  if (value === null || value.trim().length === 0) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(value.trim(), 'base64url').toString('utf8');
  } catch {
    throw new ApiError(400, 'INVALID_REQUEST', 'The cursor is not valid.');
  }
  // position.createdAtMillis.uuid (uuid contains no dots)
  const match = /^(-?\d+)\.(\d+)\.([0-9a-f-]{36})$/i.exec(decoded);
  if (match === null) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The cursor is not valid.');
  }
  const positionText = match[1] ?? '';
  const millisText = match[2] ?? '';
  const id = match[3] ?? '';
  if (!/^-?\d+$/.test(positionText) || !/^\d+$/.test(millisText) || !UUID_PATTERN.test(id)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The cursor is not valid.');
  }
  const position = Number.parseInt(positionText, 10);
  const millis = Number.parseInt(millisText, 10);
  if (
    !Number.isInteger(position) ||
    position < 0 ||
    position > MEDIA_FOLDER_RULES.maxPosition ||
    !Number.isFinite(millis) ||
    millis < 0
  ) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The cursor is not valid.');
  }
  const createdAt = new Date(millis);
  if (Number.isNaN(createdAt.getTime())) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The cursor is not valid.');
  }
  return { position, createdAt, id };
}

export function parseFolderListQuery(searchParams: URLSearchParams): MediaFolderListQuery {
  return {
    limit: parseFolderLimit(searchParams.get('limit')),
    cursor: decodeFolderCursor(searchParams.get('cursor')),
    q: parseFolderQ(searchParams.get('q')),
  };
}

/**
 * Resolves a folder reference from a client value.
 * - undefined => `undefined` (field absent: keep current / no filter)
 * - null / 'none' / '' => `null` (explicit "Sin carpeta")
 * - UUID or slug => active folder row
 *
 * Returns the folder id for persistence, or null for "Sin carpeta".
 */
export async function resolveFolderRef(
  prisma: Prisma.TransactionClient | PrismaClientLike,
  value: unknown,
): Promise<{ id: string; slug: string; name: string } | null | undefined> {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new ApiError(422, 'INVALID_FOLDER', 'The folder value is not valid.');
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === 'none') return null;

  const byId = UUID_PATTERN.test(trimmed);
  const folder = await prisma.mediaFolder.findFirst({
    where: byId
      ? { id: trimmed, deletedAt: null }
      : { slug: trimmed, deletedAt: null },
    select: { id: true, slug: true, name: true },
  });
  if (folder === null) {
    throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
  }
  return folder;
}

/** Minimal Prisma-like shape accepted by resolveFolderRef. */
export type PrismaClientLike = {
  mediaFolder: {
    findFirst(args: {
      where: { id?: string; slug?: string; deletedAt: null };
      select: { id: true; slug: true; name: true };
    }): Promise<{ id: string; slug: string; name: string } | null>;
  };
};
