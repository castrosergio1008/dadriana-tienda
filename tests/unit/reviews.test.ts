import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  buildReviewKey,
  buildReviewSummary,
  buildReviewSummaryFromCounts,
  decodeReviewCursor,
  encodeReviewCursor,
  isHoneypot,
  isTooFast,
  parseReviewListQuery,
  parseReviewPayload,
  parseReviewStatus,
  recalculateProductRating,
  REVIEW_RULES,
  ReviewContentError,
  reviewApiError,
  toAdminReviewDto,
  toPublicReviewDto,
  type AdminReviewRow,
  type PublicReviewRow,
  type ReviewRatingRepository,
} from '../../lib/reviews';

function validPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    rating: 5,
    title: 'Excelente producto',
    body: 'Me encantó, deja la piel suave y hidratada.',
    authorName: 'Ana',
    authorEmail: 'ana@example.com',
    consent: true,
    website: '',
    elapsedMs: 5000,
    ...overrides,
  };
}

function publicRow(overrides: Partial<PublicReviewRow> = {}): PublicReviewRow {
  return {
    id: '123e4567-e89b-12d3-a456-426614174000',
    productId: '223e4567-e89b-12d3-a456-426614174000',
    rating: 5,
    title: 'Excelente',
    body: 'Me encantó el producto.',
    authorName: 'Ana',
    verifiedPurchase: true,
    createdAt: new Date('2026-12-15T10:30:00.000Z'),
    ...overrides,
  };
}

function adminRow(overrides: Partial<AdminReviewRow> = {}): AdminReviewRow {
  return {
    ...publicRow(),
    authorEmail: 'ana@example.com',
    status: 'PENDING',
    consentVersion: '2026-12',
    consentAt: new Date('2026-12-15T10:30:00.000Z'),
    moderatedAt: null,
    product: {
      id: '223e4567-e89b-12d3-a456-426614174000',
      slug: 'crema-facial',
      name: 'Crema facial',
      deletedAt: null,
    },
    ...overrides,
  };
}

describe('parseReviewPayload', () => {
  it('accepts a valid payload and trims text', () => {
    const result = parseReviewPayload(
      validPayload({ title: '  Excelente  ', authorName: ' Ana ', website: '   ' }),
    );
    expect(result).toEqual({
      rating: 5,
      title: 'Excelente',
      body: 'Me encantó, deja la piel suave y hidratada.',
      authorName: 'Ana',
      authorEmail: 'ana@example.com',
      consent: true,
      website: null,
      elapsedMs: 5000,
    });
  });

  it('makes the email optional', () => {
    for (const authorEmail of [undefined, null, '   ']) {
      const result = parseReviewPayload(validPayload({ authorEmail }));
      expect(result).toMatchObject({ authorEmail: null });
    }
  });

  it('rejects ratings outside 1..5 and non-integers', () => {
    for (const rating of [0, 6, 4.5, '5', null]) {
      const result = parseReviewPayload(validPayload({ rating }));
      expect(result).toBeInstanceOf(ReviewContentError);
      expect((result as ReviewContentError).code).toBe('INVALID_REVIEW');
      expect((result as ReviewContentError).status).toBe(422);
    }
  });

  it('enforces title, body and name lengths', () => {
    expect(parseReviewPayload(validPayload({ title: 'ab' }))).toBeInstanceOf(
      ReviewContentError,
    );
    expect(
      parseReviewPayload(validPayload({ title: 'x'.repeat(REVIEW_RULES.maxTitle + 1) })),
    ).toBeInstanceOf(ReviewContentError);
    expect(parseReviewPayload(validPayload({ body: 'x'.repeat(9) }))).toBeInstanceOf(
      ReviewContentError,
    );
    expect(
      parseReviewPayload(validPayload({ body: 'x'.repeat(REVIEW_RULES.maxBody + 1) })),
    ).toBeInstanceOf(ReviewContentError);
    expect(parseReviewPayload(validPayload({ authorName: 'A' }))).toBeInstanceOf(
      ReviewContentError,
    );
    expect(
      parseReviewPayload(validPayload({ authorName: 'x'.repeat(REVIEW_RULES.maxName + 1) })),
    ).toBeInstanceOf(ReviewContentError);
  });

  it('validates the optional email', () => {
    for (const authorEmail of ['nope', 'a@b', 'a b@example.com', 'x'.repeat(201)]) {
      expect(parseReviewPayload(validPayload({ authorEmail }))).toBeInstanceOf(
        ReviewContentError,
      );
    }
  });

  it('requires consent', () => {
    for (const consent of [false, undefined, 'true', 1]) {
      expect(parseReviewPayload(validPayload({ consent }))).toBeInstanceOf(
        ReviewContentError,
      );
    }
  });

  it('rejects links and control characters in every free-text field', () => {
    for (const field of ['title', 'body', 'authorName']) {
      expect(
        parseReviewPayload(validPayload({ [field]: 'visita https://spam.example' })),
      ).toBeInstanceOf(ReviewContentError);
      expect(
        parseReviewPayload(validPayload({ [field]: 'visita www.spam.example' })),
      ).toBeInstanceOf(ReviewContentError);
      expect(
        parseReviewPayload(validPayload({ [field]: 'texto\u0000con control' })),
      ).toBeInstanceOf(ReviewContentError);
    }
  });

  it('rejects a non-string honeypot and a missing elapsed time', () => {
    expect(parseReviewPayload(validPayload({ website: 42 }))).toBeInstanceOf(
      ReviewContentError,
    );
    expect(parseReviewPayload(validPayload({ elapsedMs: undefined }))).toBeInstanceOf(
      ReviewContentError,
    );
    expect(parseReviewPayload(validPayload({ elapsedMs: -1 }))).toBeInstanceOf(
      ReviewContentError,
    );
  });

  it('rejects a non-object payload', () => {
    for (const input of [null, [], 'x', 1]) {
      expect(parseReviewPayload(input)).toBeInstanceOf(ReviewContentError);
    }
  });
});

