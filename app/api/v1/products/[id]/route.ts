import type { Prisma, PrismaClient, Product as ProductModel } from '@prisma/client';

import {
  ApiError,
  jsonResponse,
  newRequestId,
  okEnvelope,
  NO_STORE_HEADERS,
} from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  loadProductGalleries,
  normalizeBrandSlug,
  parseProductPatchPayload,
  productApiError,
  ProductContentError,
  syncLegacyFacetArrays,
  toProductDto,
  type ProductRow,
} from '@/lib/product-catalog';
import { isMediaUuid } from '@/lib/media-content';
import { resolveProductLineForProduct } from '@/lib/product-lines';
import {
  assertMediaAdminEnabled,
  authenticateMutation,
  authenticateRead,
  enforceApiRateLimit,
  isNotFoundError,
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

type AuditProduct = Pick<
  ProductRow,
  | 'slug'
  | 'name'
  | 'brand'
  | 'brandId'
  | 'brandName'
  | 'lineId'
  | 'shortDescription'
  | 'description'
  | 'instructions'
  | 'precautions'
  | 'benefits'
  | 'size'
  | 'skinTypes'
  | 'usageTypes'
  | 'ingredients'
  | 'priceLabel'
  | 'priceCents'
  | 'currency'
  | 'taxRateBp'
  | 'publishedAt'
  | 'available'
  | 'published'
  | 'seoTitle'
  | 'seoDescription'
>;

function auditSnapshot(row: AuditProduct): Record<string, unknown> {
  const snapshot: Record<string, unknown> = { ...row };
  // Relation payloads are not part of the audit state.
  delete snapshot.brandRef;
  delete snapshot.line;
  snapshot.priceCents = row.priceCents == null ? null : row.priceCents.toString();
  snapshot.publishedAt = row.publishedAt ? row.publishedAt.toISOString() : null;
  return snapshot;
}

type LiveProductRow = ProductModel & {
  brandRef: { id: string; name: string } | null;
  line: { id: string; slug: string; name: string } | null;
};

function isLive(row: LiveProductRow | null): row is LiveProductRow {
  return row !== null && row.deletedAt === null;
}

async function findLiveProduct(prisma: PrismaClient, id: string): Promise<LiveProductRow | null> {
  return prisma.product.findUnique({
    where: { id },
    include: {
      brandRef: { select: { id: true, name: true } },
      line: { select: { id: true, slug: true, name: true } },
    },
  });
}

async function toLiveProductDto(
  prisma: PrismaClient,
  row: LiveProductRow,
): Promise<ReturnType<typeof toProductDto>> {
  const galleries = await loadProductGalleries(prisma, [row.slug]);
  return toProductDto({
    ...row,
    brandName: row.brandRef?.name ?? row.brand,
    lineId: row.lineId,
    line: row.line,
    gallery: galleries.get(row.slug) ?? [],
  });
}

function requireProductId(id: string): void {
  if (!isMediaUuid(id)) {
    throw new ApiError(422, 'INVALID_PRODUCT', 'The product id must be a UUID.');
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

/** GET /api/v1/products/[id] */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateRead(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    requireProductId(id);

    const row = await findLiveProduct(runtime.prisma, id);
    if (!isLive(row)) {
      throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'The product was not found.');
    }

    return jsonResponse(okEnvelope(await toLiveProductDto(runtime.prisma, row)), {
      status: 200,
    });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'product-detail');
  }
}

