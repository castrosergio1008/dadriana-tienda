import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { PlpFacets } from '../../lib/catalog-plp-shared';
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

describe('Catalog filters without Apply buttons (render)', () => {
  it('desktop rail renders no submit/Apply buttons and keeps filter controls', () => {
    const html = renderToStaticMarkup(
      <CatalogFilterRail route="catalogo" searchParamsString="usage=DAILY" facets={facets} />,
    );

    expect(html).not.toContain('Aplicar');
    expect(html).not.toContain('type="submit"');
    expect(html).toContain('name="usage"');
    expect(html).toContain('name="minPricePesos"');
    expect(html).toContain('name="maxPricePesos"');
    expect(html).toContain('name="available"');
    expect(html).toContain('checked=""');
  });

  it('mobile sheet renders no Apply bar/button and shows active filter count', () => {
    const html = renderToStaticMarkup(
      <CatalogFilterSheet route="catalogo" searchParamsString="usage=DAILY" facets={facets} />,
    );

    expect(html).not.toContain('Aplicar');
    expect(html).not.toContain('type="submit"');
    expect(html).toContain('Cerrar filtros');
    expect(html).toContain('Filtros (1)');
    expect(html).toContain('name="usage"');
    expect(html).toContain('name="minPricePesos"');
  });
});
