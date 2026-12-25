import type { Prisma } from '@prisma/client';

import { ApiError, jsonResponse, newRequestId, okEnvelope } from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  normalizeBrandSlug,
  parseProductPayload,
  productApiError,
  proposeSlug,
  ProductContentError,
  syncLegacyFacetArrays,
  toProductDto,
  toPublicVariantDto,
  loadProductGalleries,
  type ProductRow,
} from '@/lib/product-catalog';
import {
  PRODUCT_LINE_RULES,
  resolveProductLineForProduct,
} from '@/lib/product-lines';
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

    const searchParams = new URL(request.url).searchParams;
    const query = parseProductListQuery(searchParams);

    // DD-PROD-LINE-01 §4.5: `line=none` selects unassigned products; a slug
    // resolves to a live active line id, and an unknown slug is a 404 so a typo
    // is never confused with "no products".
    let lineFilter: Prisma.ProductWhereInput = {};
    const lineParam = searchParams.get('line');
    if (lineParam !== null && lineParam.trim().length > 0) {
      const lineSlug = lineParam.trim();
      if (lineSlug === 'none') {
        lineFilter = { lineId: null };
      } else if (!PRODUCT_LINE_RULES.slugPattern.test(lineSlug)) {
        throw new ApiError(404, 'LINE_NOT_FOUND', 'The line was not found.');
      } else {
        const line = await runtime.prisma.productLine.findFirst({
          where: { slug: lineSlug, deletedAt: null, isActive: true },
          select: { id: true },
        });
        if (line === null) {
          throw new ApiError(404, 'LINE_NOT_FOUND', 'The line was not found.');
        }
        lineFilter = { lineId: line.id };
      }
    }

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
      ...lineFilter,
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
      include: {
        brandRef: { select: { id: true, name: true } },
        line: { select: { id: true, slug: true, name: true } },
      },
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
          toProductDto({
            ...row,
            brandName: row.brandRef?.name ?? row.brand,
            lineId: row.lineId,
            line: row.line,
            gallery: galleries.get(row.slug) ?? [],
          }),
        ),
        nextCursor,
      }),
      { status: 200 },
    );
  } catch (error) {
    return routeErrorResponse(error, requestId, 'product-list');
  }
}