/**
 * PATCH /api/v1/products/[id]. The slug is editable only while the product is
 * a draft; changing it rewrites the PRODUCT_GALLERY refKey in the same
 * transaction so the gallery never becomes orphaned.
 */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    requireProductId(id);

    const rawBody = await readJsonBody(request);
    const payload = parseProductPatchPayload(rawBody);
    if (payload instanceof ProductContentError) throw productApiError(payload);

    const existing = await findLiveProduct(runtime.prisma, id);
    if (!isLive(existing)) {
      throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'The product was not found.');
    }

    const slugChanged = payload.slug !== undefined && payload.slug !== existing.slug;
    if (slugChanged && existing.published) {
      throw new ApiError(
        409,
        'SLUG_IMMUTABLE',
        'A published product cannot change its slug.',
      );
    }
    if (slugChanged) {
      const conflict = await runtime.prisma.product.findFirst({
        where: { slug: payload.slug, deletedAt: null },
        select: { id: true },
      });
      if (conflict !== null) {
        throw new ApiError(409, 'SLUG_CONFLICT', 'The slug is already in use.');
      }
    }

    // Unchecked scalar input avoids Prisma's relation-write side effect on the
    // composite (lineId, brandId) FK: `line: { disconnect: true }` would clear
    // the shared `brandId` column together with `lineId`.
    const updateData: Prisma.ProductUncheckedUpdateInput = {};
    if (payload.name !== undefined) updateData.name = payload.name;
    if (payload.shortDescription !== undefined) {
      updateData.shortDescription = payload.shortDescription;
    }
    if (payload.description !== undefined) updateData.description = payload.description;
    if (payload.instructions !== undefined) updateData.instructions = payload.instructions;
    if (payload.precautions !== undefined) updateData.precautions = payload.precautions;
    if (payload.benefits !== undefined) updateData.benefits = payload.benefits;
    if (payload.size !== undefined) updateData.size = payload.size;
    if (payload.skinTypes !== undefined) updateData.skinTypes = payload.skinTypes;
    if (payload.usageTypes !== undefined) updateData.usageTypes = payload.usageTypes;
    if (payload.ingredients !== undefined) updateData.ingredients = payload.ingredients;
    if (payload.priceLabel !== undefined) updateData.priceLabel = payload.priceLabel;
    if (payload.priceCents !== undefined) updateData.priceCents = payload.priceCents;
    if (payload.currency !== undefined) updateData.currency = payload.currency ?? 'COP';
    if (payload.taxRateBp !== undefined) updateData.taxRateBp = payload.taxRateBp ?? 1900;
    if (payload.available !== undefined) updateData.available = payload.available;
    if (payload.published !== undefined) updateData.published = payload.published;
    if (payload.seoTitle !== undefined) updateData.seoTitle = payload.seoTitle;
    if (payload.seoDescription !== undefined) {
      updateData.seoDescription = payload.seoDescription;
    }
    if (slugChanged) updateData.slug = payload.slug;
    // DD-CAT-V2 M4: publishedAt is server-managed and never cleared.
    if (payload.published === true && existing.published === false) {
      updateData.publishedAt = new Date();
    }

    const action =
      payload.published !== undefined && payload.published !== existing.published
        ? (payload.published ? 'product.publish' : 'product.unpublish')
        : 'product.update';

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);
    const before = auditSnapshot(existing);

    try {
      await runtime.prisma.$transaction(async (tx) => {
        let effectiveBrandId = existing.brandId;
        if (payload.brandId !== undefined || payload.brand !== undefined) {
          const brand = await resolveBrand(tx, payload);
          effectiveBrandId = brand.id;
          updateData.brand = brand.name;
          updateData.brandId = brand.id;
        } else if (
          payload.lineId !== undefined &&
          payload.lineId !== null &&
          effectiveBrandId === null
        ) {
          // Legacy product without a structured brand: resolve it from its
          // legacy text so the composite (lineId, brandId) FK is satisfiable.
          const brand = await resolveBrand(tx, { brand: existing.brand });
          effectiveBrandId = brand.id;
          updateData.brandId = brand.id;
        }

        if (payload.lineId !== undefined && payload.lineId !== null) {
          if (effectiveBrandId === null) {
            throw new ApiError(
              409,
              'LINE_BRAND_MISMATCH',
              'The product has no brand for a line assignment.',
            );
          }
          const resolvedLineId = await resolveProductLineForProduct(
            tx,
            payload.lineId,
            effectiveBrandId,
          );
          updateData.lineId = resolvedLineId;
        } else if (payload.lineId === null) {
          updateData.lineId = null;
        } else if (
          effectiveBrandId !== null &&
          effectiveBrandId !== existing.brandId &&
          existing.lineId !== null
        ) {
          // The composite FK ties the current line to the previous brand.
          const lineForNewBrand = await tx.productLine.findFirst({
            where: { id: existing.lineId, brandId: effectiveBrandId, deletedAt: null },
            select: { id: true },
          });
          if (lineForNewBrand === null) {
            throw new ApiError(
              409,
              'LINE_BRAND_MISMATCH',
              'Reassign or clear the line before changing the product brand.',
            );
          }
        }

        const categoryIds = payload.categoryIds;
        if (categoryIds !== undefined) {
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
          await tx.productCategory.deleteMany({ where: { productId: id } });
          if (categoryIds.length > 0) {
            await tx.productCategory.createMany({
              data: categoryIds.map((categoryId, index) => ({
                productId: id,
                categoryId,
                isPrimary: index === 0,
                position: index,
              })),
              skipDuplicates: true,
            });
          }
        }
        const attributeValueIds = payload.attributeValueIds;
        if (attributeValueIds !== undefined) {
          let values: Array<{ id: string; attributeId: string }> = [];
          if (attributeValueIds.length > 0) {
            values = await tx.attributeValue.findMany({
              where: { id: { in: attributeValueIds } },
              select: { id: true, attributeId: true },
            });
            if (values.length !== new Set(attributeValueIds).size) {
              throw new ApiError(
                404,
                'ATTRIBUTE_NOT_FOUND',
                'One or more attribute values were not found.',
              );
            }
          }
          await tx.productAttributeValue.deleteMany({ where: { productId: id } });
          for (const value of values) {
            await tx.productAttributeValue.create({
              data: {
                productId: id,
                attributeId: value.attributeId,
                attributeValueId: value.id,
              },
            });
          }
        } else if (payload.skinTypes !== undefined || payload.usageTypes !== undefined) {
          // No explicit facet ids: derive them from the legacy arrays.
          await syncLegacyFacetArrays(
            tx,
            id,
            payload.skinTypes ?? existing.skinTypes,
            payload.usageTypes ?? existing.usageTypes,
            { replace: true },
          );
        }

        const updated = await tx.product.update({ where: { id }, data: updateData });
        if (slugChanged) {
          await tx.mediaAssignment.updateMany({
            where: { scope: 'PRODUCT', slot: 'PRODUCT_GALLERY', refKey: existing.slug },
            data: { refKey: updated.slug },
          });
        }

        // DD-CAT-V2 M5: keep the default variant in sync.
        if (
          payload.presentation !== undefined ||
          payload.size !== undefined ||
          payload.priceCents !== undefined
        ) {
          // DD-CAT-V2 M5: `presentation` wins; during the window `size` feeds it.
          const presentation =
            payload.presentation !== undefined
              ? payload.presentation
              : (payload.size !== undefined ? payload.size : existing.size);
          const priceCents =
            payload.priceCents !== undefined ? payload.priceCents : existing.priceCents;
          const defaultVariant = await tx.productVariant.findFirst({
            where: { productId: id, isDefault: true, deletedAt: null },
            select: { id: true },
          });
          if (defaultVariant === null) {
            await tx.productVariant.create({
              data: {
                productId: id,
                presentation: presentation ?? null,
                priceCents: priceCents ?? null,
                status: 'ACTIVE',
                isDefault: true,
                position: 0,
              },
            });
          } else {
            await tx.productVariant.update({
              where: { id: defaultVariant.id },
              data: {
                ...(presentation === undefined ? {} : { presentation }),
                ...(priceCents === undefined ? {} : { priceCents }),
              },
            });
          }
        }

        const refreshedInTx = await tx.product.findUnique({
          where: { id },
          include: {
            brandRef: { select: { id: true, name: true } },
            line: { select: { id: true, slug: true, name: true } },
          },
        });
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action,
          entityType: 'product',
          entityId: updated.id,
          before,
          after: auditSnapshot({
            ...(refreshedInTx ?? updated),
            brandName: refreshedInTx?.brandRef?.name ?? updated.brand,
          }),
          userAgent,
          ipHash,
        });
      });
    } catch (error) {
      if (isNotFoundError(error)) {
        throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'The product was not found.');
      }
      if (isSlugUniqueViolation(error)) {
        throw new ApiError(409, 'SLUG_CONFLICT', 'The slug is already in use.');
      }
      throw error;
    }

    const refreshed = await findLiveProduct(runtime.prisma, id);
    if (!isLive(refreshed)) {
      throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'The product was not found.');
    }
    return jsonResponse(okEnvelope(await toLiveProductDto(runtime.prisma, refreshed)), {
      status: 200,
    });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'product-patch');
  }
}

/**
 * DELETE /api/v1/products/[id]: logical delete for drafts only. The gallery
 * assignments are removed in the same transaction; the shared Media rows are
 * never deleted.
 */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    requireProductId(id);

    const existing = await findLiveProduct(runtime.prisma, id);
    if (!isLive(existing)) {
      throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'The product was not found.');
    }
    if (existing.published) {
      throw new ApiError(
        409,
        'PRODUCT_PUBLISHED',
        'Only a draft product can be deleted.',
      );
    }

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);
    const before = auditSnapshot(existing);

    await runtime.prisma.$transaction(async (tx) => {
      await tx.mediaAssignment.deleteMany({
        where: { scope: 'PRODUCT', slot: 'PRODUCT_GALLERY', refKey: existing.slug },
      });
      await tx.product.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
        action: 'product.delete',
        entityType: 'product',
        entityId: existing.id,
        before,
        after: { id: existing.id, slug: existing.slug },
        userAgent,
        ipHash,
      });
    });

    return new Response(null, { status: 204, headers: { ...NO_STORE_HEADERS } });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'product-delete');
  }
}
