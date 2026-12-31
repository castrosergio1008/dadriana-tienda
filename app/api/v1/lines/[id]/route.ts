import type { Prisma, PrismaClient } from '@prisma/client';

import {
  ApiError,
  jsonResponse,
  newRequestId,
  okEnvelope,
  NO_STORE_HEADERS,
} from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  parseProductLinePatchPayload,
  resolveLineBrand,
  toLineAuditSnapshot,
  toProductLineDto,
  type ProductLineRow,
} from '@/lib/product-lines';
import { UUID_PATTERN } from '@/lib/product-catalog';
import {
  assertMediaAdminEnabled,
  authenticateMutation,
  authenticateRead,
  enforceApiRateLimit,
  isForeignKeyViolation,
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

const LINE_BANNER_SELECT = {
  url: true,
  width: true,
  height: true,
} as const;

const LINE_INCLUDE = {
  banner: { select: LINE_BANNER_SELECT },
  mobileBanner: { select: LINE_BANNER_SELECT },
} as const;

type LiveLine = Prisma.ProductLineGetPayload<{
  include: typeof LINE_INCLUDE;
}>;

function requireLineId(id: string): void {
  if (!UUID_PATTERN.test(id)) {
    throw new ApiError(422, 'INVALID_LINE', 'The line id must be a UUID.');
  }
}

async function findLiveLine(
  prisma: PrismaClient,
  id: string,
): Promise<LiveLine | null> {
  return prisma.productLine.findFirst({
    where: { id, deletedAt: null },
    include: LINE_INCLUDE,
  });
}

async function toLineDto(prisma: PrismaClient, row: LiveLine): Promise<ReturnType<typeof toProductLineDto>> {
  const productCount = await prisma.product.count({
    where: { lineId: row.id, deletedAt: null },
  });
  return toProductLineDto({ ...(row as ProductLineRow), productCount });
}

/** GET /api/v1/lines/[id] */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateRead(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    requireLineId(id);

    const row = await findLiveLine(runtime.prisma, id);
    if (row === null) {
      throw new ApiError(404, 'LINE_NOT_FOUND', 'The line was not found.');
    }
    return jsonResponse(okEnvelope(await toLineDto(runtime.prisma, row)), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'line-detail');
  }
}