describe('anti-spam signals', () => {
  it('detects a filled honeypot', () => {
    expect(isHoneypot({ website: '' })).toBe(false);
    expect(isHoneypot({ website: '   ' })).toBe(false);
    expect(isHoneypot({ website: null })).toBe(false);
    expect(isHoneypot({})).toBe(false);
    expect(isHoneypot({ website: 'bot' })).toBe(true);
    expect(isHoneypot({ website: 42 })).toBe(true);
    expect(isHoneypot(null)).toBe(false);
  });

  it('detects a too-fast submission', () => {
    expect(isTooFast({ elapsedMs: 2999 })).toBe(true);
    expect(isTooFast({ elapsedMs: 3000 })).toBe(false);
    expect(isTooFast({ elapsedMs: 21_600_000 })).toBe(false);
    expect(isTooFast({ elapsedMs: 21_600_001 })).toBe(true);
    expect(isTooFast({})).toBe(true);
    expect(isTooFast({ elapsedMs: '5000' })).toBe(true);
    expect(isTooFast(null)).toBe(true);
  });
});

describe('buildReviewSummary', () => {
  it('returns an empty summary when there are no rows', () => {
    expect(buildReviewSummary([])).toEqual({
      average: null,
      count: 0,
      distribution: [
        { stars: 5, count: 0 },
        { stars: 4, count: 0 },
        { stars: 3, count: 0 },
        { stars: 2, count: 0 },
        { stars: 1, count: 0 },
      ],
    });
  });

  it('rounds the average to one decimal and builds the distribution', () => {
    const summary = buildReviewSummary([
      { rating: 5 },
      { rating: 4 },
      { rating: 4 },
      { rating: 4 },
    ]);
    expect(summary.average).toBe(4.3);
    expect(summary.count).toBe(4);
    expect(summary.distribution).toEqual([
      { stars: 5, count: 1 },
      { stars: 4, count: 3 },
      { stars: 3, count: 0 },
      { stars: 2, count: 0 },
      { stars: 1, count: 0 },
    ]);
  });
});

describe('buildReviewSummaryFromCounts', () => {
  it('aggregates the groupBy counts and ignores invalid entries', () => {
    const summary = buildReviewSummaryFromCounts([
      { rating: 5, count: 2 },
      { rating: 4, count: 1 },
      { rating: 6, count: 5 },
      { rating: 3, count: -1 },
      { rating: 2, count: 0 },
    ]);
    expect(summary).toEqual({
      average: 4.7,
      count: 3,
      distribution: [
        { stars: 5, count: 2 },
        { stars: 4, count: 1 },
        { stars: 3, count: 0 },
        { stars: 2, count: 0 },
        { stars: 1, count: 0 },
      ],
    });
  });

  it('returns the empty summary for no counts', () => {
    expect(buildReviewSummaryFromCounts([])).toEqual(buildReviewSummary([]));
  });
});

