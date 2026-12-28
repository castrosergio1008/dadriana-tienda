import 'server-only';

import type { Prisma, PrismaClient } from '@prisma/client';
import { getMediaRuntime } from './media-runtime';
import {
  buildProductCardData,
  coverImageUrl,
  hoverImageUrl,
  loadProductGalleries,
  type CatalogCard,
  type GalleryRow,
  type ProductCardData,
} from './product-catalog';
import { loadCatalogPage, parseCatalogFilters, type CatalogFilterQuery, type CatalogPageItem } from './catalog-filters';
import {
  buildBreadcrumbJsonLd,
  buildItemListJsonLd,
  buildPlpHref,
  getPlpRoutePath,
  resolveCanonicalAndRobots,
  type CanonicalRobots,
  type PlpRouteKey,
  type PlpFacetOption,
  type PlpFacets,
} from './catalog-plp-shared';

export type { CanonicalRobots, PlpRouteKey, PlpFacetOption, PlpFacets };
export { buildBreadcrumbJsonLd, buildItemListJsonLd, buildPlpHref, getPlpRoutePath, resolveCanonicalAndRobots };

export type PlpItem = ProductCardData & { createdAt: string };

export type PlpData = {
  items: PlpItem[];
  nextCursor: string | null;
  total: number;
  filters: CatalogFilterQuery;
  suggestions: PlpItem[];
};



const USAGE_LABELS: Record<string, string> = {
  DAILY: 'Uso diario',
  NIGHTLY: 'Uso nocturno',
  WEEKLY: 'Uso semanal',
  AS_NEEDED: 'Según necesidad',
};

const SKIN_LABELS: Record<string, string> = {
  NORMAL: 'Normal',
  DRY: 'Seca',
  OILY: 'Grasa',
  MIXED: 'Mixta',
  SENSITIVE: 'Sensible',
  MATURE: 'Madura',
};

function toCatalogCard(item: CatalogPageItem): CatalogCard {
  return {
    slug: item.slug,
    name: item.name,
    brand: item.brand,
    ...(item.brandName === undefined ? {} : { brandName: item.brandName }),
    available: item.available,
    priceLabel: item.priceLabel,
    priceCents: item.priceCents,
    shortDescription: item.shortDescription,
    benefits: item.benefits,
    size: item.size,
    skinTypes: item.skinTypes,
    ratingAverage: item.ratingAverage,
    ratingCount: item.ratingCount,
    compareAtPrice: item.compareAtPrice,
    stockCount: item.stockCount,
    publishedAt: item.publishedAt,
  };
}

function enrichItem(item: CatalogPageItem, gallery: readonly GalleryRow[] | undefined): PlpItem {
  const card = toCatalogCard(item);
  const image = coverImageUrl(gallery);
  const hoverImage = hoverImageUrl(gallery);
  return {
    ...buildProductCardData({
      ...card,
      ...(image ? { image } : {}),
      ...(hoverImage ? { hoverImage } : {}),
    }),
    createdAt: item.createdAt,
  };
}

function normalizePriceParams(searchParams: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams(searchParams);
  // Progressive enhancement: allow peso inputs (no-JS GET form) and convert to cents.
  for (const [pesoKey, centsKey] of [['minPricePesos', 'minPriceCents'], ['maxPricePesos', 'maxPriceCents']] as const) {
    if (!out.has(centsKey) && out.has(pesoKey)) {
      const raw = out.get(pesoKey)?.trim() ?? '';
      out.delete(pesoKey);
      if (raw !== '' && /^\d+$/.test(raw)) out.set(centsKey, String(Number(raw) * 100));
    } else {
      out.delete(pesoKey);
    }
  }
  return out;
}

