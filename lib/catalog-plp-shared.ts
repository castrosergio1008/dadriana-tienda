export type PlpRouteKey = 'catalogo' | 'buscar' | 'piel' | 'cabello' | 'marcas';

export type PlpFacetOption = {
  value: string;
  label: string;
  count: number;
  selected: boolean;
};

export type PlpFacets = {
  lines: PlpFacetOption[];
  usage: PlpFacetOption[];
  skin: PlpFacetOption[];
  availableCount: number;
  selectedAvailable: boolean;
  priceBounds: { minCents: number | null; maxCents: number | null };
  countsAvailable: boolean;
  activeChips: { key: string; label: string; href: string }[];
};

export const ROUTE_PATHS: Record<PlpRouteKey, string> = {
  catalogo: '/catalogo',
  buscar: '/buscar',
  piel: '/piel',
  cabello: '/cabello',
  marcas: '/marcas',
};

export function getPlpRoutePath(route: PlpRouteKey): string {
  return ROUTE_PATHS[route];
}

export type CanonicalRobots = {
  canonicalPath: string;
  robots: { index: boolean; follow: boolean };
  hasFilterState: boolean;
};

const FILTER_STATE_KEYS = [
  'line', 'usage', 'skin', 'minPriceCents', 'maxPriceCents',
  'minPricePesos', 'maxPricePesos', 'available', 'q', 'sort', 'cursor', 'limit',
];

function hasMeaningfulValue(value: string): boolean {
  return value.trim() !== '';
}

function isMeaningfulParam(key: string, searchParams: URLSearchParams): boolean {
  const values = searchParams.getAll(key);
  if (values.length === 0) return false;
  // `available` is only meaningful when explicitly true.
  if (key === 'available') return values.some((v) => v.trim() === 'true');
  return values.some(hasMeaningfulValue);
}

export function cleanCatalogSearchParams(searchParams: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams();
  for (const key of FILTER_STATE_KEYS) {
    const values = searchParams.getAll(key);
    for (const value of values) {
      if (!hasMeaningfulValue(value)) continue;
      if (key === 'available' && value.trim() !== 'true') continue;
      out.append(key, value.trim());
    }
  }
  return out;
}

export function resolveCanonicalAndRobots(
  route: PlpRouteKey,
  searchParams: URLSearchParams,
): CanonicalRobots {
  const base = getPlpRoutePath(route);
  const clean = cleanCatalogSearchParams(searchParams);
  const hasFilterState = FILTER_STATE_KEYS.some((key) => isMeaningfulParam(key, clean));
  const indexable = route !== 'buscar' && !hasFilterState;
  return {
    canonicalPath: base,
    robots: { index: indexable, follow: true },
    hasFilterState,
  };
}

export function buildPlpHref(
  route: PlpRouteKey,
  searchParams: URLSearchParams,
  patch: Record<string, string | string[] | null>,
): string {
  const next = cleanCatalogSearchParams(searchParams);
  if (!('cursor' in patch)) next.delete('cursor');
  for (const [key, value] of Object.entries(patch)) {
    next.delete(key);
    if (value === null) continue;
    const values = Array.isArray(value) ? value : [value];
    for (const v of values) {
      if (v.trim() !== '') next.append(key, v.trim());
    }
  }
  // Remove meaningless availability.
  if (next.has('available') && next.get('available') !== 'true') next.delete('available');
  const query = next.toString();
  const base = getPlpRoutePath(route);
  return query ? `${base}?${query}` : base;
}

export function pesosFromCentsParam(searchParams: URLSearchParams, key: string): string {
  const value = searchParams.get(key);
  if (!value || !/^\d+$/.test(value)) return '';
  return String(Math.round(Number(value) / 100));
}

/**
 * Builds clean PLP params from a filter form: converts peso inputs to cents and
 * omits empty or default values so only active filters remain in the URL.
 */
export function filterParamsFromFormData(data: FormData): URLSearchParams {
  const next = new URLSearchParams();

  const q = String(data.get('q') ?? '').trim();
  if (q) next.set('q', q);

  const sort = String(data.get('sort') ?? 'newest').trim();
  if (sort && sort !== 'newest') next.set('sort', sort);

  for (const key of ['usage', 'skin'] as const) {
    for (const value of data.getAll(key)) {
      const v = String(value).trim();
      if (v) next.append(key, v);
    }
  }

  const line = String(data.get('line') ?? '').trim();
  if (line) next.set('line', line);

  const maxPriceCents = 100_000_000_000n;
  for (const [pesoKey, centsKey] of [
    ['minPricePesos', 'minPriceCents'],
    ['maxPricePesos', 'maxPriceCents'],
  ] as const) {
    const raw = String(data.get(pesoKey) ?? '').trim();
    if (!/^\d+$/.test(raw)) continue;
    const cents = BigInt(raw) * 100n;
    if (cents > 0n && cents <= maxPriceCents) {
      next.set(centsKey, String(cents));
    }
  }

  if (data.get('available') === 'true') next.set('available', 'true');

  return next;
}

export function buildFilterHref(route: PlpRouteKey, data: FormData): string {
  // Empty patch resets pagination (cursor) whenever filters change.
  return buildPlpHref(route, filterParamsFromFormData(data), {});
}

export function shouldAutoApplyOnChange(target: { type?: string } | null): boolean {
  return target?.type === 'checkbox' || target?.type === 'radio';
}

export function buildBreadcrumbJsonLd(route: PlpRouteKey, label: string): Record<string, unknown> {
  const base = getPlpRoutePath(route);
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: '/' },
      { '@type': 'ListItem', position: 2, name: label, item: base },
    ],
  };
}

export function buildItemListJsonLd(items: { slug: string; name: string }[], route: PlpRouteKey): Record<string, unknown> {
  const base = getPlpRoutePath(route);
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      url: `/productos/${item.slug}`,
      name: item.name,
    })),
    url: base,
  };
}
