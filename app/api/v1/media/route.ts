import { randomUUID } from 'node:crypto';

import type { Prisma } from '@prisma/client';

import { ApiError, jsonResponse, newRequestId, okEnvelope } from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  buildMediaUrl,
  buildStorageKey,
  expandHeroAssignment,
  parseUploadAssignment,
  toMediaDto,
  type MediaAssignmentInput,
} from '@/lib/media-content';
import {
  encodeMediaCursor,
  parseMediaListQuery,
} from '@/lib/media-pagination';
import { resolveFolderRef } from '@/lib/media-folders';
import { MEDIA_LIMITS, sanitizeImage } from '@/lib/media-validation';
import {
  assertMediaAdminEnabled,
  assertUploadEnabled,
  authenticateMutation,
  authenticateRead,
  enforceApiRateLimit,
  isIdempotencyUniqueViolation,
  isSlotUniqueViolation,
  parseOptionalFormPosition,
  rateLimitedResponse,
  readIdempotencyKey,
  routeErrorResponse,
  writeAudit,
} from '@/lib/media-route-utils';
import { buildUploadKey, RATE_LIMITS } from '@/lib/media-rate-limit';
import { getMediaRuntime } from '@/lib/media-runtime';
import {
  computeChecksumSha256Base64,
  StorageError,
  type PutObjectInput,
} from '@/lib/media-storage';

export const runtime = 'nodejs';
export const maxDuration = 30;

/**
 * Cursor-paginated media list (B2.1). Never uses an offset: `createdAt DESC,
 * id DESC` plus a `(createdAt, id)` cursor keeps the walk stable while uploads
 * and deletes happen between requests. The DTO is the same one used by the
 * upload/patch responses, so `storageKey` never leaves this handler.
 */