function parseCatalogFiltersForCount(searchParams: URLSearchParams): CatalogFilterQuery {
  const copy = new URLSearchParams(normalizePriceParams(searchParams));
  copy.delete('cursor');
  return parseCatalogFilters(copy);
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

function matchesQuery(row: { name: string; brand: string; slug: string }, q: string | null): boolean {
  if (q === null) return true;
  const needle = normalizeText(q.trim());
  if (needle.length === 0) return true;
  return [row.name, row.brand, row.slug].some((v) => normalizeText(v).includes(needle));
}

function matchesBaseFilters(
  row: {
    lineSlug: string | null;
    usageTypes: string[];
    skinTypes: string[];
    priceCents: bigint | null;
    available: boolean;
    name: string;
    brand: string;
    slug: string;
  },
  filters: CatalogFilterQuery,
  exclude: 'line' | 'usage' | 'skin' | 'price' | 'available' | 'q' | null,
): boolean {
  if (exclude !== 'line' && filters.line !== null && row.lineSlug !== filters.line) return false;
  if (exclude !== 'usage' && filters.usage.length > 0 && !filters.usage.some((u) => row.usageTypes.includes(u))) return false;
  if (exclude !== 'skin' && filters.skin.length > 0 && !filters.skin.some((s) => row.skinTypes.includes(s))) return false;
  if (exclude !== 'available' && filters.available && !row.available) return false;
  if (exclude !== 'q' && !matchesQuery(row, filters.q)) return false;
  if (exclude !== 'price') {
    const price = row.priceCents === null ? null : Number(row.priceCents);
    if (filters.minPriceCents !== null && (price === null || price < Number(filters.minPriceCents))) return false;
    if (filters.maxPriceCents !== null && (price === null || price > Number(filters.maxPriceCents))) return false;
  }
  return true;
}

async function countCatalog(prisma: PrismaClient, filters: CatalogFilterQuery): Promise<number> {
  const and: Prisma.ProductWhereInput[] = [];
  if (filters.q !== null) {
    and.push({
      OR: [
        { name: { contains: filters.q, mode: 'insensitive' } },
        { brand: { contains: filters.q, mode: 'insensitive' } },
        { slug: { contains: filters.q, mode: 'insensitive' } },
      ],
    });
  }
  let lineId: string | null = null;
  if (filters.line !== null) {
    const line = await prisma.productLine.findFirst({
      where: { slug: filters.line, deletedAt: null, isActive: true },
      select: { id: true },
    });
    if (line === null) return 0;
    lineId = line.id;
  }
  const where: Prisma.ProductWhereInput = {
    published: true,
    deletedAt: null,
    ...(lineId === null ? {} : { lineId }),
    ...(filters.usage.length === 0 ? {} : { usageTypes: { hasSome: filters.usage } }),
    ...(filters.skin.length === 0 ? {} : { skinTypes: { hasSome: filters.skin } }),
    ...(filters.minPriceCents === null && filters.maxPriceCents === null
      ? {}
      : {
          priceCents: {
            ...(filters.minPriceCents === null ? {} : { gte: filters.minPriceCents }),
            ...(filters.maxPriceCents === null ? {} : { lte: filters.maxPriceCents }),
          },
        }),
    ...(filters.available ? { available: true } : {}),
    ...(and.length === 0 ? {} : { AND: and }),
  };
  return prisma.product.count({ where });
}

export async function loadPlpData(searchParams: URLSearchParams): Promise<PlpData> {
  const prisma = getMediaRuntime().prisma;
  const normalized = normalizePriceParams(searchParams);
  let safeParams = normalized;
  try {
    parseCatalogFilters(normalized);
  } catch {
    // Invalid/tampered params fall back to the default catalog view.
    safeParams = new URLSearchParams();
  }

  const page = await loadCatalogPage(prisma, safeParams);
  const slugs = page.items.map((item) => item.slug);
  const galleries = slugs.length > 0
    ? await loadProductGalleries(prisma, slugs)
    : new Map<string, readonly GalleryRow[]>();

  const filters = parseCatalogFiltersForCount(safeParams);
  const total = await countCatalog(prisma, filters);

  const items = page.items.map((item) => enrichItem(item, galleries.get(item.slug)));

  let suggestions: PlpItem[] = [];
  if (items.length === 0) {
    const fallback = await prisma.product.findMany({
      where: { published: true, deletedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 4,
      select: {
        slug: true,
        name: true,
        brand: true,
        brandRef: { select: { name: true } },
        available: true,
        priceLabel: true,
        priceCents: true,
        shortDescription: true,
        benefits: true,
        size: true,
        skinTypes: true,
        ratingAverage: true,
        ratingCount: true,
        compareAtPrice: true,
        stockCount: true,
        publishedAt: true,
        createdAt: true,
      },
    });
    const fbSlugs = fallback.map((p) => p.slug);
    const fbGalleries = fbSlugs.length > 0 ? await loadProductGalleries(prisma, fbSlugs) : new Map();
    suggestions = fallback.map((p) => enrichItem({
      ...p,
      brandName: p.brandRef?.name ?? undefined,
      priceCents: p.priceCents as bigint | null,
      publishedAt: p.publishedAt as Date | null,
      createdAt: (p.createdAt as Date).toISOString(),
    } as unknown as CatalogPageItem, fbGalleries.get(p.slug)));
  }

  return {
    items,
    nextCursor: page.nextCursor,
    total,
    filters,
    suggestions,
  };
}

export async function loadPlpFacets(
  searchParams: URLSearchParams,
  route: PlpRouteKey,
): Promise<PlpFacets> {
  const prisma = getMediaRuntime().prisma;
  let filters: CatalogFilterQuery;
  try {
    const copy = new URLSearchParams(normalizePriceParams(searchParams));
    copy.delete('cursor');
    filters = parseCatalogFilters(copy);
  } catch {
    filters = parseCatalogFilters(new URLSearchParams());
  }

  const [rows, lines] = await Promise.all([
    prisma.product.findMany({
      where: { published: true, deletedAt: null },
      select: {
        slug: true,
        name: true,
        brand: true,
        available: true,
        priceCents: true,
        usageTypes: true,
        skinTypes: true,
        line: { select: { slug: true, name: true } },
      },
    }),
    prisma.productLine.findMany({
      where: { deletedAt: null, isActive: true },
      select: { slug: true, name: true },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    }),
  ]);

  type FacetRow = {
    lineSlug: string | null;
    lineName: string | null;
    usageTypes: string[];
    skinTypes: string[];
    priceCents: bigint | null;
    available: boolean;
    name: string;
    brand: string;
    slug: string;
  };

  const facetRows: FacetRow[] = rows.map((r) => ({
    lineSlug: r.line?.slug ?? null,
    lineName: r.line?.name ?? null,
    usageTypes: r.usageTypes as string[],
    skinTypes: r.skinTypes as string[],
    priceCents: r.priceCents as bigint | null,
    available: r.available,
    name: r.name,
    brand: r.brand,
    slug: r.slug,
  }));

  const countsAvailable = facetRows.length <= 1000;

  const lineCounts = new Map<string, number>();
  const usageCounts = new Map<string, number>();
  const skinCounts = new Map<string, number>();
  let availableCount = 0;
  let minPrice: number | null = null;
  let maxPrice: number | null = null;

  for (const row of facetRows) {
    if (matchesBaseFilters(row, filters, 'line') && row.lineSlug) {
      lineCounts.set(row.lineSlug, (lineCounts.get(row.lineSlug) ?? 0) + 1);
    }
    if (matchesBaseFilters(row, filters, 'usage')) {
      for (const u of row.usageTypes) usageCounts.set(u, (usageCounts.get(u) ?? 0) + 1);
    }
    if (matchesBaseFilters(row, filters, 'skin')) {
      for (const s of row.skinTypes) skinCounts.set(s, (skinCounts.get(s) ?? 0) + 1);
    }
    if (matchesBaseFilters(row, filters, 'available') && row.available) availableCount += 1;
    if (matchesBaseFilters(row, filters, 'price') && row.priceCents !== null) {
      const n = Number(row.priceCents);
      minPrice = minPrice === null ? n : Math.min(minPrice, n);
      maxPrice = maxPrice === null ? n : Math.max(maxPrice, n);
    }
  }

  const lineOptions: PlpFacetOption[] = lines
    .map((l) => ({
      value: l.slug,
      label: l.name,
      count: lineCounts.get(l.slug) ?? 0,
      selected: filters.line === l.slug,
    }))
    .filter((o) => o.count > 0 || o.selected);

  const usageOptions: PlpFacetOption[] = (Object.keys(USAGE_LABELS) as string[])
    .map((value) => ({
      value,
      label: USAGE_LABELS[value] ?? value,
      count: usageCounts.get(value) ?? 0,
      selected: filters.usage.includes(value as never),
    }))
    .filter((o) => o.count > 0 || o.selected);

  const skinOptions: PlpFacetOption[] = (Object.keys(SKIN_LABELS) as string[])
    .map((value) => ({
      value,
      label: SKIN_LABELS[value] ?? value,
      count: skinCounts.get(value) ?? 0,
      selected: filters.skin.includes(value as never),
    }))
    .filter((o) => o.count > 0 || o.selected);

  const chips: PlpFacets['activeChips'] = [];
  if (filters.q) {
    chips.push({ key: 'q', label: `Búsqueda: ${filters.q}`, href: buildPlpHref(route, searchParams, { q: null }) });
  }
  if (filters.line) {
    const name = lines.find((l) => l.slug === filters.line)?.name ?? filters.line;
    chips.push({ key: 'line', label: `Línea: ${name}`, href: buildPlpHref(route, searchParams, { line: null }) });
  }
  for (const u of filters.usage) {
    const next = filters.usage.filter((x) => x !== u);
    chips.push({ key: `usage:${u}`, label: `Uso: ${USAGE_LABELS[u] ?? u}`, href: buildPlpHref(route, searchParams, { usage: next.length ? next : null }) });
  }
  for (const s of filters.skin) {
    const next = filters.skin.filter((x) => x !== s);
    chips.push({ key: `skin:${s}`, label: `Piel: ${SKIN_LABELS[s] ?? s}`, href: buildPlpHref(route, searchParams, { skin: next.length ? next : null }) });
  }
  if (filters.minPriceCents !== null || filters.maxPriceCents !== null) {
    const min = filters.minPriceCents !== null ? `$${Math.round(Number(filters.minPriceCents) / 100).toLocaleString('es-CO')}` : '';
    const max = filters.maxPriceCents !== null ? `$${Math.round(Number(filters.maxPriceCents) / 100).toLocaleString('es-CO')}` : '';
    const label = `Precio: ${min}${min && max ? ' - ' : ''}${max || (min ? '+' : '')}`;
    chips.push({ key: 'price', label, href: buildPlpHref(route, searchParams, { minPriceCents: null, maxPriceCents: null }) });
  }
  if (filters.available) {
    chips.push({ key: 'available', label: 'Solo disponibles', href: buildPlpHref(route, searchParams, { available: null }) });
  }

  return {
    lines: lineOptions,
    usage: usageOptions,
    skin: skinOptions,
    availableCount,
    selectedAvailable: filters.available,
    priceBounds: { minCents: minPrice, maxCents: maxPrice },
    countsAvailable,
    activeChips: chips,
  };
}
