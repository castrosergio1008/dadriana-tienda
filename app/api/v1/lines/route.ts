import type { Prisma } from '@prisma/client';

import {
  ApiError,
  jsonResponse,
  newRequestId,
  okEnvelope,
} from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  parseLineListQuery,
  parseProductLinePayload,
  resolveLineBrand,
  toLineAuditSnapshot,
  toProductLineDto,
} from '@/lib/product-lines';
import { proposeSlug, UUID_PATTERN } from '@/lib/product-catalog';
import { encodeProductCursor } from '@/lib/product-pagination';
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

const LINE_BANNER_SELECT = {
  url: true,
  width: true,
  height: true,
} as const;

const LINE_INCLUDE = {
  banner: { select: LINE_BANNER_SELECT },
  mobileBanner: { select: LINE_BANNER_SELECT },
} as const;

function lineWhere(query: ReturnType<typeof parseLineListQuery>): Prisma.ProductLineWhereInput {
  const and: Prisma.ProductLineWhereInput[] = [];
  if (query.q !== null) {
    and.push({
      OR: [
        { name: { contains: query.q, mode: 'insensitive' } },
        { slug: { contains: query.q, mode: 'insensitive' } },
      ],
    });
  }
  if (query.cursor !== null) {
    and.push({
      OR: [
        { createdAt: { lt: query.cursor.createdAt } },
        {
          AND: [
            { createdAt: query.cursor.createdAt },
            { id: { lt: query.cursor.id } },
          ],
        },
      ],
    });
  }
  return {
    deletedAt: null,
    ...(query.status === 'active' ? { isActive: true } : {}),
    ...(query.status === 'inactive' ? { isActive: false } : {}),
    ...(and.length === 0 ? {} : { AND: and }),
  };
}

/** Cursor-paginated admin list. `productCount` is one grouped aggregation. */
export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateRead(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const query = parseLineListQuery(new URL(request.url).searchParams);
    const rows = await runtime.prisma.productLine.findMany({
      where: lineWhere(query),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      include: LINE_INCLUDE,
    });

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const counts = await runtime.prisma.product.groupBy({
      by: ['lineId'],
      where: { lineId: { in: pageRows.map((row) => row.id) }, deletedAt: null },
      _count: { _all: true },
    });
    const countByLine = new Map<string, number>();
    for (const entry of counts) {
      if (entry.lineId !== null) countByLine.set(entry.lineId, entry._count._all);
    }

    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && lastRow !== undefined
        ? encodeProductCursor({ createdAt: lastRow.createdAt, id: lastRow.id })
        : null;

    return jsonResponse(
      okEnvelope({
        items: pageRows.map((row) =>
          toProductLineDto({ ...row, productCount: countByLine.get(row.id) ?? 0 }),
        ),
        nextCursor,
      }),
      { status: 200 },
    );
  } catch (error) {
    return routeErrorResponse(error, requestId, 'line-list');
  }
}

/** Creates a line with a proposed or explicit slug, optional banner and audit. */
export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const rawBody = await readJsonBody(request);
    const payload = parseProductLinePayload(rawBody);
    if (payload instanceof ApiError) throw payload;
    const slug = payload.slug ?? proposeSlug(payload.name);

    const conflict = await runtime.prisma.productLine.findFirst({
      where: { slug, deletedAt: null },
      select: { id: true },
    });
    if (conflict !== null) {
      throw new ApiError(409, 'LINE_SLUG_CONFLICT', 'The line slug is already in use.');
    }
    if (payload.bannerMediaId !== undefined && payload.bannerMediaId !== null) {
      if (!UUID_PATTERN.test(payload.bannerMediaId)) {
        throw new ApiError(422, 'INVALID_LINE', 'The bannerMediaId is not valid.');
      }
      const banner = await runtime.prisma.media.findUnique({
        where: { id: payload.bannerMediaId },
        select: { id: true },
      });
      if (banner === null) {
        throw new ApiError(404, 'MEDIA_NOT_FOUND', 'The banner media was not found.');
      }
    }
    if (payload.mobileBannerMediaId !== undefined && payload.mobileBannerMediaId !== null) {
      if (!UUID_PATTERN.test(payload.mobileBannerMediaId)) {
        throw new ApiError(422, 'INVALID_LINE', 'The mobileBannerMediaId is not valid.');
      }
      const mobileBanner = await runtime.prisma.media.findUnique({
        where: { id: payload.mobileBannerMediaId },
        select: { id: true },
      });
      if (mobileBanner === null) {
        throw new ApiError(404, 'MEDIA_NOT_FOUND', 'The mobile banner media was not found.');
      }
    }

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    let createdId: string;
    try {
      createdId = await runtime.prisma.$transaction(async (tx) => {
        const brand = await resolveLineBrand(tx, payload.brandId);
        if (payload.bannerMediaId !== undefined && payload.bannerMediaId !== null) {
          const banner = await tx.media.findUnique({
            where: { id: payload.bannerMediaId },
            select: { id: true },
          });
          if (banner === null) {
            throw new ApiError(404, 'MEDIA_NOT_FOUND', 'The banner media was not found.');
          }
        }
        if (payload.mobileBannerMediaId !== undefined && payload.mobileBannerMediaId !== null) {
          const mobileBanner = await tx.media.findUnique({
            where: { id: payload.mobileBannerMediaId },
            select: { id: true },
          });
          if (mobileBanner === null) {
            throw new ApiError(404, 'MEDIA_NOT_FOUND', 'The mobile banner media was not found.');
          }
        }
        const created = await tx.productLine.create({
          data: {
            brandId: brand.id,
            slug,
            name: payload.name,
            description: payload.description ?? null,
            bannerMediaId: payload.bannerMediaId ?? null,
            mobileBannerMediaId: payload.mobileBannerMediaId ?? null,
            bannerAlt: payload.bannerAlt ?? null,
            isActive: payload.isActive ?? true,
            position: payload.position ?? 0,
            seoTitle: payload.seoTitle ?? null,
            seoDescription: payload.seoDescription ?? null,
          },
          include: LINE_INCLUDE,
        });
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'line.create',
          entityType: 'product_line',
          entityId: created.id,
          after: toLineAuditSnapshot(created),
          userAgent,
          ipHash,
        });
        return created.id;
      });
    } catch (error) {
      if (isSlugUniqueViolation(error)) {
        throw new ApiError(409, 'LINE_SLUG_CONFLICT', 'The line slug is already in use.');
      }
      throw error;
    }

    const created = await runtime.prisma.productLine.findUnique({
      where: { id: createdId },
      include: LINE_INCLUDE,
    });
    if (created === null) {
      throw new ApiError(500, 'INTERNAL', 'The line could not be read after creation.');
    }
    return jsonResponse(okEnvelope(toProductLineDto({ ...created, productCount: 0 })), {
      status: 201,
    });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'line-create');
  }
}
