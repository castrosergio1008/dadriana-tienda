import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  encodeCatalogCursor,
  parseCatalogFilters,
} from '../../lib/catalog-filters';

const LINE_UUID = '11111111-1111-4111-8111-111111111111';

describe('parseCatalogFilters (DD-PROD-LINE-01 §4.5)', () => {
  it('returns the documented defaults for an empty query', () => {
    expect(parseCatalogFilters(new URLSearchParams())).toEqual({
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
    });
  });

  it('parses every filter combined with AND (prices in cents, IVA included)', () => {
    const query = parseCatalogFilters(
      new URLSearchParams(
        'line=cremas&usage=DAILY&usage=NIGHTLY&skin=DRY&skin=OILY' +
          '&minPriceCents=10000&maxPriceCents=250000&available=true' +
          '&q=crema&sort=price_asc&limit=25',
      ),
    );
    expect(query).toEqual({
      line: 'cremas',
      usage: ['DAILY', 'NIGHTLY'],
      skin: ['DRY', 'OILY'],
      minPriceCents: 10000n,
      maxPriceCents: 250000n,
      available: true,
      q: 'crema',
      sort: 'price_asc',
      limit: 25,
      cursor: null,
    });
  });

  it('ORs repeated usage/skin parameters and deduplicates values', () => {
    const query = parseCatalogFilters(
      new URLSearchParams('usage=DAILY&usage=WEEKLY&usage=DAILY&skin=MATURE&skin=MATURE'),
    );
    expect(query.usage).toEqual(['DAILY', 'WEEKLY']);
    expect(query.skin).toEqual(['MATURE']);
  });

  it('treats any available value other than true as no restriction', () => {
    for (const value of ['false', '1', 'TRUE', 'yes']) {
      expect(parseCatalogFilters(new URLSearchParams(`available=${value}`)).available).toBe(
        false,
      );
    }
  });

  it('rejects illegal line slugs', () => {
    for (const slug of ['Cremas', 'cremas_naturales', 'cremas inline', 'a'.repeat(141), 'cremas/1']) {
      expect(() => parseCatalogFilters(new URLSearchParams(`line=${slug}`))).toThrowError(
        expect.objectContaining({ code: 'INVALID_REQUEST', status: 400 }),
      );
    }
  });

  it('rejects invalid usage and skin values', () => {
    expect(() => parseCatalogFilters(new URLSearchParams('usage=HOURLY'))).toThrowError(
      expect.objectContaining({ code: 'INVALID_REQUEST' }),
    );
    expect(() => parseCatalogFilters(new URLSearchParams('skin=COMBINED'))).toThrowError(
      expect.objectContaining({ code: 'INVALID_REQUEST' }),
    );
  });

  it('rejects inverted price ranges and out-of-range or non-digit prices', () => {
    expect(() =>
      parseCatalogFilters(new URLSearchParams('minPriceCents=500&maxPriceCents=100')),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST' }));

    for (const pair of [
      'minPriceCents=-1',
      'maxPriceCents=100000000001',
      'minPriceCents=12.50',
      'minPriceCents=abc',
    ]) {
      expect(() => parseCatalogFilters(new URLSearchParams(pair))).toThrowError(
        expect.objectContaining({ code: 'INVALID_REQUEST' }),
      );
    }
    expect(
      parseCatalogFilters(new URLSearchParams('minPriceCents=0&maxPriceCents=100000000000'))
        .maxPriceCents,
    ).toBe(100_000_000_000n);
  });

  it('rejects repeated single-valued parameters and invalid sort/limit', () => {
    for (const query of [
      'line=cremas&line=mascarillas',
      'minPriceCents=1&minPriceCents=2',
      'q=uno&q=dos',
      'sort=random',
      'limit=0',
      'limit=101',
      'limit=abc',
    ]) {
      expect(() => parseCatalogFilters(new URLSearchParams(query))).toThrowError(
        expect.objectContaining({ code: 'INVALID_REQUEST' }),
      );
    }
  });

  it('decodes newest and price-sorted opaque cursors', () => {
    const createdAt = new Date('2026-12-23T10:00:00.000Z');
    const newest = encodeCatalogCursor(
      { createdAt, id: LINE_UUID, priceCents: null },
      'newest',
    );
    expect(parseCatalogFilters(new URLSearchParams(`cursor=${newest}`)).cursor).toEqual({
      createdAt,
      id: LINE_UUID,
      priceCents: null,
    });

    const priced = encodeCatalogCursor(
      { createdAt, id: LINE_UUID, priceCents: 45900n },
      'price_desc',
    );
    const parsed = parseCatalogFilters(
      new URLSearchParams(`sort=price_desc&cursor=${priced}`),
    );
    expect(parsed.cursor).toEqual({
      createdAt,
      id: LINE_UUID,
      priceCents: 45900n,
    });

    expect(() =>
      parseCatalogFilters(new URLSearchParams(`sort=price_desc&cursor=${newest}`)),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST' }));
    expect(() =>
      parseCatalogFilters(new URLSearchParams('cursor=not-a-cursor')),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_REQUEST' }));
  });

  it('caps q at 200 characters', () => {
    const long = 'a'.repeat(300);
    expect(parseCatalogFilters(new URLSearchParams(`q=${long}`)).q).toBe('a'.repeat(200));
  });
});
