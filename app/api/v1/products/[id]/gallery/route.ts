import type { PrismaClient } from '@prisma/client';

import {
  ApiError,
  jsonResponse,
  newRequestId,
  okEnvelope,
} from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  buildGalleryPayload,
  loadProductGalleries,
  productApiError,
  ProductContentError,
} from '@/lib/product-catalog';
import type { GalleryItemDto } from '@/lib/admin-api';
import { isMediaUuid } from '@/lib/media-content';
import {
  assertMediaAdminEnabled,
  authenticateMutation,
  enforceApiRateLimit,
  isForeignKeyViolation,
  isNotFoundError,
  isSlotUniqueViolation,
  rateLimitedResponse,
  readJsonBody,
  routeErrorResponse,
  writeAudit,
} from '@/lib/media-route-utils';
import { getMediaRuntime } from '@/lib/media-runtime';

export const runtime = 'nodejs';
export const maxDuration = 30;

type RouteContext = { params: Promise<{ id: string }> };

async function loadGalleryDtos(
  prisma: PrismaClient,
  slug: string,
): Promise<GalleryItemDto[]> {
  const grouped = await loadProductGalleries(prisma, [slug]);
  return (grouped.get(slug) ?? []).map((item) => ({
    mediaId: item.mediaId,
    url: item.media.url,
    position: item.position,
    alt: item.alt,
    mimeType: item.media.mimeType,
    width: item.media.width,
    height: item.media.height,
    bytes: item.media.bytes,
  }));
}

/**
 * PUT /api/v1/products/[id]/gallery: atomic full replacement. The request order
 * becomes `position` 1..N and the previous assignments are removed in the same
 * transaction. Media rows are shared and are never deleted here.
 */
export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    if (!isMediaUuid(id)) {
      throw new ApiError(422, 'INVALID_PRODUCT', 'The product id must be a UUID.');
    }

    const payload = buildGalleryPayload(await readJsonBody(request));
    if (payload instanceof ProductContentError) throw productApiError(payload);

    const product = await runtime.prisma.product.findUnique({ where: { id } });
    if (product === null || product.deletedAt !== null) {
      throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'The product was not found.');
    }

    const mediaIds = [...new Set(payload.items.map((item) => item.mediaId))];
    const found =
      mediaIds.length === 0
        ? []
        : await runtime.prisma.media.findMany({
            where: { id: { in: mediaIds } },
            select: { id: true },
          });
    if (found.length !== mediaIds.length) {
      throw new ApiError(422, 'INVALID_MEDIA_ID', 'One or more media items do not exist.');
    }

    const before = await loadGalleryDtos(runtime.prisma, product.slug);
    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    try {
      await runtime.prisma.$transaction(async (tx) => {
        // DD-CAT-V2 M6 expand window: legacy rows are anchored by `refKey`
        // (the slug) and new rows by `productId`. Both must be replaced or the
        // old `(scope, slot, refKey, position)` rows would collide with the
        // new ones on save.
        await tx.mediaAssignment.deleteMany({
          where: {
            scope: 'PRODUCT',
            slot: 'PRODUCT_GALLERY',
            OR: [{ productId: id }, { refKey: product.slug }],
          },
        });
        for (let index = 0; index < payload.items.length; index += 1) {
          const item = payload.items[index];
          if (item === undefined) continue;
          await tx.mediaAssignment.create({
            data: {
              mediaId: item.mediaId,
              scope: 'PRODUCT',
              slot: 'PRODUCT_GALLERY',
              // DD-CAT-V2 M6: the FK comes from the route, never the body.
              productId: id,
              refKey: product.slug,
              position: index + 1,
              alt: item.alt,
            },
          });
        }
        await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
          action: 'product.gallery.save',
          entityType: 'product',
          entityId: product.id,
          before,
          after: payload.items.map((item, index) => ({
            mediaId: item.mediaId,
            position: index + 1,
            alt: item.alt,
          })),
          userAgent,
          ipHash,
        });
      });
    } catch (error) {
      // A media item already assigned to another product violates the shared
      // library rule `@@unique([mediaId, scope, slot])`.
      if (isSlotUniqueViolation(error)) {
        throw new ApiError(
          409,
          'SLOT_CONFLICT',
          'A media item is already assigned to another product gallery.',
        );
      }
      if (isForeignKeyViolation(error)) {
        throw new ApiError(422, 'INVALID_MEDIA_ID', 'One or more media items do not exist.');
      }
      if (isNotFoundError(error)) {
        throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'The product was not found.');
      }
      throw error;
    }

    const gallery = await loadGalleryDtos(runtime.prisma, product.slug);
    return jsonResponse(okEnvelope({ gallery }), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'product-gallery');
  }
}
