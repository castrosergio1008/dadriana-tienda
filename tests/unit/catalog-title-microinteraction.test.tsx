import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { PlpFacets } from '../../lib/catalog-plp-shared';
import type { PlpData } from '../../lib/catalog-plp';
import { CatalogShell } from '../../components/catalog/CatalogShell';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/catalogo',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/image', () => ({
  default: (props: React.ImgHTMLAttributes<HTMLImageElement>) => {
    const htmlProps = { ...props };
    delete (htmlProps as { priority?: boolean }).priority;
    return React.createElement('img', htmlProps);
  },
}));

const data: PlpData = {
  items: [],
  nextCursor: null,
  total: 0,
  suggestions: [],
  filters: {
    line: null,
    usage: [],
    skin: [],
    minPriceCents: null,
    maxPriceCents: null,
    available: false,
    q: null,
    sort: 'newest',
    limit: 50,
    cursor: null,
  },
};

const facets: PlpFacets = {
  lines: [],
  usage: [],
  skin: [],
  availableCount: 0,
  selectedAvailable: false,
  priceBounds: { minCents: null, maxCents: null },
  countsAvailable: true,
  activeChips: [],
};

function h1Text(html: string): string {
  const match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
  if (!match) throw new Error('h1 not found in rendered markup');
  return match[1].replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, '');
}

describe('Catalog title microinteraction scope', () => {
  it('renders staggered word spans and accent title class on /catalogo with exact text', () => {
    const html = renderToStaticMarkup(
      <CatalogShell
        route="catalogo"
        title="TODOS NUESTROS PRODUCTOS"
        centerTitle
        data={data}
        facets={facets}
        searchParamsString=""
      />,
    );

    expect(html).toContain('catalog-title');
    expect(html).toContain('catalog-title__word');
    expect(html).toContain('animation-delay:0ms');
    expect(html).toContain('animation-delay:80ms');
    expect(html).toContain('animation-delay:160ms');
    expect(h1Text(html)).toBe('TODOS NUESTROS PRODUCTOS');
  });

  it('keeps other routes (e.g. Piel) on the plain heading without the microinteraction', () => {
    const html = renderToStaticMarkup(
      <CatalogShell
        route="piel"
        title="Piel"
        description="Cuidado de la piel"
        data={data}
        facets={facets}
        searchParamsString=""
      />,
    );

    expect(html).not.toContain('catalog-title');
    expect(h1Text(html)).toBe('Piel');
  });
});
