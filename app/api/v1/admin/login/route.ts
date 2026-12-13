import {
  ApiError,
  errorEnvelope,
  jsonResponse,
  logStructured,
  newRequestId,
  okEnvelope,
} from '@/lib/admin-errors';
import {
  assertSafeMutationRequest,
  deriveExpectedOrigin,
  getClientIp,
  hashIp,
  loginAdmin,
  readUserAgent,
  validateReturnTo,
} from '@/lib/admin-auth';
import {
  assertMediaAdminEnabled,
  retryHeaders,
  routeErrorResponse,
  writeAudit,
} from '@/lib/media-route-utils';
import { getMediaRuntime } from '@/lib/media-runtime';

export const runtime = 'nodejs';
export const maxDuration = 30;

type LoginBody = {
  username?: unknown;
  password?: unknown;
  turnstileToken?: unknown;
  returnTo?: unknown;
};

function expectedTurnstileHostname(): string | undefined {
  const host = process.env.NEXT_PUBLIC_SITE_URL;
  if (!host) return undefined;
  try {
    return new URL(host).hostname;
  } catch {
    return undefined;
  }
}

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const expectedOrigin = deriveExpectedOrigin(
      request.headers,
      process.env.NEXT_PUBLIC_SITE_URL,
    );
    assertSafeMutationRequest(request.headers, expectedOrigin);

    if (!runtime.env.adminUsername || !runtime.env.adminPasswordHash) {
      throw new ApiError(500, 'INTERNAL', 'The admin is not configured.');
    }
    if (!runtime.env.adminSessionSecret || !runtime.env.adminIpHashSalt) {
      throw new ApiError(500, 'INTERNAL', 'The admin session is not configured.');
    }

    let body: LoginBody;
    try {
      body = (await request.json()) as LoginBody;
    } catch {
      throw new ApiError(400, 'INVALID_REQUEST', 'The request body must be valid JSON.');
    }
    if (
      typeof body.username !== 'string' ||
      typeof body.password !== 'string' ||
      body.username.length === 0 ||
      body.password.length === 0
    ) {
      throw new ApiError(400, 'INVALID_REQUEST', 'Username and password are required.');
    }

    const ip = getClientIp(request.headers, {
      behindCloudflare: runtime.env.behindCloudflare,
    });
    const ipHash = hashIp(ip, runtime.env.adminIpHashSalt);
    const userAgent = readUserAgent(request.headers);
    const returnTo = validateReturnTo(body.returnTo);

    const result = await loginAdmin({
      store: runtime.sessionStore,
      rateLimiter: runtime.rateLimiter,
      secret: runtime.env.adminSessionSecret,
      ipHashSalt: runtime.env.adminIpHashSalt,
      adminUsername: runtime.env.adminUsername,
      adminPasswordHash: runtime.env.adminPasswordHash,
      turnstile: {
        token: typeof body.turnstileToken === 'string' ? body.turnstileToken : null,
        ip,
        secretKey: runtime.env.turnstileSecretKey,
        expectedHostname: expectedTurnstileHostname(),
        // Fail-closed in production: a missing secret rejects the login (C1).
        enforce: runtime.env.isProduction,
      },
      username: body.username,
      password: body.password,
      ip,
      userAgent,
    });

    if (!result.ok) {
      logStructured('admin_login_rejected', {
        component: 'admin-login',
        requestId,
        code: result.code,
        ipHash,
      });
      await runtime.prisma
        .$transaction(async (tx) => {
          await writeAudit(tx, { actorId: 'anonymous', actorType: 'SYSTEM' }, {
            action: 'auth.login_failed',
            entityType: 'admin',
            ipHash,
            userAgent,
          });
        })
        .catch(() => undefined);

      const headers =
        result.retryAfterSeconds !== undefined
          ? retryHeaders(result.retryAfterSeconds)
          : undefined;
      return jsonResponse(
        errorEnvelope(result.code, result.message),
        { status: result.status, ...(headers === undefined ? {} : { headers }) },
      );
    }

    await runtime.prisma.$transaction(async (tx) => {
      await writeAudit(tx, { actorId: runtime.env.adminUsername, actorType: 'ADMIN' }, {
        action: 'auth.login',
        entityType: 'admin',
        ipHash,
        userAgent,
      });
    });

    return jsonResponse(okEnvelope({ returnTo }), {
      status: 200,
      headers: { 'Set-Cookie': result.session.cookie },
    });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'admin-login');
  }
}
