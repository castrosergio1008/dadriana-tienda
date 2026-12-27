import {
  jsonResponse,
  newRequestId,
  okEnvelope,
} from '@/lib/admin-errors';
import {
  assertMediaAdminEnabled,
  authenticateRead,
  enforceApiRateLimit,
  rateLimitedResponse,
  routeErrorResponse,
} from '@/lib/media-route-utils';
import { getMediaRuntime } from '@/lib/media-runtime';

export const runtime = 'nodejs';
export const maxDuration = 30;

/** Admin list of live (non-deleted) brands for selectors. */
export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateRead(request, runtime);

    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const brands = await runtime.prisma.brand.findMany({
      where: { deletedAt: null },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, slug: true, isActive: true },
    });

    return jsonResponse(okEnvelope({ items: brands }), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'brand-list');
  }
}