/** DD-CAT-V2 M1: reuse the live brand with the proposed slug or create it. */
async function resolveBrand(
  tx: Prisma.TransactionClient,
  payload: { brandId?: string | null; brand?: string },
): Promise<{ id: string; name: string }> {
  if (payload.brandId !== undefined && payload.brandId !== null) {
    const brand = await tx.brand.findFirst({
      where: { id: payload.brandId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (brand === null) {
      throw new ApiError(404, 'BRAND_NOT_FOUND', 'The brand was not found.');
    }
    return brand;
  }
  const name = payload.brand?.trim() ?? '';
  if (name.length === 0) {
    // No brand at all (or `brandId: null`): the reserved "sin-marca" row.
    const reserved = await tx.brand.findFirst({
      where: { slug: 'sin-marca', deletedAt: null },
      select: { id: true, name: true },
    });
    if (reserved !== null) return reserved;
    return tx.brand.create({ data: { slug: 'sin-marca', name: 'Sin marca' } });
  }
  const slug = normalizeBrandSlug(name);
  const existing = await tx.brand.findFirst({
    where: { slug, deletedAt: null },
    select: { id: true, name: true },
  });
  if (existing !== null) return existing;
  return tx.brand.create({ data: { slug, name } });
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

    const rawBody = await readJsonBody(request);
    const payload = parseProductPayload(rawBody);
    if (payload instanceof ProductContentError) throw productApiError(payload);

    const slug = payload.slug ?? proposeSlug(payload.name);
    const conflict = await runtime.prisma.product.findFirst({
      where: { slug, deletedAt: null },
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
    let createdBrandName: string;
    try {
      const result = await runtime.prisma.$transaction(async (tx) => {
        const brand = await resolveBrand(tx, payload);
        const lineId =
          payload.lineId !== undefined && payload.lineId !== null
            ? await resolveProductLineForProduct(tx, payload.lineId, brand.id)
            : null;
        const categoryIds = payload.categoryIds ?? [];
        if (categoryIds.length > 0) {
          const found = await tx.category.findMany({
            where: { id: { in: categoryIds }, deletedAt: null },
            select: { id: true },
          });
          if (found.length !== new Set(categoryIds).size) {
            throw new ApiError(
              404,
              'CATEGORY_NOT_FOUND',
              'One or more categories were not found.',
            );
          }
        }
        const attributeValueIds = payload.attributeValueIds ?? [];
        const attributeValues =
          attributeValueIds.length === 0
            ? []
            : await tx.attributeValue.findMany({
                where: { id: { in: attributeValueIds } },
                select: { id: true, attributeId: true },
              });
        if (attributeValues.length !== new Set(attributeValueIds).size) {
          throw new ApiError(
            404,
            'ATTRIBUTE_NOT_FOUND',
            'One or more attribute values were not found.',
          );
        }

        const created = await tx.product.create({
          data: {
            slug,
            name: payload.name,
            brand: brand.name,
            brandId: brand.id,
            ...(lineId === null ? {} : { lineId }),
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
            priceCents: payload.priceCents ?? null,
            currency: payload.currency ?? 'COP',
            taxRateBp: payload.taxRateBp ?? 1900,
            publishedAt: payload.published ? new Date() : null,
            available: payload.available,
            published: payload.published,
            seoTitle: payload.seoTitle,
            seoDescription: payload.seoDescription,
          },
        });

        if (categoryIds.length > 0) {
          await tx.productCategory.createMany({
            data: categoryIds.map((categoryId, index) => ({
              productId: created.id,
              categoryId,
              isPrimary: index === 0,
              position: index,
            })),
            skipDuplicates: true,
          });
        }
        for (const value of attributeValues) {
          await tx.productAttributeValue.create({
            data: {
              productId: created.id,
              attributeId: value.attributeId,
              attributeValueId: value.id,
            },
          });
        }
        if (payload.attributeValueIds === undefined) {
          await syncLegacyFacetArrays(
            tx,
            created.id,
            payload.skinTypes,
            payload.usageTypes,
            { replace: false },
          );
        }
        await tx.productVariant.create({
          data: {
            productId: created.id,
            presentation: payload.presentation ?? payload.size ?? null,
            priceCents: payload.priceCents ?? null,
            status: 'ACTIVE',
            isDefault: true,
            position: 0,
          },
        });

        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'product.create',
          entityType: 'product',
          entityId: created.id,
          after: {
            slug: created.slug,
            name: created.name,
            brand: created.brand,
            brandId: created.brandId,
            lineId: created.lineId,
            priceCents: created.priceCents === null ? null : created.priceCents.toString(),
            currency: created.currency,
            taxRateBp: created.taxRateBp,
            available: created.available,
            published: created.published,
          },
          userAgent,
          ipHash,
        });
        return { id: created.id, brandName: brand.name };
      });
      createdId = result.id;
      createdBrandName = result.brandName;
    } catch (error) {
      if (isSlugUniqueViolation(error)) {
        throw new ApiError(409, 'SLUG_CONFLICT', 'The slug is already in use.');
      }
      throw error;
    }

    const created = await runtime.prisma.product.findUnique({
      where: { id: createdId },
      include: { line: { select: { id: true, slug: true, name: true } } },
    });
    if (created === null) {
      throw new ApiError(500, 'INTERNAL', 'The product could not be read after creation.');
    }
    const defaultVariant = await runtime.prisma.productVariant.findFirst({
      where: { productId: createdId, isDefault: true, deletedAt: null },
      select: {
        id: true,
        presentation: true,
        priceCents: true,
        compareAtPriceCents: true,
        isDefault: true,
        status: true,
      },
    });
    const resolvedFacets = await runtime.prisma.productAttributeValue.findMany({
      where: { productId: createdId },
      select: {
        attributeValue: {
          select: {
            code: true,
            label: true,
            attribute: { select: { code: true } },
          },
        },
      },
    });
    const row: ProductRow = {
      ...created,
      brandId: created.brandId ?? null,
      brandName: createdBrandName,
      lineId: created.lineId,
      line: created.line,
      categoryIds: payload.categoryIds ?? [],
      attributeValues: resolvedFacets.map((entry) => ({
        attributeCode: entry.attributeValue.attribute.code,
        valueCode: entry.attributeValue.code,
        label: entry.attributeValue.label,
      })),
      variants: defaultVariant === null ? [] : [toPublicVariantDto(defaultVariant)],
    };
    return jsonResponse(okEnvelope(toProductDto({ ...row, gallery: [] })), {
      status: 201,
    });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'product-create');
  }
}