/** PATCH /api/v1/lines/[id]: partial edit, immutable slug when published products exist. */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    requireLineId(id);

    const rawBody = await readJsonBody(request);
    const payload = parseProductLinePatchPayload(rawBody);
    if (payload instanceof ApiError) throw payload;

    const existing = await findLiveLine(runtime.prisma, id);
    if (existing === null) {
      throw new ApiError(404, 'LINE_NOT_FOUND', 'The line was not found.');
    }

    const slugChanged = payload.slug !== undefined && payload.slug !== existing.slug;
    if (slugChanged) {
      const publishedProducts = await runtime.prisma.product.count({
        where: { lineId: id, published: true, deletedAt: null },
      });
      if (publishedProducts > 0) {
        throw new ApiError(
          409,
          'SLUG_IMMUTABLE',
          'A line with published products cannot change its slug.',
        );
      }
      const conflict = await runtime.prisma.productLine.findFirst({
        where: { slug: payload.slug, deletedAt: null, id: { not: id } },
        select: { id: true },
      });
      if (conflict !== null) {
        throw new ApiError(409, 'LINE_SLUG_CONFLICT', 'The line slug is already in use.');
      }
    }

    const brandChanging =
      payload.brandId !== undefined &&
      payload.brandId !== null &&
      payload.brandId !== existing.brandId;
    if (brandChanging) {
      const liveProducts = await runtime.prisma.product.count({
        where: { lineId: id, deletedAt: null },
      });
      if (liveProducts > 0) {
        throw new ApiError(
          409,
          'LINE_IN_USE',
          'A line with products cannot change its brand.',
        );
      }
    }

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);
    const before = toLineAuditSnapshot(existing);

    try {
      await runtime.prisma.$transaction(async (tx) => {
        const data: Prisma.ProductLineUpdateInput = {};
        if (payload.name !== undefined) data.name = payload.name;
        if (slugChanged) data.slug = payload.slug;
        if (payload.description !== undefined) data.description = payload.description;
        if (payload.bannerAlt !== undefined) data.bannerAlt = payload.bannerAlt;
        if (payload.isActive !== undefined) data.isActive = payload.isActive;
        if (payload.position !== undefined) data.position = payload.position;
        if (payload.seoTitle !== undefined) data.seoTitle = payload.seoTitle;
        if (payload.seoDescription !== undefined) data.seoDescription = payload.seoDescription;

        if (brandChanging) {
          const brand = await resolveLineBrand(tx, payload.brandId);
          data.brand = { connect: { id: brand.id } };
        }
        if (payload.bannerMediaId !== undefined) {
          if (payload.bannerMediaId === null) {
            data.banner = { disconnect: true };
          } else {
            const banner = await tx.media.findUnique({
              where: { id: payload.bannerMediaId },
              select: { id: true },
            });
            if (banner === null) {
              throw new ApiError(404, 'MEDIA_NOT_FOUND', 'The banner media was not found.');
            }
            data.banner = { connect: { id: banner.id } };
          }
        }
        if (payload.mobileBannerMediaId !== undefined) {
          if (payload.mobileBannerMediaId === null) {
            data.mobileBanner = { disconnect: true };
          } else {
            const mobileBanner = await tx.media.findUnique({
              where: { id: payload.mobileBannerMediaId },
              select: { id: true },
            });
            if (mobileBanner === null) {
              throw new ApiError(404, 'MEDIA_NOT_FOUND', 'The mobile banner media was not found.');
            }
            data.mobileBanner = { connect: { id: mobileBanner.id } };
          }
        }

        const updated = await tx.productLine.update({
          where: { id },
          data,
          include: LINE_INCLUDE,
        });
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'line.update',
          entityType: 'product_line',
          entityId: updated.id,
          before,
          after: toLineAuditSnapshot(updated),
          userAgent,
          ipHash,
        });
      });
    } catch (error) {
      if (isSlugUniqueViolation(error)) {
        throw new ApiError(409, 'LINE_SLUG_CONFLICT', 'The line slug is already in use.');
      }
      if (isForeignKeyViolation(error)) {
        throw new ApiError(409, 'MEDIA_NOT_FOUND', 'The banner media was not found.');
      }
      throw error;
    }

    const refreshed = await findLiveLine(runtime.prisma, id);
    if (refreshed === null) {
      throw new ApiError(404, 'LINE_NOT_FOUND', 'The line was not found.');
    }
    return jsonResponse(okEnvelope(await toLineDto(runtime.prisma, refreshed)), {
      status: 200,
    });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'line-patch');
  }
}

/** DELETE /api/v1/lines/[id]: logical delete only when no live product uses the line. */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    requireLineId(id);

    const existing = await findLiveLine(runtime.prisma, id);
    if (existing === null) {
      throw new ApiError(404, 'LINE_NOT_FOUND', 'The line was not found.');
    }

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);
    const before = toLineAuditSnapshot(existing);

    try {
      await runtime.prisma.$transaction(async (tx) => {
        const inUse = await tx.product.count({ where: { lineId: id, deletedAt: null } });
        if (inUse > 0) {
          throw new ApiError(409, 'LINE_IN_USE', 'The line has products assigned.');
        }
        const deletedAt = new Date();
        const updated = await tx.productLine.update({
          where: { id },
          data: { deletedAt },
          include: LINE_INCLUDE,
        });
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'line.delete',
          entityType: 'product_line',
          entityId: updated.id,
          before,
          after: { id: updated.id, deletedAt: deletedAt.toISOString() },
          userAgent,
          ipHash,
        });
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new ApiError(409, 'LINE_IN_USE', 'The line has products assigned.');
      }
      throw error;
    }

    return new Response(null, { status: 204, headers: { ...NO_STORE_HEADERS } });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'line-delete');
  }
}
