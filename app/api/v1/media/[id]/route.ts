import { ApiError, jsonResponse, logStructured, newRequestId, okEnvelope } from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  assertMediaAdminEnabled,
  authenticateMutation,
  enforceApiRateLimit,
  isForeignKeyViolation,
  isNotFoundError as isPrismaNotFoundError,
  rateLimitedResponse,
  readJsonBody,
  routeErrorResponse,
  writeAudit,
} from '@/lib/media-route-utils';
import {
  assertMediaNotAssigned,
  isMediaUuid,
  toMediaDto,
  validateAltField,
} from '@/lib/media-content';
import { resolveFolderRef } from '@/lib/media-folders';
import { getMediaRuntime } from '@/lib/media-runtime';
import { isNotFoundError as isObjectNotFoundError, type StorageAdapter } from '@/lib/media-storage';

export const runtime = 'nodejs';
export const maxDuration = 30;

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Deletes a stored object with one retry. A 404 is success (idempotent
 * delete); any other failure is reported so the caller can keep the row.
 */
async function deleteObjectWithRetry(
  storage: StorageAdapter,
  key: string,
): Promise<{ ok: true } | { ok: false; errorType: string }> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await storage.delete(key);
      return { ok: true };
    } catch (error) {
      if (isObjectNotFoundError(error)) return { ok: true };
      if (attempt === 1) {
        return {
          ok: false,
          errorType: error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name)
            ? error.name
            : 'UnknownError',
        };
      }
    }
  }
  return { ok: false, errorType: 'UnknownError' };
}

export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    if (!isMediaUuid(id)) {
      throw new ApiError(422, 'INVALID_MEDIA_ID', 'The media id must be a UUID.');
    }

    const body = await readJsonBody(request);
    const record =
      typeof body === 'object' && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : null;
    const hasAlt = record !== null && 'alt' in record;
    const hasFolder = record !== null && 'folder' in record;
    if (!hasAlt && !hasFolder) {
      throw new ApiError(422, 'INVALID_REQUEST', 'At least one of alt or folder is required.');
    }
    // `null` clears the alt text; an absent/empty string normalizes to null.
    const alt = hasAlt && record !== null ? validateAltField(record.alt) : undefined;
    // DD-MEDIA-02: resolve folder in the caller's context before mutating.
    const resolvedFolder = hasFolder && record !== null
      ? await resolveFolderRef(runtime.prisma, record.folder)
      : undefined;
    const folderId = resolvedFolder === undefined ? undefined : (resolvedFolder?.id ?? null);

    const existing = await runtime.prisma.media.findUnique({
      where: { id },
      include: {
        folder: { select: { id: true, name: true, slug: true } },
        assignments: true,
      },
    });
    if (existing === null) {
      throw new ApiError(404, 'NOT_FOUND', 'The media item was not found.');
    }

    // SEC-017/M5: the alt/folder edits record the same identity context as delete.
    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    try {
      await runtime.prisma.$transaction(async (tx) => {
        if (folderId !== undefined && folderId !== null) {
          // Re-validate under lock so a concurrent folder delete cannot leave
          // this media attached to a soft-deleted folder (TOCTOU).
          const active = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "media_folders"
            WHERE id = ${folderId}::uuid AND "deleted_at" IS NULL
            FOR UPDATE
          `;
          if (active.length === 0) {
            throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
          }
        }
        await tx.media.update({
          where: { id },
          data: {
            ...(alt !== undefined ? { alt } : {}),
            ...(folderId !== undefined ? { folderId } : {}),
          },
        });
        if (alt !== undefined) {
          await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
            action: 'media.alt',
            entityType: 'media',
            entityId: id,
            before: { alt: existing.alt },
            after: { alt },
            userAgent,
            ipHash,
          });
        }
        if (folderId !== undefined) {
          await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
            action: 'media.folder',
            entityType: 'media',
            entityId: id,
            before: {
              folderId: existing.folderId,
              folderSlug: existing.folder?.slug ?? null,
            },
            after: {
              folderId,
              folderSlug: resolvedFolder?.slug ?? null,
            },
            userAgent,
            ipHash,
          });
        }
      });
    } catch (error) {
      if (isPrismaNotFoundError(error)) {
        throw new ApiError(404, 'NOT_FOUND', 'The media item was not found.');
      }
      if (isForeignKeyViolation(error)) {
        throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
      }
      throw error;
    }

    const updated = await runtime.prisma.media.findUnique({
      where: { id },
      include: {
        folder: { select: { id: true, name: true, slug: true } },
        assignments: true,
      },
    });
    return jsonResponse(okEnvelope(toMediaDto(updated ?? existing)), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'media-patch');
  }
}

export async function DELETE(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    if (!isMediaUuid(id)) {
      throw new ApiError(422, 'INVALID_MEDIA_ID', 'The media id must be a UUID.');
    }

    const existing = await runtime.prisma.media.findUnique({
      where: { id },
      include: { assignments: true },
    });
    if (existing === null) {
      throw new ApiError(404, 'NOT_FOUND', 'The media item was not found.');
    }
    // OB-8 / DD-PROD-LINE-01 RF-PL-09: an assigned medium or a line banner
    // must be detached before deletion. Check the banner FK before touching
    // storage so the object is never deleted while a line still references it.
    const bannerCount = await runtime.prisma.productLine.count({
      where: { bannerMediaId: id },
    });
    assertMediaNotAssigned(existing.assignments.length + bannerCount);

    // SEC-011: honour CF-Connecting-IP only when the request provably entered
    // through Cloudflare, exactly like the other mutations.
    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    if (runtime.storage !== null) {
      // Delete the object FIRST. If it cannot be deleted the row is kept so
      // reconcile-media.mjs can repair it; deleting the row first would lose
      // the reference needed for reconciliation (M2/M7).
      const deletion = await deleteObjectWithRetry(runtime.storage, existing.storageKey);
      if (!deletion.ok) {
        const errorType = deletion.errorType;
        await writeAudit(runtime.prisma, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'media.object_delete_failed',
          entityType: 'media',
          entityId: id,
          before: { url: existing.url, bytes: existing.bytes },
          after: { errorType },
          userAgent,
          ipHash,
        }).catch(() => undefined);
        logStructured('media_object_delete_failed', {
          component: 'media-delete',
          requestId,
          errorType,
          ipHash,
        });
        throw new ApiError(
          500,
          'STORAGE_FAILED',
          'The stored object could not be deleted; the media row was kept.',
        );
      }
    }

    try {
      await runtime.prisma.$transaction(async (tx) => {
        // Re-check inside the transaction: closes the check-then-act window
        // between the read above and the row delete, including line banners.
        const [assigned, banners] = await Promise.all([
          tx.mediaAssignment.count({ where: { mediaId: id } }),
          tx.productLine.count({ where: { bannerMediaId: id } }),
        ]);
        assertMediaNotAssigned(assigned + banners);
        await tx.media.delete({ where: { id } });
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'media.delete',
          entityType: 'media',
          entityId: id,
          before: {
            url: existing.url,
            mimeType: existing.mimeType,
            bytes: existing.bytes,
            checksum: existing.checksum,
          },
          userAgent,
          ipHash,
        });
      });
    } catch (error) {
      if (isPrismaNotFoundError(error)) {
        throw new ApiError(404, 'NOT_FOUND', 'The media item was not found.');
      }
      if (isForeignKeyViolation(error)) {
        throw new ApiError(
          409,
          'MEDIA_ASSIGNED',
          'The media item is referenced and cannot be deleted.',
        );
      }
      throw error;
    }

    return jsonResponse(okEnvelope({ id }), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'media-delete');
  }
}
