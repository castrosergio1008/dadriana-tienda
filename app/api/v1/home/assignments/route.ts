import { ApiError, jsonResponse, newRequestId, okEnvelope } from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  parseAssignmentsPayload,
  toHomeAssignmentDto,
  type HomeAssignmentDto,
} from '@/lib/media-content';
import {
  assertMediaAdminEnabled,
  authenticateMutation,
  authenticateRead,
  enforceApiRateLimit,
  isForeignKeyViolation,
  isSlotUniqueViolation,
  rateLimitedResponse,
  readJsonBody,
  routeErrorResponse,
  writeAudit,
} from '@/lib/media-route-utils';
import { getMediaRuntime } from '@/lib/media-runtime';

export const runtime = 'nodejs';
export const maxDuration = 30;

async function listHomeAssignments(): Promise<HomeAssignmentDto[]> {
  const runtime = getMediaRuntime();
  const rows = await runtime.prisma.mediaAssignment.findMany({
    where: { scope: 'HOME' },
    include: { media: true },
    orderBy: [{ slot: 'asc' }, { position: 'asc' }],
  });
  return rows.map((row) =>
    toHomeAssignmentDto({
      mediaId: row.mediaId,
      slot: row.slot,
      position: row.position,
      refKey: row.refKey,
      alt: row.alt,
      media: {
        url: row.media.url,
        mimeType: row.media.mimeType,
        width: row.media.width,
        height: row.media.height,
        bytes: row.media.bytes,
        alt: row.media.alt,
      },
    }),
  );
}

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateRead(request, runtime);
    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const assignments = await listHomeAssignments();
    return jsonResponse(okEnvelope({ assignments }), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'home-assignments');
  }
}

export async function PUT(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);
    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const assignments = parseAssignmentsPayload(await readJsonBody(request));

    const mediaIds = [...new Set(assignments.map((item) => item.mediaId))];
    const found =
      mediaIds.length === 0
        ? []
        : await runtime.prisma.media.findMany({
            where: { id: { in: mediaIds } },
            select: { id: true },
          });
    if (found.length !== mediaIds.length) {
      throw new ApiError(
        422,
        'INVALID_MEDIA_ID',
        'One or more media items do not exist.',
      );
    }

    const before = await listHomeAssignments();
    // SEC-017/M5: the Home save records who changed it and from where.
    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    try {
      await runtime.prisma.$transaction(async (tx) => {
        // PUT is a full replacement of the Home assignments, executed atomically.
        await tx.mediaAssignment.deleteMany({ where: { scope: 'HOME' } });
        for (const item of assignments) {
          await tx.mediaAssignment.create({
            data: {
              mediaId: item.mediaId,
              scope: 'HOME',
              slot: item.slot,
              position: item.position,
              refKey: item.refKey,
              alt: item.alt,
            },
          });
        }
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'home.assignments.save',
          entityType: 'home',
          before,
          after: assignments.map((item) => ({
            mediaId: item.mediaId,
            slot: item.slot,
            position: item.position,
            refKey: item.refKey,
            alt: item.alt,
          })),
          userAgent,
          ipHash,
        });
      });
    } catch (error) {
      // Unique conflicts (P2002) are a 409; a referential failure (P2003)
      // means a media id disappeared between the pre-check and the insert.
      if (isSlotUniqueViolation(error)) {
        throw new ApiError(
          409,
          'SLOT_CONFLICT',
          'The assignments conflict with the current Home state.',
        );
      }
      if (isForeignKeyViolation(error)) {
        throw new ApiError(
          422,
          'INVALID_MEDIA_ID',
          'One or more media items do not exist.',
        );
      }
      throw error;
    }

    const after = await listHomeAssignments();
    return jsonResponse(okEnvelope({ assignments: after }), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'home-assignments');
  }
}
