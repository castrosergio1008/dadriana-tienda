// DD-CAT-02 section 4.4.2: public review submission.
//
// URL: POST /api/v1/products/:slug/reviews. The dynamic segment is named `[id]`
// only because Next.js requires sibling dynamic segments to share one name and
// the admin API already owns `[id]` at this level; the value is always a
// product slug and is parsed as such below.
//
// This is the only route under `/api/v1/products/*` that bypasses the admin
// guard (exact allowlist in `lib/admin-guard.ts`). It never authenticates, never
// publishes and never returns the submitted body or the author email: the row is
// always created as `PENDING` and a human moderator decides.

import { randomUUID } from 'node:crypto';

import {
  ApiError,
  NO_STORE_HEADERS,
  logStructured,
  newRequestId,
} from '@/lib/admin-errors';
import { getClientIp, hashIp } from '@/lib/admin-auth';
import {
  RATE_LIMITS,
} from '@/lib/media-rate-limit';
import {
  rateLimitedResponse,
  readJsonBody,
  routeErrorResponse,
} from '@/lib/media-route-utils';
import { getMediaRuntime } from '@/lib/media-runtime';
import { parseSlug } from '@/lib/product-catalog';
import {
  buildReviewKey,
  isHoneypot,
  isTooFast,
  parseReviewPayload,
  REVIEW_RULES,
  ReviewContentError,
  reviewApiError,
} from '@/lib/reviews';

export const runtime = 'nodejs';
export const maxDuration = 30;

type RouteContext = { params: Promise<{ id: string }> };

const JSON_CONTENT_TYPE = /^application\/json(?:\s*;.*)?$/i;

/** 201 for a real submission and for a silent anti-spam discard. */
function createdResponse(id: string): Response {
  return new Response(JSON.stringify({ id, status: 'PENDING' }), {
    status: 201,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...NO_STORE_HEADERS,
    },
  });
}

/** POST /api/v1/products/[slug]/reviews */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    if (!runtime.env.reviewsEnabled) {
      throw new ApiError(423, 'REVIEWS_DISABLED', 'Reviews are disabled.');
    }

    const contentType = request.headers.get('content-type') ?? '';
    if (!JSON_CONTENT_TYPE.test(contentType)) {
      throw new ApiError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'The request body must be JSON.',
      );
    }

    const raw = await readJsonBody(request, {
      maxBytes: REVIEW_RULES.maxBodyBytes,
      tooLargeCode: 'REVIEW_TOO_LARGE',
      tooLargeMessage: 'The review is too large.',
    });

    // The segment is named `[id]` for the router, but it carries the slug.
    const { id: rawSlug } = await context.params;
    const slug = parseSlug(rawSlug);

    // Anti-spam layer 1 and 2: discard silently, without writing to the
    // database and without leaking the reason to the client.
    if (isHoneypot(raw)) {
      logStructured('review_honeypot', {
        component: 'review-create',
        requestId,
        productSlug: slug,
      });
      return createdResponse(randomUUID());
    }
    if (isTooFast(raw)) {
      logStructured('review_too_fast', {
        component: 'review-create',
        requestId,
        productSlug: slug,
      });
      return createdResponse(randomUUID());
    }

    // Validate the product before consuming any rate-limit budget; the
    // honeypot/too-fast checks above already discarded spam.
    if (slug === null) {
      throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'The product was not found.');
    }
    const product = await runtime.prisma.product.findFirst({
      where: { slug, published: true, deletedAt: null },
      select: { id: true },
    });
    if (product === null) {
      throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'The product was not found.');
    }

    // Anti-spam layer 3: fail closed when the salt is missing.
    if (runtime.env.adminIpHashSalt.length === 0) {
      throw new ApiError(
        503,
        'REVIEWS_UNAVAILABLE',
        'The review service is not configured.',
      );
    }
    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const limit = await runtime.rateLimiter.hit(
      buildReviewKey(ipHash),
      RATE_LIMITS.review.limit,
      RATE_LIMITS.review.windowSeconds,
    );
    if (!limit.allowed) return rateLimitedResponse(limit);

    const payload = parseReviewPayload(raw);
    if (payload instanceof ReviewContentError) throw reviewApiError(payload);

    const created = await runtime.prisma.review.create({
      data: {
        productId: product.id,
        rating: payload.rating,
        title: payload.title,
        body: payload.body,
        authorName: payload.authorName,
        authorEmail: payload.authorEmail,
        status: 'PENDING',
        consentVersion: REVIEW_RULES.consentVersion,
        consentAt: new Date(),
      },
    });

    // Source of truth for the review volume metric (no PII, no body, no email).
    logStructured('review_submitted', {
      component: 'review-create',
      requestId,
      productSlug: slug,
      rating: payload.rating,
    });

    return createdResponse(created.id);
  } catch (error) {
    if (error instanceof ReviewContentError) {
      return routeErrorResponse(reviewApiError(error), requestId, 'review-create');
    }
    return routeErrorResponse(error, requestId, 'review-create');
  }
}