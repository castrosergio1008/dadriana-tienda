import type { Prisma } from '@prisma/client';

import { ApiError, jsonResponse, newRequestId, okEnvelope } from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  parseProductPayload,
  productApiError,
  proposeSlug,
  ProductContentError,
  toProductDto,
  loadProductGalleries,
} from '@/lib/product-catalog';
import {
  encodeProductCursor,
  parseProductListQuery,
} from '@/lib/product-pagination';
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

/**
 * Cursor-paginated product list. Soft-deleted rows are never listed; the
 * gallery is loaded in one extra query for the whole page, never per row.
 */
export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateRead(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const query = parseProductListQuery(new URL(request.url).searchParams);

    const cursorFilter: Prisma.ProductWhereInput | null = query.cursor === null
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

    const where: Prisma.ProductWhereInput = {
      deletedAt: null,
      ...(query.status === 'published' ? { published: true } : {}),
      ...(query.status === 'draft' ? { published: false } : {}),
      ...(query.status === 'unavailable' ? { available: false } : {}),
      ...(query.q === null
        ? {}
        : {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { brand: { contains: query.q, mode: 'insensitive' } },
              { slug: { contains: query.q, mode: 'insensitive' } },
            ],
          }),
      ...(cursorFilter === null ? {} : { AND: [cursorFilter] }),
    };

    const rows = await runtime.prisma.product.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const galleries = await loadProductGalleries(
      runtime.prisma,
      pageRows.map((row) => row.slug),
    );
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && lastRow !== undefined
        ? encodeProductCursor({ createdAt: lastRow.createdAt, id: lastRow.id })
        : null;

    return jsonResponse(
      okEnvelope({
        items: pageRows.map((row) =>
          toProductDto({ ...row, gallery: galleries.get(row.slug) ?? [] }),
        ),
        nextCursor,
      }),
      { status: 200 },
    );
  } catch (error) {
    return routeErrorResponse(error, requestId, 'product-list');
  }
}

/** Creates a product. The slug is proposed from the name when omitted. */
export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const payload = parseProductPayload(await readJsonBody(request));
    if (payload instanceof ProductContentError) throw productApiError(payload);

    const slug = payload.slug ?? proposeSlug(payload.name);
    const conflict = await runtime.prisma.product.findFirst({
      where: { slug },
      select: { id: true },
    });
    if (conflict !== null) {
      throw new ApiError(409, 'SLUG_CONFLICT', 'The slug is already in use.');
    }

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    let createdId: string;
    try {
      createdId = await runtime.prisma.$transaction(async (tx) => {
        const created = await tx.product.create({
          data: {
            slug,
            name: payload.name,
            brand: payload.brand,
            shortDescription: payload.shortDescription,
            description: payload.description,
            instructions: payload.instructions,
            precautions: payload.precautions,
            benefits: payload.benefits,
            size: payload.size,
            skinTypes: payload.skinTypes,
            usageTypes: payload.usageTypes,
            ingredients: payload.ingredients,
            priceLabel: payload.priceLabel,
            available: payload.available,
            published: payload.published,
            seoTitle: payload.seoTitle,
            seoDescription: payload.seoDescription,
          },
        });
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'product.create',
          entityType: 'product',
          entityId: created.slug,
          after: {
            slug: created.slug,
            name: created.name,
            brand: created.brand,
            priceLabel: created.priceLabel,
            available: created.available,
            published: created.published,
          },
          userAgent,
          ipHash,
        });
        return created.id;
      });
    } catch (error) {
      if (isSlugUniqueViolation(error)) {
        throw new ApiError(409, 'SLUG_CONFLICT', 'The slug is already in use.');
      }
      throw error;
    }

    const created = await runtime.prisma.product.findUnique({
      where: { id: createdId },
    });
    if (created === null) {
      throw new ApiError(500, 'INTERNAL', 'The product could not be read after creation.');
    }
    return jsonResponse(okEnvelope(toProductDto({ ...created, gallery: [] })), {
      status: 201,
    });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'product-create');
  }
}
