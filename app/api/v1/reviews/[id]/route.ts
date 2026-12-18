// DD-CAT-02 section 4.4.1: admin review moderation.
//
// PATCH changes the status and/or the verified-purchase flag; DELETE removes a
// review physically. Every action is audited without customer PII: the audit
// payload only carries the moderation state, the rating and the product slug.

import type { Prisma } from '@prisma/client';

import { ApiError, jsonResponse, newRequestId, okEnvelope, NO_STORE_HEADERS } from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import { isMediaUuid } from '@/lib/media-content';
import {
  assertMediaAdminEnabled,
  assertReviewsEnabled,
  authenticateMutation,
  enforceApiRateLimit,
  isNotFoundError,
  rateLimitedResponse,
  readJsonBody,
  routeErrorResponse,
  writeAudit,
} from '@/lib/media-route-utils';
import { getMediaRuntime } from '@/lib/media-runtime';
import {
  parseReviewStatus,
  recalculateProductRating,
  toAdminReviewDto,
  type AdminReviewRow,
} from '@/lib/reviews';

export const runtime = 'nodejs';
export const maxDuration = 30;

type RouteContext = { params: Promise<{ id: string }> };

type ReviewRow = Prisma.ReviewGetPayload<{
  include: { product: { select: { id: true; slug: true; name: true; deletedAt: true } } };
}>;

function toDto(row: ReviewRow) {
  return toAdminReviewDto(row as AdminReviewRow);
}

async function findReview(runtime: ReturnType<typeof getMediaRuntime>, id: string) {
  return runtime.prisma.review.findUnique({
    where: { id },
    include: {
      product: { select: { id: true, slug: true, name: true, deletedAt: true } },
    },
  });
}

function requireReviewId(id: string): void {
  if (!isMediaUuid(id)) {
    throw new ApiError(422, 'INVALID_REQUEST', 'The review id must be a UUID.');
  }
}

type ReviewPatch = {
  status?: 'PENDING' | 'APPROVED' | 'REJECTED';
  verifiedPurchase?: boolean;
};

function parsePatch(input: unknown): ReviewPatch {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ApiError(422, 'INVALID_REVIEW_STATUS', 'The review payload is not valid.');
  }
  const record = input as Record<string, unknown>;
  const hasStatus = record.status !== undefined;
  const hasVerified = record.verifiedPurchase !== undefined;
  if (!hasStatus && !hasVerified) {
    throw new ApiError(
      422,
      'INVALID_REVIEW_STATUS',
      'At least one moderation field is required.',
    );
  }

  const result: ReviewPatch = {};
  if (hasStatus) {
    const status = parseReviewStatus(record.status);
    if (status === null) {
      throw new ApiError(422, 'INVALID_REVIEW_STATUS', 'The review status is not valid.');
    }
    result.status = status;
  }
  if (hasVerified) {
    if (typeof record.verifiedPurchase !== 'boolean') {
      throw new ApiError(422, 'INVALID_REQUEST', 'verifiedPurchase must be a boolean.');
    }
    result.verifiedPurchase = record.verifiedPurchase;
  }
  return result;
}

/** PATCH /api/v1/reviews/[id] */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    assertReviewsEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    requireReviewId(id);

    const payload = parsePatch(await readJsonBody(request));

    const existing = await findReview(runtime, id);
    if (existing === null) {
      throw new ApiError(404, 'REVIEW_NOT_FOUND', 'The review was not found.');
    }

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    const updateData: Prisma.ReviewUpdateInput = {};
    if (payload.status !== undefined) {
      updateData.status = payload.status;
      updateData.moderatedAt = new Date();
      updateData.moderatedBy = session.adminId;
    }
    if (payload.verifiedPurchase !== undefined) {
      updateData.verifiedPurchase = payload.verifiedPurchase;
    }

    await runtime.prisma.$transaction(async (tx) => {
      await tx.review.update({ where: { id }, data: updateData });
      if (payload.status !== undefined) {
        // DD-CAT-03 section 4: keep the denormalized card aggregate in sync.
        await recalculateProductRating(tx, existing.productId);
        await writeAudit(
          tx,
          { actorId: session.adminId, actorType: 'ADMIN' },
          {
            action: 'review.moderate',
            entityType: 'review',
            entityId: id,
            before: { status: existing.status },
            after: { status: payload.status },
            userAgent,
            ipHash,
          },
        );
      }
      if (payload.verifiedPurchase !== undefined) {
        await writeAudit(
          tx,
          { actorId: session.adminId, actorType: 'ADMIN' },
          {
            action: 'review.verify',
            entityType: 'review',
            entityId: id,
            before: { verifiedPurchase: existing.verifiedPurchase },
            after: { verifiedPurchase: payload.verifiedPurchase },
            userAgent,
            ipHash,
          },
        );
      }
    });

    const refreshed = await findReview(runtime, id);
    if (refreshed === null) {
      throw new ApiError(404, 'REVIEW_NOT_FOUND', 'The review was not found.');
    }
    return jsonResponse(okEnvelope(toDto(refreshed)), { status: 200 });
  } catch (error) {
    if (isNotFoundError(error)) {
      return routeErrorResponse(
        new ApiError(404, 'REVIEW_NOT_FOUND', 'The review was not found.'),
        requestId,
        'review-patch',
      );
    }
    return routeErrorResponse(error, requestId, 'review-patch');
  }
}

/** DELETE /api/v1/reviews/[id] */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    assertReviewsEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const { id } = await context.params;
    requireReviewId(id);

    const existing = await findReview(runtime, id);
    if (existing === null) {
      throw new ApiError(404, 'REVIEW_NOT_FOUND', 'The review was not found.');
    }

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    await runtime.prisma.$transaction(async (tx) => {
      await tx.review.delete({ where: { id } });
      // DD-CAT-03 section 4: a deleted approved review changes the aggregate.
      await recalculateProductRating(tx, existing.productId);
      await writeAudit(
        tx,
        { actorId: session.adminId, actorType: 'ADMIN' },
        {
          action: 'review.delete',
          entityType: 'review',
          entityId: id,
          before: {
            status: existing.status,
            rating: existing.rating,
            productSlug: existing.product.slug,
          },
          after: { id },
          userAgent,
          ipHash,
        },
      );
    });

    return new Response(null, { status: 204, headers: { ...NO_STORE_HEADERS } });
  } catch (error) {
    if (isNotFoundError(error)) {
      return routeErrorResponse(
        new ApiError(404, 'REVIEW_NOT_FOUND', 'The review was not found.'),
        requestId,
        'review-delete',
      );
    }
    return routeErrorResponse(error, requestId, 'review-delete');
  }
}