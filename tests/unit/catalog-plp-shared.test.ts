import { describe, expect, it } from 'vitest';

import {
  buildBreadcrumbJsonLd,
  buildItemListJsonLd,
  buildPlpHref,
  getPlpRoutePath,
  resolveCanonicalAndRobots,
} from '../../lib/catalog-plp-shared';

describe('catalog-plp-shared', () => {
  it('maps route keys to canonical paths', () => {
    expect(getPlpRoutePath('catalogo')).toBe('/catalogo');
    expect(getPlpRoutePath('buscar')).toBe('/buscar');
    expect(getPlpRoutePath('piel')).toBe('/piel');
    expect(getPlpRoutePath('cabello')).toBe('/cabello');
    expect(getPlpRoutePath('marcas')).toBe('/marcas');
  });

  it('buildPlpHref preserves existing params and resets cursor on filter changes', () => {
    const current = new URLSearchParams('q=crema&sort=price_asc&cursor=abc&limit=24');
    const href = buildPlpHref('catalogo', current, { sort: 'newest' });
    const url = new URL(href, 'https://example.test');
    expect(url.pathname).toBe('/catalogo');
    expect(url.searchParams.get('q')).toBe('crema');
    expect(url.searchParams.get('sort')).toBe('newest');
    expect(url.searchParams.get('limit')).toBe('24');
    expect(url.searchParams.has('cursor')).toBe(false);
  });

  it('buildPlpHref keeps cursor only when patching cursor explicitly', () => {
    const current = new URLSearchParams('q=crema&sort=newest');
    expect(buildPlpHref('buscar', current, { cursor: 'next123' })).toBe(
      '/buscar?q=crema&sort=newest&cursor=next123',
    );
  });

  it('buildPlpHref removes params when value is null/empty and supports arrays', () => {
    const current = new URLSearchParams('usage=DAILY&usage=NIGHTLY&q=crema');
    expect(buildPlpHref('piel', current, { usage: ['DRY'], q: null })).toBe(
      '/piel?usage=DRY',
    );
    expect(buildPlpHref('piel', current, { usage: [] })).toBe('/piel?q=crema');
  });

  it('treats empty known params as no filter state and strips them from hrefs', () => {
    const dirty = new URLSearchParams('line=&minPricePesos=&maxPricePesos=&q=');
    expect(resolveCanonicalAndRobots('catalogo', dirty)).toEqual({
      canonicalPath: '/catalogo',
      robots: { index: true, follow: true },
      hasFilterState: false,
    });
    expect(buildPlpHref('catalogo', dirty, { sort: 'newest' })).toBe('/catalogo?sort=newest');
  });

  it('resolveCanonicalAndRobots marks base catalog routes indexable and faceted/search states noindex', () => {
    expect(resolveCanonicalAndRobots('catalogo', new URLSearchParams())).toEqual({
      canonicalPath: '/catalogo',
      robots: { index: true, follow: true },
      hasFilterState: false,
    });

    expect(resolveCanonicalAndRobots('catalogo', new URLSearchParams('usage=DAILY'))).toEqual({
      canonicalPath: '/catalogo',
      robots: { index: false, follow: true },
      hasFilterState: true,
    });

    expect(resolveCanonicalAndRobots('catalogo', new URLSearchParams('cursor=abc'))).toEqual({
      canonicalPath: '/catalogo',
      robots: { index: false, follow: true },
      hasFilterState: true,
    });

    expect(resolveCanonicalAndRobots('buscar', new URLSearchParams('q=crema'))).toEqual({
      canonicalPath: '/buscar',
      robots: { index: false, follow: true },
      hasFilterState: true,
    });
  });

  it('builds breadcrumb and itemlist JSON-LD', () => {
    expect(buildBreadcrumbJsonLd('marcas', 'Marcas')).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Inicio', item: '/' },
        { '@type': 'ListItem', position: 2, name: 'Marcas', item: '/marcas' },
      ],
    });

    expect(
      buildItemListJsonLd(
        [
          { slug: 'crema-facial', name: 'Crema facial' },
          { slug: 'serum', name: 'Serum' },
        ],
        'catalogo',
      ),
    ).toEqual({
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, url: '/productos/crema-facial', name: 'Crema facial' },
        { '@type': 'ListItem', position: 2, url: '/productos/serum', name: 'Serum' },
      ],
      url: '/catalogo',
    });
  });
});
