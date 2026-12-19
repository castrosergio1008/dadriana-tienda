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
import { parseSlug } from '@/lib/product-catalog';

export const runtime = 'nodejs';
export const maxDuration = 30;

type SelectionEntryDto = { slug: string };
type SelectionsDto = { masVendidos: SelectionEntryDto[]; masReferenciados: SelectionEntryDto[] };

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseSelectionEntries(value: unknown, field: string): SelectionEntryDto[] {
  if (!Array.isArray(value)) {
    throw new ApiError(400, 'INVALID_SELECTIONS', `\`${field}\` must be an array.`, { field });
  }
  const entries: SelectionEntryDto[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!isRecord(item)) {
      throw new ApiError(400, 'INVALID_SELECTIONS', `Each \`${field}\` item must be an object.`, { field });
    }
    const slug = parseSlug(item.slug);
    if (slug === null) {
      throw new ApiError(400, 'INVALID_SELECTIONS', `Each \`${field}\` item needs a valid slug.`, { field });
    }
    if (seen.has(slug)) continue; // dedupe silently to keep the list clean
    seen.add(slug);
    entries.push({ slug });
  }
  return entries;
}

function parseSelectionsPayload(body: unknown): {
  selections: SelectionsDto;
  showPricesInHome: boolean | undefined;
} {
  if (!isRecord(body)) {
    throw new ApiError(400, 'INVALID_SELECTIONS', 'Body must be a JSON object.');
  }
  const selections = isRecord(body.selections) ? body.selections : body;
  const masVendidos = parseSelectionEntries(
    (selections as { readonly [key: string]: unknown }).masVendidos ??
      (selections as { readonly [key: string]: unknown }).mas_vendidos,
    'masVendidos',
  );
  const masReferenciados = parseSelectionEntries(
    (selections as { readonly [key: string]: unknown }).masReferenciados ??
      (selections as { readonly [key: string]: unknown }).mas_referenciados,
    'masReferenciados',
  );

  const rawShowPrices = body.showPricesInHome ?? body.show_prices_in_home;
  if (rawShowPrices !== undefined && typeof rawShowPrices !== 'boolean') {
    throw new ApiError(
      400,
      'INVALID_SELECTIONS',
      '`showPricesInHome` must be a boolean.',
      { field: 'showPricesInHome' },
    );
  }

  return {
    selections: { masVendidos, masReferenciados },
    showPricesInHome: typeof rawShowPrices === 'boolean' ? rawShowPrices : undefined,
  };
}

function readStoredSelections(value: unknown): SelectionsDto {
  if (!isRecord(value)) return { masVendidos: [], masReferenciados: [] };
  const read = (key: string): SelectionEntryDto[] => {
    const list = value[key];
    if (!Array.isArray(list)) return [];
    const entries: SelectionEntryDto[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      if (!isRecord(item)) continue;
      const slug = parseSlug(item.slug);
      if (slug === null || seen.has(slug)) continue;
      seen.add(slug);
      entries.push({ slug });
    }
    return entries;
  };
  return { masVendidos: read('mas_vendidos'), masReferenciados: read('mas_referenciados') };
}

async function listSelectionProducts() {
  const runtime = getMediaRuntime();
  const rows = await runtime.prisma.product.findMany({
    where: { deletedAt: null },
    select: {
      slug: true,
      name: true,
      brand: true,
      published: true,
      available: true,
      brandRef: { select: { name: true } },
    },
    orderBy: [{ published: 'desc' }, { name: 'asc' }],
  });
  return rows.map((row) => ({
    slug: row.slug,
    name: row.name,
    brandName: row.brandRef?.name ?? row.brand ?? null,
    published: row.published,
    available: row.available,
  }));
}

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    const runtime = getMediaRuntime();
    assertMediaAdminEnabled(runtime.env);
    const session = await authenticateRead(request, runtime);
    const apiLimit = await enforceApiRateLimit(runtime, session.jti);
    if (!apiLimit.allowed) return rateLimitedResponse(apiLimit);

    const [selectionsRow, showPricesRow, products] = await Promise.all([
      runtime.prisma.appConfig.findUnique({ where: { key: 'selections' }, select: { value: true } }),
      runtime.prisma.appConfig.findUnique({ where: { key: 'show_prices_in_home' }, select: { value: true } }),
      listSelectionProducts(),
    ]);

    const selections = readStoredSelections(selectionsRow?.value);
    const showPricesInHome = showPricesRow?.value === true;

    return jsonResponse(okEnvelope({ selections, showPricesInHome, products }), { status: 200 });
  } catch (error) {
    return routeErrorResponse(error, requestId, 'home-selections');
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

    const payload = parseSelectionsPayload(await readJsonBody(request));

    // Validate that referenced slugs exist (non-deleted). This keeps the list
    // clean while the Home resolver still degrades safely for orphans.
    const requestedSlugs = [...new Set([
      ...payload.selections.masVendidos.map((e) => e.slug),
      ...payload.selections.masReferenciados.map((e) => e.slug),
    ])];
    if (requestedSlugs.length > 0) {
      const known = await runtime.prisma.product.findMany({
        where: { slug: { in: requestedSlugs }, deletedAt: null },
        select: { slug: true },
      });
      const knownSet = new Set(known.map((row) => row.slug));
      const missing = requestedSlugs.filter((slug) => !knownSet.has(slug));
      if (missing.length > 0) {
        throw new ApiError(
          422,
          'INVALID_SELECTIONS',
          'Some selected products do not exist.',
          { missing },
        );
      }
    }

    const beforeRows = await runtime.prisma.appConfig.findMany({
      where: { key: { in: ['selections', 'show_prices_in_home'] } },
      select: { key: true, value: true },
    });
    const before: Record<string, unknown> = {};
    for (const row of beforeRows) before[row.key] = row.value;

    const showPricesInHome =
      payload.showPricesInHome ?? before.show_prices_in_home === true;

    const selectionsValue = {
      mas_vendidos: payload.selections.masVendidos.map((e) => ({ slug: e.slug })),
      mas_referenciados: payload.selections.masReferenciados.map((e) => ({ slug: e.slug })),
    };

    const ipHash = hashIp(
      getClientIp(request.headers, { behindCloudflare: runtime.env.behindCloudflare }),
      runtime.env.adminIpHashSalt,
    );
    const userAgent = readUserAgent(request.headers);

    await runtime.prisma.$transaction(async (tx) => {
      await tx.appConfig.upsert({
        where: { key: 'selections' },
        create: { key: 'selections', value: selectionsValue },
        update: { value: selectionsValue },
      });
      await tx.appConfig.upsert({
        where: { key: 'show_prices_in_home' },
        create: { key: 'show_prices_in_home', value: showPricesInHome },
        update: { value: showPricesInHome },
      });
      await writeAudit(tx, { actorId: session.adminId, actorType: 'ADMIN' }, {
        action: 'home.selections.save',
        entityType: 'app_config',
        entityId: 'selections',
        before,
        after: { selections: selectionsValue, show_prices_in_home: showPricesInHome },
        userAgent,
        ipHash,
      });
    });

    const products = await listSelectionProducts();
    return jsonResponse(
      okEnvelope({ selections: payload.selections, showPricesInHome, products }),
      { status: 200 },
    );
  } catch (error) {
    return routeErrorResponse(error, requestId, 'home-selections');
  }
}
