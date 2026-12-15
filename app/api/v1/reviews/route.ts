// DD-CAT-02 section 4.4.1: admin review queue.
//
// Protected by the existing admin guard (session + CSRF for mutations). The
// response is cursor-paginated and includes the author email only because the
// caller is an authenticated moderator.

import type { Prisma } from '@prisma/client';

import { jsonResponse, newRequestId, okEnvelope } from '@/lib/admin-errors';
import {
  assertMediaAdminEnabled,
  assertReviewsEnabled,
  authenticateRead,
  enforceApiRateLimit,
  rateLimitedResponse,
  routeErrorResponse,
} from '@/lib/media-route-utils';
import { getMediaRuntime } from '@/lib/media-runtime';
import {
  encodeReviewCursor,
  parseReviewListQuery,
  toAdminReviewDto,
} from '@/lib/reviews';

export const runtime = 'nodejs';
export const maxDuration = 30;

/** GET /api/v1/reviews?status=PENDING&productId=…&limit=20&cursor=… */
export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    assertReviewsEnabled(runtime.env);
    const session = await authenticateRead(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const query = parseReviewListQuery(new URL(request.url).searchParams);

    const cursorFilter: Prisma.ReviewWhereInput | null =
      query.cursor === null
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

    const where: Prisma.ReviewWhereInput = {
      ...(query.status === 'all' ? {} : { status: query.status }),
      ...(query.productId === null ? {} : { productId: query.productId }),
      ...(cursorFilter === null ? {} : { AND: [cursorFilter] }),
    };

    const rows = await runtime.prisma.review.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      include: {
        product: { select: { id: true, slug: true, name: true, deletedAt: true } },
      },
    });

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && lastRow !== undefined
        ? encodeReviewCursor({ createdAt: lastRow.createdAt, id: lastRow.id })
        : null;

    return jsonResponse(
      okEnvelope({
        items: pageRows.map((row) =>
          toAdminReviewDto({
            id: row.id,
            productId: row.productId,
            rating: row.rating,
            title: row.title,
            body: row.body,
            authorName: row.authorName,
            authorEmail: row.authorEmail,
            verifiedPurchase: row.verifiedPurchase,
            status: row.status,
            consentVersion: row.consentVersion,
            consentAt: row.consentAt,
            moderatedAt: row.moderatedAt,
            createdAt: row.createdAt,
            product: row.product,
          }),
        ),
        nextCursor,
      }),
      { status: 200 },
    );
  } catch (error) {
    return routeErrorResponse(error, requestId, 'review-list');
  }
}