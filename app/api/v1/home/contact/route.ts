import { ApiError, jsonResponse, newRequestId, okEnvelope } from '@/lib/admin-errors';
import { getClientIp, hashIp, readUserAgent } from '@/lib/admin-auth';
import {
  assertMediaAdminEnabled,
  authenticateMutation,
  authenticateRead,
  enforceApiRateLimit,
  rateLimitedResponse,
  readJsonBody,
  routeErrorResponse,
  writeAudit,
} from '@/lib/media-route-utils';
import { getMediaRuntime } from '@/lib/media-runtime';

export const runtime = 'nodejs';
export const maxDuration = 30;

const WHATSAPP_NUMBER_PATTERN = /^57\d{10}$/;

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeWhatsappNumber(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new ApiError(400, 'INVALID_WHATSAPP_NUMBER', 'El número de WhatsApp debe ser texto.');
  }
  const trimmed = value.trim();
  if (trimmed === '') return null;

  // Accept common human formats (+57, spaces, dashes) and normalize to digits.
  const digits = trimmed.replace(/[\s\-()+]/g, '');
  if (!WHATSAPP_NUMBER_PATTERN.test(digits)) {
    throw new ApiError(
      400,
      'INVALID_WHATSAPP_NUMBER',
      'Usa el formato 57 + 10 dígitos (ejemplo: 573001234567).',
      { field: 'whatsappNumber' },
    );
  }
  return digits;
}

function readStoredWhatsappNumber(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return WHATSAPP_NUMBER_PATTERN.test(trimmed) ? trimmed : null;
}

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateRead(request, runtime);
    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const row = await runtime.prisma.appConfig.findUnique({
      where: { key: 'whatsapp_number' },
      select: { value: true },
    });

    return jsonResponse(
      okEnvelope({ whatsappNumber: readStoredWhatsappNumber(row?.value) }),
      { status: 200 },
    );
  } catch (error) {
    return routeErrorResponse(error, requestId, 'home-contact');
  }
}

export async function PUT(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateMutation(request, runtime);
    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const body = await readJsonBody(request);
    if (!isRecord(body)) {
      throw new ApiError(400, 'INVALID_WHATSAPP_NUMBER', 'El cuerpo debe ser un objeto JSON.');
    }

    const whatsappNumber = normalizeWhatsappNumber(body.whatsappNumber ?? body.whatsapp_number);

    const beforeRow = await runtime.prisma.appConfig.findUnique({
      where: { key: 'whatsapp_number' },
      select: { value: true },
    });
    const beforeValue = readStoredWhatsappNumber(beforeRow?.value);

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    await runtime.prisma.$transaction(async (tx) => {
      if (whatsappNumber === null) {
        await tx.appConfig.deleteMany({ where: { key: 'whatsapp_number' } });
      } else {
        await tx.appConfig.upsert({
          where: { key: 'whatsapp_number' },
          create: { key: 'whatsapp_number', value: whatsappNumber },
          update: { value: whatsappNumber },
        });
      }

      await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
        action: 'home.contact.save',
        entityType: 'app_config',
        entityId: 'whatsapp_number',
        before: { whatsapp_number: beforeValue },
        after: { whatsapp_number: whatsappNumber },
        userAgent,
        ipHash,
      });
    });

    return jsonResponse(okEnvelope({ whatsappNumber }), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'home-contact');
  }
}