describe('DTO mapping', () => {
  it('never publishes the author email or moderation fields', () => {
    const dto = toPublicReviewDto(publicRow());
    expect(dto).toEqual({
      id: '123e4567-e89b-12d3-a456-426614174000',
      productId: '223e4567-e89b-12d3-a456-426614174000',
      rating: 5,
      title: 'Excelente',
      body: 'Me encantó el producto.',
      authorName: 'Ana',
      verifiedPurchase: true,
      createdAt: '2026-12-15',
    });
    expect(JSON.stringify(dto)).not.toContain('ana@example.com');
    expect(JSON.stringify(dto)).not.toContain('moderatedBy');
  });

  it('exposes the email only in the admin DTO', () => {
    const dto = toAdminReviewDto(adminRow());
    expect(dto.authorEmail).toBe('ana@example.com');
    expect(dto.product).toEqual({
      id: '223e4567-e89b-12d3-a456-426614174000',
      slug: 'crema-facial',
      name: 'Crema facial',
      deletedAt: null,
    });
    expect(dto.consentAt).toBe('2026-12-15T10:30:00.000Z');
    expect(dto.moderatedAt).toBeNull();
  });

  it('serializes a deleted product timestamp', () => {
    const dto = toAdminReviewDto(
      adminRow({ product: { id: 'p', slug: 's', name: 'N', deletedAt: new Date('2026-12-01T00:00:00.000Z') } }),
    );
    expect(dto.product.deletedAt).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('parseReviewStatus and buildReviewKey', () => {
  it('accepts only the three documented statuses', () => {
    expect(parseReviewStatus('PENDING')).toBe('PENDING');
    expect(parseReviewStatus('APPROVED')).toBe('APPROVED');
    expect(parseReviewStatus('REJECTED')).toBe('REJECTED');
    expect(parseReviewStatus('pending')).toBeNull();
    expect(parseReviewStatus('OTHER')).toBeNull();
    expect(parseReviewStatus(null)).toBeNull();
  });

  it('builds the review rate-limit key', () => {
    expect(buildReviewKey('abc')).toBe('review:abc');
  });
});

describe('review list query', () => {
  it('defaults to the first pending page', () => {
    const query = parseReviewListQuery(new URLSearchParams());
    expect(query).toEqual({
      limit: 20,
      cursor: null,
      status: 'PENDING',
      productId: null,
    });
  });

  it('parses status, productId, limit and an opaque cursor', () => {
    const cursor = encodeReviewCursor({
      createdAt: new Date('2026-12-15T10:00:00.000Z'),
      id: '123e4567-e89b-12d3-a456-426614174000',
    });
    const query = parseReviewListQuery(
      new URLSearchParams({
        status: 'approved',
        productId: '223e4567-e89b-12d3-a456-426614174000',
        limit: '5',
        cursor,
      }),
    );
    expect(query.status).toBe('APPROVED');
    expect(query.productId).toBe('223e4567-e89b-12d3-a456-426614174000');
    expect(query.limit).toBe(5);
    expect(query.cursor?.id).toBe('123e4567-e89b-12d3-a456-426614174000');
    expect(decodeReviewCursor(cursor)?.createdAt.toISOString()).toBe(
      '2026-12-15T10:00:00.000Z',
    );
  });

  it('accepts `all` and rejects invalid values', () => {
    expect(parseReviewListQuery(new URLSearchParams({ status: 'all' })).status).toBe('all');
    expect(() => parseReviewListQuery(new URLSearchParams({ status: 'nope' }))).toThrow();
    expect(() => parseReviewListQuery(new URLSearchParams({ limit: '0' }))).toThrow();
    expect(() => parseReviewListQuery(new URLSearchParams({ limit: '51' }))).toThrow();
    expect(() =>
      parseReviewListQuery(new URLSearchParams({ productId: 'nope' })),
    ).toThrow();
    expect(() => parseReviewListQuery(new URLSearchParams({ cursor: 'nope' }))).toThrow();
  });
});

describe('reviewApiError', () => {
  it('maps a domain error to the API envelope', () => {
    const error = new ReviewContentError(413, 'REVIEW_TOO_LARGE', 'Too large', {
      maxBytes: 8192,
    });
    expect(reviewApiError(error)).toMatchObject({
      status: 413,
      code: 'REVIEW_TOO_LARGE',
      message: 'Too large',
      details: { maxBytes: 8192 },
    });
  });
});

describe('recalculateProductRating', () => {
  it('recomputes the aggregate from APPROVED reviews and persists it', async () => {
    const groupBy = vi.fn().mockResolvedValue([
      { rating: 5, _count: { _all: 2 } },
      { rating: 4, _count: { _all: 1 } },
    ]);
    const update = vi.fn().mockResolvedValue({});
    const repo = {
      review: { groupBy },
      product: { update },
    } as unknown as ReviewRatingRepository;

    const result = await recalculateProductRating(repo, '223e4567-e89b-12d3-a456-426614174000');

    expect(result).toEqual({ ratingAverage: 4.7, ratingCount: 3 });
    expect(groupBy).toHaveBeenCalledWith({
      by: ['rating'],
      where: {
        productId: '223e4567-e89b-12d3-a456-426614174000',
        status: 'APPROVED',
      },
      _count: { _all: true },
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: '223e4567-e89b-12d3-a456-426614174000' },
      data: { ratingAverage: 4.7, ratingCount: 3 },
    });
  });

  it('clears the aggregate when there are no approved reviews', async () => {
    const groupBy = vi.fn().mockResolvedValue([]);
    const update = vi.fn().mockResolvedValue({});
    const repo = {
      review: { groupBy },
      product: { update },
    } as unknown as ReviewRatingRepository;

    const result = await recalculateProductRating(repo, '223e4567-e89b-12d3-a456-426614174000');

    expect(result).toEqual({ ratingAverage: null, ratingCount: 0 });
    expect(update).toHaveBeenCalledWith({
      where: { id: '223e4567-e89b-12d3-a456-426614174000' },
      data: { ratingAverage: null, ratingCount: 0 },
    });
  });
});