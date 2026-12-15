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
  parseProductPatchPayload,
  productApiError,
  ProductContentError,
  toProductDto,
  type ProductRow,
} from '@/lib/product-catalog';
import { isMediaUuid } from '@/lib/media-content';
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
  | 'available'
  | 'published'
  | 'seoTitle'
  | 'seoDescription'
>;

function auditSnapshot(row: AuditProduct): AuditProduct {
  return { ...row };
}

function isLive(row: ProductModel | null): row is ProductModel {
  return row !== null && row.deletedAt === null;
}

async function findLiveProduct(prisma: PrismaClient, id: string) {
  return prisma.product.findUnique({ where: { id } });
}

async function toLiveProductDto(
  prisma: PrismaClient,
  row: ProductModel,
): Promise<ReturnType<typeof toProductDto>> {
  const galleries = await loadProductGalleries(prisma, [row.slug]);
  return toProductDto({ ...row, gallery: galleries.get(row.slug) ?? [] });
}

function requireProductId(id: string): void {
  if (!isMediaUuid(id)) {
    throw new ApiError(422, 'INVALID_PRODUCT', 'The product id must be a UUID.');
  }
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

    const payload = parseProductPatchPayload(await readJsonBody(request));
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

    const updateData: Prisma.ProductUpdateInput = {};
    if (payload.name !== undefined) updateData.name = payload.name;
    if (payload.brand !== undefined) updateData.brand = payload.brand;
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
    if (payload.available !== undefined) updateData.available = payload.available;
    if (payload.published !== undefined) updateData.published = payload.published;
    if (payload.seoTitle !== undefined) updateData.seoTitle = payload.seoTitle;
    if (payload.seoDescription !== undefined) {
      updateData.seoDescription = payload.seoDescription;
    }
    if (slugChanged) updateData.slug = payload.slug;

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
        const updated = await tx.product.update({ where: { id }, data: updateData });
        if (slugChanged) {
          await tx.mediaAssignment.updateMany({
            where: { scope: 'PRODUCT', slot: 'PRODUCT_GALLERY', refKey: existing.slug },
            data: { refKey: updated.slug },
          });
        }
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action,
          entityType: 'product',
          entityId: updated.slug,
          before,
          after: auditSnapshot(updated),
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
        entityId: existing.slug,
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
