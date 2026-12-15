import { describe, expect, it } from 'vitest';

import {
  decodeProductCursor,
  encodeProductCursor,
  parseProductListQuery,
  PRODUCT_LIST_STATUSES,
  PRODUCT_LIST_MAX_LIMIT,
} from '../../lib/product-pagination';
import { ApiError } from '../../lib/admin-errors';

function params(record: Record<string, string>): URLSearchParams {
  return new URLSearchParams(record);
}

describe('product cursor pagination', () => {
  it('round-trips a cursor', () => {
    const cursor = { createdAt: new Date('2026-12-15T12:00:00.000Z'), id: '123e4567-e89b-12d3-a456-426614174000' };
    const decoded = decodeProductCursor(encodeProductCursor(cursor));
    expect(decoded).toEqual(cursor);
  });

  it('treats an absent cursor as the first page', () => {
    expect(decodeProductCursor(null)).toBeNull();
    expect(decodeProductCursor('')).toBeNull();
    expect(decodeProductCursor('   ')).toBeNull();
  });

  it('rejects malformed cursors instead of restarting the walk', () => {
    for (const value of ['nope', '!!', '123', `${btoa('abc.def')}`]) {
      expect(() => decodeProductCursor(value)).toThrow(ApiError);
    }
  });
});

describe('parseProductListQuery', () => {
  it('applies defaults and parses filters', () => {
    expect(parseProductListQuery(params({}))).toEqual({
      limit: 50,
      cursor: null,
      status: 'all',
      q: null,
    });
    expect(
      parseProductListQuery(params({ limit: '10', status: 'published', q: '  crema  ' })),
    ).toMatchObject({ limit: 10, status: 'published', q: 'crema' });
  });

  it('accepts every documented status', () => {
    for (const status of PRODUCT_LIST_STATUSES) {
      expect(parseProductListQuery(params({ status })).status).toBe(status);
    }
  });

  it('bounds the limit and rejects invalid input', () => {
    expect(parseProductListQuery(params({ limit: String(PRODUCT_LIST_MAX_LIMIT) })).limit).toBe(
      PRODUCT_LIST_MAX_LIMIT,
    );
    for (const limit of ['0', '-1', '101', 'abc', '1.5']) {
      expect(() => parseProductListQuery(params({ limit }))).toThrow(ApiError);
    }
    expect(() => parseProductListQuery(params({ status: 'nope' }))).toThrow(ApiError);
  });

  it('caps an over-long search term', () => {
    expect(parseProductListQuery(params({ q: 'x'.repeat(500) })).q).toHaveLength(200);
  });
});
