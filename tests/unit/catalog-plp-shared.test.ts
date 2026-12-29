import { describe, expect, it } from 'vitest';

import {
  buildBreadcrumbJsonLd,
  buildFilterHref,
  buildItemListJsonLd,
  buildPlpHref,
  filterParamsFromFormData,
  getPlpRoutePath,
  pesosFromCentsParam,
  resolveCanonicalAndRobots,
  shouldAutoApplyOnChange,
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

  it('pesosFromCentsParam converts numeric cents to integer pesos and ignores junk', () => {
    expect(pesosFromCentsParam(new URLSearchParams('minPriceCents=45000'), 'minPriceCents')).toBe('450');
    expect(pesosFromCentsParam(new URLSearchParams('minPriceCents=-100'), 'minPriceCents')).toBe('');
    expect(pesosFromCentsParam(new URLSearchParams(), 'minPriceCents')).toBe('');
  });

  it('filterParamsFromFormData builds clean params from checked filters and prices', () => {
    const data = new FormData();
    data.set('q', '  crema  ');
    data.set('sort', 'price_asc');
    data.append('usage', 'DAILY');
    data.append('usage', 'NIGHTLY');
    data.append('skin', 'DRY');
    data.set('line', 'cremas');
    data.set('minPricePesos', '20000');
    data.set('maxPricePesos', '90000');
    data.set('available', 'true');
    data.set('cursor', 'stale-cursor');

    const params = filterParamsFromFormData(data);
    expect(params.get('q')).toBe('crema');
    expect(params.get('sort')).toBe('price_asc');
    expect(params.getAll('usage')).toEqual(['DAILY', 'NIGHTLY']);
    expect(params.getAll('skin')).toEqual(['DRY']);
    expect(params.get('line')).toBe('cremas');
    expect(params.get('minPriceCents')).toBe('2000000');
    expect(params.get('maxPriceCents')).toBe('9000000');
    expect(params.get('available')).toBe('true');
    expect(params.has('cursor')).toBe(false);
    expect(params.has('minPricePesos')).toBe(false);
  });

  it('filterParamsFromFormData omits empty, zero or invalid optional values', () => {
    const data = new FormData();
    data.set('q', '   ');
    data.set('sort', 'newest');
    data.set('line', '');
    data.set('usage', '   ');
    data.set('minPricePesos', '0');
    data.set('maxPricePesos', 'abc');
    data.set('available', 'on');

    expect(filterParamsFromFormData(data).toString()).toBe('');

    const huge = new FormData();
    huge.set('minPricePesos', '99999999999999999999');
    expect(filterParamsFromFormData(huge).toString()).toBe('');

    const boundary = new FormData();
    boundary.set('maxPricePesos', '1000000000');
    expect(filterParamsFromFormData(boundary).get('maxPriceCents')).toBe('100000000000');
  });

  it('buildFilterHref resets pagination and preserves active checkboxes for the route', () => {
    const data = new FormData();
    data.append('usage', 'DAILY');
    data.append('usage', 'WEEKLY');
    expect(buildFilterHref('catalogo', data)).toBe('/catalogo?usage=DAILY&usage=WEEKLY');
    expect(buildFilterHref('piel', new FormData())).toBe('/piel');
  });

  it('shouldAutoApplyOnChange applies checkboxes/radios only (never per-keystroke price typing)', () => {
    expect(shouldAutoApplyOnChange({ type: 'checkbox' })).toBe(true);
    expect(shouldAutoApplyOnChange({ type: 'radio' })).toBe(true);
    expect(shouldAutoApplyOnChange({ type: 'number' })).toBe(false);
    expect(shouldAutoApplyOnChange({ type: 'text' })).toBe(false);
    expect(shouldAutoApplyOnChange(null)).toBe(false);
  });
});
