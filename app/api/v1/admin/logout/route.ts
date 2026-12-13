import { newRequestId, okEnvelope, jsonResponse, logStructured } from '@/lib/admin-errors';
import {
  buildClearSessionCookie,
  getClientIp,
  hashIp,
  logoutAdmin,
  readUserAgent,
} from '@/lib/admin-auth';
import {
  assertMediaAdminEnabled,
  authenticateMutation,
  routeErrorResponse,
  writeAudit,
} from '@/lib/media-route-utils';
import { getMediaRuntime } from '@/lib/media-runtime';

export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    // Logout is a mutation and requires the CSRF/Origin guard too (C3).
    const session = await authenticateMutation(request, runtime);
    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    await logoutAdmin({
      store: runtime.sessionStore,
      secret: runtime.env.adminSessionSecret,
      cookieHeader: request.headers.get('cookie'),
    });
    await runtime.prisma.$transaction(async (tx) => {
      await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
        action: 'auth.logout',
        entityType: 'admin',
        ipHash,
        userAgent,
      });
    });
    logStructured('admin_logout', {
      component: 'admin-logout',
      requestId,
      ipHash,
    });

    return jsonResponse(okEnvelope({ ok: true }), {
      status: 200,
      headers: { 'Set-Cookie': buildClearSessionCookie() },
    });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'admin-logout');
  }
}
