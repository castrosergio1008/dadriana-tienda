import { ApiError, jsonResponse, newRequestId, okEnvelope } from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  isMediaFolderUuid,
  parseFolderPatchPayload,
  resolveFolderRef,
  toFolderAuditSnapshot,
  toMediaFolderDto,
} from '@/lib/media-folders';
import {
  assertMediaAdminEnabled,
  authenticateMutation,
  authenticateRead,
  enforceApiRateLimit,
  isForeignKeyViolation,
  isNotFoundError as isPrismaNotFoundError,
  isSlugUniqueViolation,
  rateLimitedResponse,
  readJsonBody,
  routeErrorResponse,
  writeAudit,
} from '@/lib/media-route-utils';
import { getMediaRuntime } from '@/lib/media-runtime';

export const runtime = 'nodejs';
export const maxDuration = 30;

type RouteContext = { params: Promise<{ id: string }> };

function parseFolderId(id: string): string {
  if (!isMediaFolderUuid(id)) {
    throw new ApiError(422, 'INVALID_FOLDER', 'The folder id must be a UUID.');
  }
  return id;
}

function parseReassignTo(body: unknown): string | null | undefined {
  if (body === null || body === undefined) return undefined;
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(422, 'INVALID_FOLDER', 'The request body is not valid.');
  }
  const record = body as Record<string, unknown>;
  if (!('reassignTo' in record)) return undefined;
  const value = record.reassignTo;
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new ApiError(422, 'INVALID_FOLDER', 'The reassignTo value is not valid.');
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === 'none') return null;
  return trimmed;
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const mediaRuntime = getMediaRuntime();
    assertMediaAdminEnabled(mediaRuntime.env);
    const session = await authenticateRead(request, mediaRuntime);

    const apiLimit = await enforceApiRateLimit(mediaRuntime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    const folderId = parseFolderId(id);
    const folder = await mediaRuntime.prisma.mediaFolder.findFirst({
      where: { id: folderId, deletedAt: null },
    });
    if (folder === null) {
      throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
    }
    const imageCount = await mediaRuntime.prisma.media.count({ where: { folderId: folder.id } });
    return jsonResponse(okEnvelope(toMediaFolderDto({ ...folder, imageCount })), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'media-folder-get');
  }
}

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const mediaRuntime = getMediaRuntime();
    assertMediaAdminEnabled(mediaRuntime.env);
    const session = await authenticateMutation(request, mediaRuntime);

    const apiLimit = await enforceApiRateLimit(mediaRuntime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    const folderId = parseFolderId(id);
    const body = await readJsonBody(request);
    const patch = parseFolderPatchPayload(body);
    if (patch instanceof ApiError) throw patch;

    const existing = await mediaRuntime.prisma.mediaFolder.findFirst({
      where: { id: folderId, deletedAt: null },
    });
    if (existing === null) {
      throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
    }

    if (patch.slug !== undefined && patch.slug !== existing.slug) {
      const conflict = await mediaRuntime.prisma.mediaFolder.findFirst({
        where: { slug: patch.slug, deletedAt: null, id: { not: folderId } },
        select: { id: true },
      });
      if (conflict !== null) {
        throw new ApiError(409, 'FOLDER_SLUG_CONFLICT', 'The folder slug is already in use.');
      }
    }

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: mediaRuntime.env.behindCloudflare }),
      mediaRuntime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    try {
      await mediaRuntime.prisma.$transaction(async (tx) => {
        const updated = await tx.mediaFolder.update({
          where: { id: folderId },
          data: {
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.slug !== undefined ? { slug: patch.slug } : {}),
            ...(patch.description !== undefined ? { description: patch.description } : {}),
            ...(patch.position !== undefined ? { position: patch.position } : {}),
          },
        });
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'folder.update',
          entityType: 'media_folder',
          entityId: folderId,
          before: toFolderAuditSnapshot(existing),
          after: toFolderAuditSnapshot(updated),
          userAgent,
          ipHash,
        });
      });
    } catch (error) {
      if (isSlugUniqueViolation(error)) {
        throw new ApiError(409, 'FOLDER_SLUG_CONFLICT', 'The folder slug is already in use.');
      }
      if (isPrismaNotFoundError(error)) {
        throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
      }
      throw error;
    }

    const updated = await mediaRuntime.prisma.mediaFolder.findFirst({
      where: { id: folderId, deletedAt: null },
    });
    if (updated === null) {
      throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
    }
    const imageCount = await mediaRuntime.prisma.media.count({ where: { folderId } });
    return jsonResponse(okEnvelope(toMediaFolderDto({ ...updated, imageCount })), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'media-folder-patch');
  }
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const mediaRuntime = getMediaRuntime();
    assertMediaAdminEnabled(mediaRuntime.env);
    const session = await authenticateMutation(request, mediaRuntime);

    const apiLimit = await enforceApiRateLimit(mediaRuntime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    const folderId = parseFolderId(id);

    // Body is optional; an empty body is treated as no reassignment.
    let rawBody: unknown = undefined;
    const contentType = request.headers.get('content-type') ?? '';
    const rawText = await request.text();
    if (rawText.trim().length === 0) {
      rawBody = undefined;
    } else if (contentType.includes('application/json') || rawText.trim().startsWith('{')) {
      try {
        rawBody = JSON.parse(rawText) as unknown;
      } catch {
        throw new ApiError(400, 'INVALID_REQUEST', 'The request body must be valid JSON.');
      }
    } else {
      throw new ApiError(400, 'INVALID_REQUEST', 'The request body must be valid JSON.');
    }
    const reassignTo = parseReassignTo(rawBody);

    const existing = await mediaRuntime.prisma.mediaFolder.findFirst({
      where: { id: folderId, deletedAt: null },
    });
    if (existing === null) {
      throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
    }

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: mediaRuntime.env.behindCloudflare }),
      mediaRuntime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    let reassignedCount = 0;
    try {
      await mediaRuntime.prisma.$transaction(async (tx) => {
        // Serialize delete vs concurrent assigns/moves (TOCTOU): lock the active
        // folder row so a concurrent upload/move cannot resolve it as active and
        // then commit a media.folderId pointing at a soft-deleted folder.
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "media_folders"
          WHERE id = ${folderId}::uuid AND "deleted_at" IS NULL
          FOR UPDATE
        `;
        if (locked.length === 0) {
          throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
        }

        const imageCount = await tx.media.count({ where: { folderId } });
        let destinationId: string | null = null;

        if (imageCount > 0) {
          if (reassignTo === undefined) {
            throw new ApiError(
              409,
              'FOLDER_IN_USE',
              'The folder contains images and cannot be deleted.',
              { imageCount },
            );
          }
          if (reassignTo === null) {
            destinationId = null;
          } else {
            const destination = await resolveFolderRef(tx, reassignTo);
            if (destination === null || destination === undefined) {
              // 'none'/null resolved to null: allowed.
              destinationId = null;
            } else {
              if (destination.id === folderId) {
                throw new ApiError(422, 'INVALID_FOLDER', 'The folder cannot be reassigned to itself.');
              }
              // Lock destination too so it cannot be soft-deleted mid-reassign.
              const destActive = await tx.$queryRaw<Array<{ id: string }>>`
                SELECT id FROM "media_folders"
                WHERE id = ${destination.id}::uuid AND "deleted_at" IS NULL
                FOR UPDATE
              `;
              if (destActive.length === 0) {
                throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
              }
              destinationId = destination.id;
            }
          }
          const moved = await tx.media.updateMany({
            where: { folderId },
            data: { folderId: destinationId },
          });
          reassignedCount = moved.count;
        } else if (reassignTo !== undefined && reassignTo !== null) {
          // Validate destination even when empty, to fail clearly (optional but safe).
          const destination = await resolveFolderRef(tx, reassignTo);
          if (destination !== null && destination !== undefined && destination.id === folderId) {
            throw new ApiError(422, 'INVALID_FOLDER', 'The folder cannot be reassigned to itself.');
          }
          destinationId = destination === null || destination === undefined ? null : destination.id;
        }

        const deletedAt = new Date();
        const marked = await tx.mediaFolder.updateMany({
          where: { id: folderId, deletedAt: null },
          data: { deletedAt },
        });
        if (marked.count === 0) {
          throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
        }
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'folder.delete',
          entityType: 'media_folder',
          entityId: folderId,
          before: toFolderAuditSnapshot(existing),
          after: {
            ...toFolderAuditSnapshot({ ...existing, deletedAt }),
            reassignedCount,
            reassignedTo: destinationId,
          },
          userAgent,
          ipHash,
        });
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        // Concurrent insert raced the pre-check; report as controlled conflict.
        throw new ApiError(
          409,
          'FOLDER_IN_USE',
          'The folder contains images and cannot be deleted.',
        );
      }
      if (isPrismaNotFoundError(error)) {
        throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder was not found.');
      }
      throw error;
    }

    return jsonResponse(okEnvelope({ deleted: true, reassignedCount }), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'media-folder-delete');
  }
}
