import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { PlpFacets, PlpRouteKey } from '../../lib/catalog-plp-shared';
import { CatalogFilterRail } from '../../components/catalog/CatalogFilterRail';
import { CatalogFilterSheet } from '../../components/catalog/CatalogFilterSheet';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const facets: PlpFacets = {
  lines: [{ value: 'cremas', label: 'Cremas', count: 4, selected: false }],
  usage: [
    { value: 'DAILY', label: 'Día', count: 10, selected: true },
    { value: 'NIGHTLY', label: 'Noche', count: 6, selected: false },
  ],
  skin: [{ value: 'DRY', label: 'Seca', count: 5, selected: false }],
  availableCount: 18,
  selectedAvailable: false,
  priceBounds: { minCents: 100000, maxCents: 20000000 },
  countsAvailable: true,
  activeChips: [{ key: 'usage:DAILY', label: 'Uso: Día', href: '/catalogo' }],
};

function hiddenInputTag(html: string, name: string): string {
  return html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0] ?? '';
}

function expectPriceSliderMarkup(html: string) {
  expect(html).not.toContain('Aplicar');
  expect(html).not.toContain('type="submit"');
  expect(html).not.toContain('type="number"');
  expect(html.match(/type="range"/g)).toHaveLength(2);
  expect(html).toContain('aria-label="Precio mínimo"');
  expect(html).toContain('aria-label="Precio máximo"');
  expect(hiddenInputTag(html, 'minPricePesos')).toContain('type="hidden"');
  expect(hiddenInputTag(html, 'maxPricePesos')).toContain('type="hidden"');
  expect(html).toContain('name="available"');
  expect(html).toContain('checked=""');
}

describe('Catalog filters without Apply buttons (render)', () => {
  it('desktop rail renders no submit/Apply buttons and keeps filter controls', () => {
    const html = renderToStaticMarkup(
      <CatalogFilterRail route="catalogo" searchParamsString="usage=DAILY" facets={facets} />,
    );

    expect(html).toContain('name="usage"');
    expectPriceSliderMarkup(html);
  });

  it('mobile sheet renders no Apply bar/button and shows active filter count', () => {
    const html = renderToStaticMarkup(
      <CatalogFilterSheet route="catalogo" searchParamsString="usage=DAILY" facets={facets} />,
    );

    expect(html).toContain('Cerrar filtros');
    expect(html).toContain('Filtros (1)');
    expect(html).toContain('name="usage"');
    expectPriceSliderMarkup(html);
  });

  it('hidden price inputs reflect active URL price params in both rail and sheet', () => {
    const searchParamsString = 'minPriceCents=2000000&maxPriceCents=8000000';
    const railHtml = renderToStaticMarkup(
      <CatalogFilterRail route="catalogo" searchParamsString={searchParamsString} facets={facets} />,
    );
    const sheetHtml = renderToStaticMarkup(
      <CatalogFilterSheet route="catalogo" searchParamsString={searchParamsString} facets={facets} />,
    );

    for (const html of [railHtml, sheetHtml]) {
      expect(hiddenInputTag(html, 'minPricePesos')).toContain('value="20000"');
      expect(hiddenInputTag(html, 'maxPricePesos')).toContain('value="80000"');
    }
  });

  it('keeps active price hidden values across all PLP routes and narrow/null bounds', () => {
    const routes: PlpRouteKey[] = ['catalogo', 'buscar', 'piel', 'cabello', 'marcas'];
    const variants: PlpFacets[] = [
      facets,
      { ...facets, priceBounds: { minCents: 5_800_000, maxCents: 5_900_000 } },
      { ...facets, priceBounds: { minCents: null, maxCents: null } },
    ];

    for (const route of routes) {
      for (const variant of variants) {
        const html = renderToStaticMarkup(
          <CatalogFilterRail
            route={route}
            searchParamsString="usage=DAILY&minPriceCents=4000000&maxPriceCents=5800000"
            facets={variant}
          />,
        );
        expect(html).toContain(`action="/${route === 'catalogo' ? 'catalogo' : route}"`);
        expect(hiddenInputTag(html, 'minPricePesos')).toContain('value="40000"');
        expect(hiddenInputTag(html, 'maxPricePesos')).toContain('value="58000"');
      }
    }
  });

  it('keeps q and non-default sort hidden inputs alongside slider values on /buscar', () => {
    const html = renderToStaticMarkup(
      <CatalogFilterRail
        route="buscar"
        searchParamsString="q=crema&sort=price_asc&minPriceCents=4000000"
        facets={facets}
      />,
    );
    expect(html).toContain('action="/buscar"');
    expect(hiddenInputTag(html, 'q')).toContain('value="crema"');
    expect(hiddenInputTag(html, 'sort')).toContain('value="price_asc"');
    expect(hiddenInputTag(html, 'minPricePesos')).toContain('value="40000"');
  });
});
