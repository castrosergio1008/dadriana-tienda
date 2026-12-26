import type { Prisma } from '@prisma/client';

import { ApiError, jsonResponse, newRequestId, okEnvelope } from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  encodeFolderCursor,
  parseFolderListQuery,
  parseFolderPayload,
  toFolderAuditSnapshot,
  toMediaFolderDto,
} from '@/lib/media-folders';
import {
  assertMediaAdminEnabled,
  authenticateMutation,
  authenticateRead,
  enforceApiRateLimit,
  isSlugUniqueViolation,
  rateLimitedResponse,
  readJsonBody,
  routeErrorResponse,
  writeAudit,
} from '@/lib/media-route-utils';
import { getMediaRuntime } from '@/lib/media-runtime';

export const runtime = 'nodejs';
export const maxDuration = 30;

function folderWhere(query: ReturnType<typeof parseFolderListQuery>): Prisma.MediaFolderWhereInput {
  const and: Prisma.MediaFolderWhereInput[] = [];
  if (query.q !== null) {
    and.push({
      OR: [
        { name: { contains: query.q, mode: 'insensitive' } },
        { slug: { contains: query.q, mode: 'insensitive' } },
      ],
    });
  }
  if (query.cursor !== null) {
    const c = query.cursor;
    and.push({
      OR: [
        { position: { gt: c.position } },
        {
          AND: [
            { position: c.position },
            { createdAt: { lt: c.createdAt } },
          ],
        },
        {
          AND: [
            { position: c.position },
            { createdAt: c.createdAt },
            { id: { lt: c.id } },
          ],
        },
      ],
    });
  }
  return {
    deletedAt: null,
    ...(and.length === 0 ? {} : { AND: and }),
  };
}

/** Cursor-paginated admin list. `imageCount` is one grouped aggregation. */
export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const mediaRuntime = getMediaRuntime();
    assertMediaAdminEnabled(mediaRuntime.env);
    const session = await authenticateRead(request, mediaRuntime);

    const apiLimit = await enforceApiRateLimit(mediaRuntime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const query = parseFolderListQuery(new URL(request.url).searchParams);
    const rows = await mediaRuntime.prisma.mediaFolder.findMany({
      where: folderWhere(query),
      orderBy: [{ position: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const counts = await mediaRuntime.prisma.media.groupBy({
      by: ['folderId'],
      where: { folderId: { in: pageRows.map((row) => row.id) } },
      _count: { _all: true },
    });
    const countByFolder = new Map<string, number>();
    for (const entry of counts) {
      if (entry.folderId !== null) countByFolder.set(entry.folderId, entry._count._all);
    }

    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && lastRow !== undefined
        ? encodeFolderCursor({
            position: lastRow.position,
            createdAt: lastRow.createdAt,
            id: lastRow.id,
          })
        : null;

    return jsonResponse(
      okEnvelope({
        items: pageRows.map((row) =>
          toMediaFolderDto({ ...row, imageCount: countByFolder.get(row.id) ?? 0 }),
        ),
        nextCursor,
      }),
      { status: 200 },
    );
  } catch (error) {
    return routeErrorResponse(error, requestId, 'media-folder-list');
  }
}

/** Creates a folder with a proposed or explicit slug and audit. */
export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const mediaRuntime = getMediaRuntime();
    assertMediaAdminEnabled(mediaRuntime.env);
    const session = await authenticateMutation(request, mediaRuntime);

    const apiLimit = await enforceApiRateLimit(mediaRuntime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const rawBody = await readJsonBody(request);
    const payload = parseFolderPayload(rawBody);
    if (payload instanceof ApiError) throw payload;

    const conflict = await mediaRuntime.prisma.mediaFolder.findFirst({
      where: { slug: payload.slug, deletedAt: null },
      select: { id: true },
    });
    if (conflict !== null) {
      throw new ApiError(409, 'FOLDER_SLUG_CONFLICT', 'The folder slug is already in use.');
    }

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: mediaRuntime.env.behindCloudflare }),
      mediaRuntime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    let createdId: string;
    try {
      createdId = await mediaRuntime.prisma.$transaction(async (tx) => {
        const created = await tx.mediaFolder.create({
          data: {
            name: payload.name,
            slug: payload.slug as string,
            description: payload.description ?? null,
            position: payload.position ?? 0,
          },
        });
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'folder.create',
          entityType: 'media_folder',
          entityId: created.id,
          after: toFolderAuditSnapshot(created),
          userAgent,
          ipHash,
        });
        return created.id;
      });
    } catch (error) {
      if (isSlugUniqueViolation(error)) {
        throw new ApiError(409, 'FOLDER_SLUG_CONFLICT', 'The folder slug is already in use.');
      }
      throw error;
    }

    const created = await mediaRuntime.prisma.mediaFolder.findUnique({ where: { id: createdId } });
    if (created === null) {
      throw new ApiError(500, 'INTERNAL', 'The folder could not be read after creation.');
    }
    return jsonResponse(okEnvelope(toMediaFolderDto({ ...created, imageCount: 0 })), { status: 201 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'media-folder-create');
  }
}
