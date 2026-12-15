import { describe, expect, it } from 'vitest';

import {
  PUBLIC_REVIEW_MESSAGES,
  publicReviewMessage,
  type AdminReviewDto,
  type PublicReviewDto,
  type ReviewPayload,
  type ReviewSummary,
  type ReviewStatusValue,
} from '../../lib/review-contract';

describe('review contract', () => {
  it('exposes Spanish copy for every public error code', () => {
    for (const code of [
      'INVALID_REVIEW',
      'REVIEW_TOO_LARGE',
      'UNSUPPORTED_MEDIA_TYPE',
      'RATE_LIMITED',
      'REVIEWS_DISABLED',
      'REVIEWS_UNAVAILABLE',
      'PRODUCT_NOT_FOUND',
      'INTERNAL',
    ]) {
      expect(PUBLIC_REVIEW_MESSAGES[code]).toBeTruthy();
    }
  });

  it('resolves a known code and falls back for an unknown one', () => {
    expect(publicReviewMessage('RATE_LIMITED')).toBe(PUBLIC_REVIEW_MESSAGES.RATE_LIMITED);
    expect(publicReviewMessage('UNKNOWN_CODE')).toBe(
      'No se pudo enviar la opinión. Inténtalo de nuevo.',
    );
    expect(publicReviewMessage('UNKNOWN_CODE', 'Fallback')).toBe('Fallback');
  });

  it('keeps the wire types usable without a server runtime', () => {
    const payload: ReviewPayload = {
      rating: 5,
      title: 'Título',
      body: 'Cuerpo suficientemente largo',
      authorName: 'Ana',
      authorEmail: null,
      consent: true,
      website: null,
      elapsedMs: 5000,
    };
    const status: ReviewStatusValue = 'PENDING';
    const summary: ReviewSummary = {
      average: null,
      count: 0,
      distribution: [
        { stars: 5, count: 0 },
        { stars: 4, count: 0 },
        { stars: 3, count: 0 },
        { stars: 2, count: 0 },
        { stars: 1, count: 0 },
      ],
    };
    const publicReview: PublicReviewDto = {
      id: 'r1',
      productId: 'p1',
      rating: 5,
      title: 'Título',
      body: 'Cuerpo',
      authorName: 'Ana',
      verifiedPurchase: false,
      createdAt: '2026-12-15',
    };
    const adminReview: AdminReviewDto = {
      id: 'r1',
      product: { id: 'p1', slug: 'crema', name: 'Crema', deletedAt: null },
      rating: 5,
      title: 'Título',
      body: 'Cuerpo',
      authorName: 'Ana',
      authorEmail: 'ana@example.com',
      verifiedPurchase: false,
      status,
      consentVersion: '2026-12',
      consentAt: '2026-12-15T10:00:00.000Z',
      moderatedAt: null,
      createdAt: '2026-12-15T10:00:00.000Z',
    };

    expect(payload.consent).toBe(true);
    expect(summary.distribution).toHaveLength(5);
    expect(publicReview.authorName).toBe('Ana');
    expect(adminReview.authorEmail).toBe('ana@example.com');
  });
});