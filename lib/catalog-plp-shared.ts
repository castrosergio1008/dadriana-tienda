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
