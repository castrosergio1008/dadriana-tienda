// DD-CAT-02 section 4.3.2: client-safe review contract.
//
// This module is imported by the browser (review form, moderation screen) and
// by server modules. It must stay free of `server-only`, Prisma and Node APIs:
// only wire types and the Spanish user-facing messages live here.

export type ReviewStatusValue = 'PENDING' | 'APPROVED' | 'REJECTED';

/**
 * Public submission payload. `consent` is narrowed to `true` because a false
 * value is rejected during validation and never reaches the handler.
 */
export type ReviewPayload = {
  rating: number;
  title: string;
  body: string;
  authorName: string;
  authorEmail: string | null;
  consent: true;
  /** Honeypot field; a non-empty value discards the submission silently. */
  website: string | null;
  /** Milliseconds between form mount and submit; anti-spam signal. */
  elapsedMs: number;
};

export type ReviewSummary = {
  /** One decimal, `null` when there are no approved reviews. */
  average: number | null;
  count: number;
  /** Always five entries, ordered 5 stars down to 1 star. */
  distribution: ReadonlyArray<{ stars: 5 | 4 | 3 | 2 | 1; count: number }>;
};

/** Public review DTO: never contains `authorEmail`, `moderatedBy` or `ipHash`. */
export type PublicReviewDto = {
  id: string;
  productId: string;
  rating: number;
  title: string;
  body: string;
  authorName: string;
  verifiedPurchase: boolean;
  /** Publication date only (`YYYY-MM-DD`); the exact timestamp is not public. */
  createdAt: string;
};

/** Admin-only DTO: the email is visible only to an authenticated moderator. */
export type AdminReviewDto = {
  id: string;
  product: {
    id: string;
    slug: string;
    name: string;
    deletedAt: string | null;
  };
  rating: number;
  title: string;
  body: string;
  authorName: string;
  authorEmail: string | null;
  verifiedPurchase: boolean;
  status: ReviewStatusValue;
  consentVersion: string;
  consentAt: string;
  moderatedAt: string | null;
  createdAt: string;
};

export type AdminReviewListResponse = {
  items: AdminReviewDto[];
  nextCursor: string | null;
};

/**
 * Spanish copy keyed by the stable API error code. The admin dictionary
 * (`ADMIN_ERROR_MESSAGES`) is not used by the storefront.
 */
export const PUBLIC_REVIEW_MESSAGES: Readonly<Record<string, string>> = {
  INVALID_REVIEW: 'Revisa los datos de tu opinión e inténtalo de nuevo.',
  REVIEW_TOO_LARGE: 'La opinión es demasiado larga.',
  UNSUPPORTED_MEDIA_TYPE: 'El formato de la solicitud no es válido.',
  RATE_LIMITED: 'Has enviado demasiadas opiniones. Inténtalo de nuevo más tarde.',
  REVIEWS_DISABLED: 'Las opiniones no están disponibles por el momento.',
  REVIEWS_UNAVAILABLE: 'No se pudo enviar la opinión. Inténtalo de nuevo.',
  PRODUCT_NOT_FOUND: 'El producto no existe o ya no está disponible.',
  INTERNAL: 'Ocurrió un error inesperado. Inténtalo de nuevo.',
};

/** Resolves the Spanish copy for an error code, with a safe fallback. */
export function publicReviewMessage(
  code: string,
  fallback = 'No se pudo enviar la opinión. Inténtalo de nuevo.',
): string {
  return PUBLIC_REVIEW_MESSAGES[code] ?? fallback;
}