export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateRead(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const query = parseMediaListQuery(new URL(request.url).searchParams);

    // DD-MEDIA-02: resolve folder filter (?folder=none|<slug>).
    let folderFilterId: string | null | undefined;
    if (query.folder !== null) {
      if (query.folder.toLowerCase() === 'none') {
        folderFilterId = null;
      } else {
        const folder = await runtime.prisma.mediaFolder.findFirst({
          where: { slug: query.folder, deletedAt: null },
          select: { id: true },
        });
        if (folder === null) {
          throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
        }
        folderFilterId = folder.id;
      }
    }

    const cursorFilter: Prisma.MediaWhereInput | null = query.cursor === null
      ? null
      : {
          OR: [
            { createdAt: { lt: query.cursor.createdAt } },
            {
              AND: [
                { createdAt: query.cursor.createdAt },
                { id: { lt: query.cursor.id } },
              ],
            },
          ],
        };
    const andFilters: Prisma.MediaWhereInput[] = [];
    if (cursorFilter !== null) andFilters.push(cursorFilter);
    if (folderFilterId !== undefined) andFilters.push({ folderId: folderFilterId });

    const where: Prisma.MediaWhereInput = {
      ...(query.slot === null ? {} : { assignments: { some: { slot: query.slot } } }),
      ...(andFilters.length === 0 ? {} : { AND: andFilters }),
    };

    const rows = await runtime.prisma.media.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      include: {
        folder: { select: { id: true, name: true, slug: true } },
        assignments: true,
      },
    });

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && lastRow !== undefined
        ? encodeMediaCursor({ createdAt: lastRow.createdAt, id: lastRow.id })
        : null;

    return jsonResponse(
      okEnvelope({
        items: pageRows.map((row) => toMediaDto(row, { preferredSlot: query.slot })),
        nextCursor,
      }),
      { status: 200 },
    );
  } catch (error) {
    return routeErrorResponse(error, requestId, 'media-list');
  }
}

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    assertUploadEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const uploadLimit = await runtime.rateLimiter.hit(
      buildUploadKey(session.jti),
      RATE_LIMITS.uploadPerSessionPerHour.limit,
      RATE_LIMITS.uploadPerSessionPerHour.windowSeconds,
    );
    if (!uploadLimit.allowed) return rateLimitedResponse(uploadLimit);

    const contentLength = request.headers.get('content-length');
    if (contentLength !== null) {
      const parsed = Number(contentLength);
      if (Number.isFinite(parsed) && parsed > MEDIA_LIMITS.maxBytes) {
        throw new ApiError(413, 'TOO_LARGE', 'The uploaded file exceeds the 4 MiB limit.');
      }
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      throw new ApiError(400, 'INVALID_REQUEST', 'The multipart payload is not valid.');
    }

    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new ApiError(400, 'INVALID_REQUEST', 'A file field is required.');
    }
    if (file.size > MEDIA_LIMITS.maxBytes) {
      throw new ApiError(413, 'TOO_LARGE', 'The uploaded file exceeds the 4 MiB limit.');
    }
    const input = Buffer.from(await file.arrayBuffer());
    if (input.length > MEDIA_LIMITS.maxBytes) {
      throw new ApiError(413, 'TOO_LARGE', 'The uploaded file exceeds the 4 MiB limit.');
    }

    // Validate the idempotency key before paying for sharp or slot parsing.
    const idempotencyKey = readIdempotencyKey(request.headers);

    // DD-MEDIA-02: resolve optional folder before sharp to fail cheap.
    const rawFolder = formData.get('folder');
    const resolvedFolder = await resolveFolderRef(
      runtime.prisma,
      rawFolder === null ? undefined : rawFolder,
    );
    const folderId = resolvedFolder?.id ?? null;

    const assignmentFields = parseUploadAssignment({
      slot: formData.get('slot'),
      refKey: formData.get('refKey'),
      position: parseOptionalFormPosition(formData.get('position')),
      alt: formData.get('alt'),
    });

    const sanitized = await sanitizeImage(input);

    if (idempotencyKey !== null) {
      const existing = await runtime.prisma.media.findUnique({
        where: { idempotencyKey },
        include: {
          folder: { select: { id: true, name: true, slug: true } },
          assignments: true,
        },
      });
      if (existing !== null) {
        if (existing.checksum === sanitized.checksum) {
          return jsonResponse(okEnvelope(toMediaDto(existing)), { status: 200 });
        }
        throw new ApiError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'The idempotency key was already used with a different file.',
        );
      }
    }

    if (runtime.storage === null) {
      throw new StorageError('STORAGE_NOT_CONFIGURED', 'Image storage is not configured.');
    }

    const mediaId = randomUUID();
    const storageKey = buildStorageKey(mediaId, sanitized.extension);
    const url = buildMediaUrl(runtime.env.mediaHost, storageKey);
    const checksumSha256 = computeChecksumSha256Base64(sanitized.buffer);

    await runtime.storage.put({
      key: storageKey,
      body: sanitized.buffer,
      contentType: sanitized.mimeType,
      checksumSha256,
    } satisfies PutObjectInput);

    const assignment: MediaAssignmentInput | null = assignmentFields.assignment;
    const assignmentsToCreate = assignment === null ? [] : expandHeroAssignment(assignment);
    // SEC-017/M5: every content mutation records who did it and from where,
    // exactly like login/logout/delete.
    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);
    try {
      await runtime.prisma.$transaction(async (tx) => {
        if (folderId !== null) {
          // Re-validate under lock so a concurrent folder delete cannot leave
          // this upload attached to a soft-deleted folder (TOCTOU).
          const active = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "media_folders"
            WHERE id = ${folderId}::uuid AND "deleted_at" IS NULL
            FOR UPDATE
          `;
          if (active.length === 0) {
            throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
          }
        }
        await tx.media.create({
          data: {
            id: mediaId,
            storageKey,
            url,
            mimeType: sanitized.mimeType,
            width: sanitized.width,
            height: sanitized.height,
            bytes: sanitized.bytes,
            alt: assignment?.alt ?? null,
            checksum: sanitized.checksum,
            idempotencyKey,
            folderId,
          },
        });
        for (const item of assignmentsToCreate) {
          await tx.mediaAssignment.create({
            data: {
              mediaId,
              scope: 'HOME',
              slot: item.slot,
              position: item.position,
              refKey: item.refKey,
              alt: item.alt,
            },
          });
        }
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'media.upload',
          entityType: 'media',
          entityId: mediaId,
          after: {
            url,
            mimeType: sanitized.mimeType,
            width: sanitized.width,
            height: sanitized.height,
            bytes: sanitized.bytes,
            checksum: sanitized.checksum,
            folderId,
            folderSlug: resolvedFolder?.slug ?? null,
            slots: [...new Set(assignmentsToCreate.map((item) => item.slot))],
            position: assignment?.position ?? null,
            refKey: assignment?.refKey ?? null,
          },
          userAgent,
          ipHash,
        });
      });
    } catch (error) {
      // Compensation: the object was stored before the transaction, so a failed
      // insert must not leave an orphan in R2 (M7).
      await runtime.storage.delete(storageKey).catch(() => undefined);
      if (isIdempotencyUniqueViolation(error)) {
        throw new ApiError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'The idempotency key was already used with a different file.',
        );
      }
      if (isSlotUniqueViolation(error)) {
        throw new ApiError(
          409,
          'SLOT_CONFLICT',
          'The slot position is already taken.',
        );
      }
      throw error;
    }

    const created = await runtime.prisma.media.findUnique({
      where: { id: mediaId },
      include: {
        folder: { select: { id: true, name: true, slug: true } },
        assignments: true,
      },
    });
    // A hero upload creates both slots; report the one the caller asked for
    // instead of an arbitrary counterpart (HERO_MOBILE would otherwise show
    // HERO_DESKTOP as its primary assignment).
    return jsonResponse(okEnvelope(
      toMediaDto(created ?? {
        id: mediaId,
        url,
        mimeType: sanitized.mimeType,
        width: sanitized.width,
        height: sanitized.height,
        bytes: sanitized.bytes,
        checksum: sanitized.checksum,
        alt: assignment?.alt ?? null,
        folder: resolvedFolder ? { id: resolvedFolder.id, name: resolvedFolder.name, slug: resolvedFolder.slug } : null,
        assignments: [],
      }, { preferredSlot: assignment?.slot ?? null }),
    ), { status: 201 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'media-upload');
  }
}
