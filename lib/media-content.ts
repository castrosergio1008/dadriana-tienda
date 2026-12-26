// DD-MEDIA-01 sections 4.2.2 and 4.4.1/4.6.2: pure media domain rules.
//
// Everything here is free of I/O so the contracts (slot rules, refKey
// allowlist, DTO shape, URL building) can be unit-tested exhaustively. Route
// handlers add validation, persistence and compensation on top.

import { PROTOTYPE_HIGHLIGHTS } from './prototype-highlights';

/** The six Home slots exposed by the media admin UI. */
export const HOME_SLOTS = [
  'HERO_DESKTOP',
  'HERO_MOBILE',
  'LOGO',
  'OG_IMAGE',
  'EDITORIAL_BANNER',
  'HIGHLIGHT',
] as const;

/** Slots owned by the product catalog (DD-CAT-01 section 4.2.2). */
export const PRODUCT_SLOTS = ['PRODUCT_GALLERY'] as const;

export type HomeSlotValue = (typeof HOME_SLOTS)[number];
export type ProductSlotValue = (typeof PRODUCT_SLOTS)[number];
export type MediaSlotValue = HomeSlotValue | ProductSlotValue;

const PRODUCT_SLOT_SET: ReadonlySet<string> = new Set(PRODUCT_SLOTS);
const MEDIA_SLOT_SET: ReadonlySet<string> = new Set([...HOME_SLOTS, ...PRODUCT_SLOTS]);

export function isProductSlot(slot: MediaSlotValue): boolean {
  return PRODUCT_SLOT_SET.has(slot);
}

/** The six static highlight slugs are the only valid HIGHLIGHT refKeys (C3). */
export const HIGHLIGHT_SLUGS: readonly string[] = PROTOTYPE_HIGHLIGHTS.map(
  (highlight) => highlight.slug,
);

const HIGHLIGHT_SLUG_SET: ReadonlySet<string> = new Set(HIGHLIGHT_SLUGS);

export const MEDIA_RULES = {
  maxAltLength: 255,
  maxRefKeyLength: 200,
  maxPosition: 64,
  maxAssignmentsPerSave: 256,
  storageKeyPattern: /^media\/[0-9a-f-]{36}\/original\.(?:jpg|png|webp|avif)$/i,
  refKeyPattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/,
  // Product gallery keys are product slugs (DD-CAT-01 section 4.2.2).
  productSlugPattern: /^[A-Za-z0-9_-]{1,180}$/,
} as const;

const SINGLETON_SLOTS: ReadonlySet<MediaSlotValue> = new Set<MediaSlotValue>([
  'LOGO',
  'OG_IMAGE',
]);

export type MediaContentErrorCode =
  | 'INVALID_SLOT'
  | 'INVALID_REF_KEY'
  | 'INVALID_POSITION'
  | 'INVALID_ALT'
  | 'INVALID_MEDIA_ID'
  | 'INVALID_ASSIGNMENTS'
  | 'MEDIA_HOST_INVALID'
  | 'SLOT_CONFLICT'
  | 'MEDIA_ASSIGNED'
  | 'MEDIA_NOT_FOUND';

export class MediaContentError extends Error {
  readonly status: number;

  readonly code: MediaContentErrorCode;

  readonly details?: unknown;

  constructor(
    status: number,
    code: MediaContentErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = 'MediaContentError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type MediaAssignmentInput = {
  mediaId: string;
  slot: MediaSlotValue;
  position: number;
  refKey: string | null;
  alt: string | null;
  /** DD-CAT-V2 M6: product gallery anchor (absent for Home). */
  productId?: string | null;
};

export type MediaAssignmentDto = {
  slot: MediaSlotValue;
  position: number;
  refKey: string | null;
  alt: string | null;
  productId: string | null;
};

export type MediaAssignmentRowLike = {
  slot: string;
  position: number;
  refKey: string | null;
  alt: string | null;
  productId?: string | null;
};

/** DD-MEDIA-02: compact folder reference embedded in MediaDto. */
export type MediaFolderRef = { id: string; name: string; slug: string };

export type MediaRow = {
  id: string;
  url: string;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
  checksum: string;
  alt: string | null;
  /** DD-MEDIA-02: present when the row was loaded with the folder relation. */
  folder?: MediaFolderRef | null;
  assignments?: readonly MediaAssignmentRowLike[] | null;
};

export type MediaDto = {
  id: string;
  url: string;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
  checksum: string;
  alt: string | null;
  /** DD-MEDIA-02: organizational folder; null = "Sin carpeta". Omitted by legacy mappers. */
  folder?: MediaFolderRef | null;
  /**
   * The assignment relevant to the request: when the list is filtered by a
   * slot this is that slot's assignment, otherwise the first deterministic one.
   * A hero has two (desktop + mobile), so `assignment` alone is ambiguous.
   */
  assignment: MediaAssignmentDto | null;
  /** Every assignment, sorted deterministically by position then slot. */
  assignments: MediaAssignmentDto[];
};

export type MediaDtoOptions = {
  preferredSlot?: MediaSlotValue | null;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isMediaUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function parseSlot(value: unknown): MediaSlotValue | null {
  return typeof value === 'string' && MEDIA_SLOT_SET.has(value)
    ? (value as MediaSlotValue)
    : null;
}

export function isSingletonSlot(slot: MediaSlotValue): boolean {
  return SINGLETON_SLOTS.has(slot);
}

/**
 * Normalizes a position. LOGO and OG_IMAGE are singletons (position 0); every
 * other slot is ordered from 1. Absent values use the slot default.
 */
export function parsePosition(slot: MediaSlotValue, value: unknown): number | null {
  if (value === undefined || value === null) {
    return isSingletonSlot(slot) ? 0 : 1;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    return null;
  }
  if (isSingletonSlot(slot)) return value === 0 ? 0 : null;
  if (value < 1 || value > MEDIA_RULES.maxPosition) return null;
  return value;
}

/**
 * Normalizes alt text. An absent, empty or over-long value yields `null`; the
 * callers decide whether a non-string or over-long value is an error.
 */
export function parseAlt(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MEDIA_RULES.maxAltLength) return null;
  return trimmed;
}

function isOverlongAlt(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > MEDIA_RULES.maxAltLength;
}

/**
 * Validates an alt field, accepting absent/empty (normalized to `null`) and
 * rejecting non-string or over-long values.
 */
export function validateAltField(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (isOverlongAlt(value)) {
    throw new MediaContentError(422, 'INVALID_ALT', 'The alt text is too long.');
  }
  if (typeof value !== 'string') {
    throw new MediaContentError(422, 'INVALID_ALT', 'The alt text is not valid.');
  }
  return parseAlt(value);
}

/**
 * Validates a refKey per slot. HIGHLIGHT must match one of the six static
 * slugs, PRODUCT_GALLERY must be a product slug (validated by the catalog when
 * the gallery is saved) and other slots accept an optional safe banner key.
 */
export function parseRefKey(slot: MediaSlotValue, value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (slot === 'HIGHLIGHT') {
    return HIGHLIGHT_SLUG_SET.has(trimmed) ? trimmed : null;
  }
  if (slot === 'PRODUCT_GALLERY') {
    // DD-CAT-V2 M6: a gallery key can be the product slug or its UUID.
    if (isMediaUuid(trimmed)) return trimmed;
    return MEDIA_RULES.productSlugPattern.test(trimmed) ? trimmed : null;
  }
  if (trimmed.length > MEDIA_RULES.maxRefKeyLength) return null;
  return MEDIA_RULES.refKeyPattern.test(trimmed) ? trimmed : null;
}

/**
 * Validates the refKey field. `required` is true for HIGHLIGHT (one of the six
 * static product facts) and for PRODUCT_GALLERY (the product slug).
 */
export function validateRefKeyField(
  slot: MediaSlotValue,
  value: unknown,
): string | null {
  const refKey = parseRefKey(slot, value);
  if (refKey === null) {
    if (value !== undefined && value !== null && typeof value !== 'string') {
      throw new MediaContentError(422, 'INVALID_REF_KEY', 'The refKey is not valid.');
    }
    if (typeof value === 'string' && value.trim().length > 0) {
      throw new MediaContentError(
        422,
        'INVALID_REF_KEY',
        'The refKey is not valid for this slot.',
      );
    }
    if (slot === 'HIGHLIGHT') {
      throw new MediaContentError(
        422,
        'INVALID_REF_KEY',
        'A highlight assignment requires a valid refKey.',
      );
    }
    if (slot === 'PRODUCT_GALLERY') {
      throw new MediaContentError(
        422,
        'INVALID_REF_KEY',
        'A product gallery assignment requires the product slug.',
      );
    }
  }
  return refKey;
}

export function buildStorageKey(mediaId: string, extension: string): string {
  return `media/${mediaId}/original.${extension}`;
}

/**
 * Normalizes the configured host. `NEXT_PUBLIC_MEDIA_CDN_HOST` is documented
 * without a scheme; a scheme is accepted only when it is HTTPS.
 */
export function normalizeHost(host: string): string {
  const trimmed = host.trim().replace(/\/+$/, '');
  if (trimmed.length === 0) {
    throw new MediaContentError(
      500,
      'MEDIA_HOST_INVALID',
      'The media host is not configured.',
    );
  }
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  if (/^http:\/\//i.test(trimmed)) {
    throw new MediaContentError(500, 'MEDIA_HOST_INVALID', 'The media host must use HTTPS.');
  }
  return `https://${trimmed}`;
}

export function buildMediaUrl(host: string, storageKey: string): string {
  if (!MEDIA_RULES.storageKeyPattern.test(storageKey)) {
    throw new MediaContentError(500, 'MEDIA_HOST_INVALID', 'Invalid storage key.');
  }
  return `${normalizeHost(host)}/${storageKey}`;
}

/** Maps a persistence row to the public DTO. `storageKey` never leaves here. */
export function toMediaDto(row: MediaRow, options: MediaDtoOptions = {}): MediaDto {
  // Deterministic: order assignments by position then slot before exposing them.
  const sortedAssignments = [...(row.assignments ?? [])].sort(
    (left, right) => left.position - right.position || left.slot.localeCompare(right.slot),
  );
  const preferredSlot = options.preferredSlot ?? null;
  // A filtered list only returns media with an assignment in that slot; the
  // fallback keeps the DTO well-defined if that invariant is ever violated.
  const assignmentRow =
    preferredSlot === null
      ? sortedAssignments[0]
      : (sortedAssignments.find((item) => item.slot === preferredSlot) ?? sortedAssignments[0]);
  return {
    id: row.id,
    url: row.url,
    mimeType: row.mimeType,
    width: row.width,
    height: row.height,
    bytes: row.bytes,
    checksum: row.checksum,
    alt: row.alt,
    // DD-MEDIA-02: emit `folder` only when the row carried the relation, so
    // legacy unit tests that don't select it keep the original key set.
    ...('folder' in row
      ? {
          folder:
            row.folder === null || row.folder === undefined
              ? null
              : { id: row.folder.id, name: row.folder.name, slug: row.folder.slug },
        }
      : {}),
    assignment: assignmentRow ? toAssignmentDto(assignmentRow) : null,
    assignments: sortedAssignments.map((item) => toAssignmentDto(item)),
  };
}

export function toAssignmentDto(row: MediaAssignmentRowLike): MediaAssignmentDto {
  return {
    slot: parseSlot(row.slot) ?? ('HERO_DESKTOP' as MediaSlotValue),
    position: row.position,
    refKey: row.refKey,
    alt: row.alt,
    productId: row.productId ?? null,
  };
}

/**
 * The Home upload and Home assignment surfaces always persist `scope=HOME`;
 * a PRODUCT_GALLERY slot there would create a cross-scope row, so it is
 * rejected at the boundary. Product galleries are saved through the product
 * gallery API instead.
 */
function assertHomeSlotForSave(slot: MediaSlotValue): void {
  if (isProductSlot(slot)) {
    throw new MediaContentError(
      422,
      'INVALID_SLOT',
      'The slot is not valid for this surface.',
    );
  }
}

/**
 * Validates one upload's optional assignment fields. Returns normalized values
 * or throws a 422 `MediaContentError`.
 */
export function parseUploadAssignment(fields: {
  slot?: unknown;
  refKey?: unknown;
  position?: unknown;
  alt?: unknown;
}): { slot: MediaSlotValue | null; assignment: MediaAssignmentInput | null } {
  if (fields.slot !== undefined && fields.slot !== null && parseSlot(fields.slot) === null) {
    throw new MediaContentError(422, 'INVALID_SLOT', 'The slot is not valid.');
  }
  const slot = parseSlot(fields.slot);
  // Without a slot the upload only populates the library; no slot field is
  // validated (the client may send an unrelated alt).
  if (slot === null) {
    return { slot: null, assignment: null };
  }
  assertHomeSlotForSave(slot);
  const alt = validateAltField(fields.alt);

  const position = parsePosition(slot, fields.position);
  if (position === null) {
    throw new MediaContentError(
      422,
      'INVALID_POSITION',
      'The position is not valid for this slot.',
    );
  }
  const refKey = validateRefKeyField(slot, fields.refKey);
  return {
    slot,
    assignment: { mediaId: '', slot, position, refKey, alt },
  };
}

/**
 * Validates the PUT /api/v1/home/assignments body. Enforces the two uniqueness
 * rules backed by the database: one image per (slot, position) and one
 * occurrence of a media item per slot.
 */
export function parseAssignmentsPayload(payload: unknown): MediaAssignmentInput[] {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new MediaContentError(
      422,
      'INVALID_ASSIGNMENTS',
      'The assignments payload must be an object.',
    );
  }
  const record = payload as { assignments?: unknown };
  if (!Array.isArray(record.assignments)) {
    throw new MediaContentError(
      422,
      'INVALID_ASSIGNMENTS',
      'The assignments field must be an array.',
    );
  }
  const items = record.assignments;
  if (items.length > MEDIA_RULES.maxAssignmentsPerSave) {
    throw new MediaContentError(
      422,
      'INVALID_ASSIGNMENTS',
      'Too many assignments in one request.',
    );
  }

  const seenPositions = new Set<string>();
  const seenMediaPerSlot = new Set<string>();
  const result: MediaAssignmentInput[] = [];

  for (const item of items) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new MediaContentError(
        422,
        'INVALID_ASSIGNMENTS',
        'Each assignment must be an object.',
      );
    }
    const entry = item as Record<string, unknown>;
    if (!isMediaUuid(entry.mediaId)) {
      throw new MediaContentError(422, 'INVALID_MEDIA_ID', 'mediaId must be a UUID.');
    }
    const slot = parseSlot(entry.slot);
    if (slot === null) {
      throw new MediaContentError(422, 'INVALID_SLOT', 'The slot is not valid.');
    }
    assertHomeSlotForSave(slot);
    const position = parsePosition(slot, entry.position);
    if (position === null) {
      throw new MediaContentError(
        422,
        'INVALID_POSITION',
        'The position is not valid for this slot.',
      );
    }
    const refKey = validateRefKeyField(slot, entry.refKey);
    const alt = validateAltField(entry.alt);

    const positionKey = `${slot}:${position}`;
    if (seenPositions.has(positionKey)) {
      throw new MediaContentError(
        409,
        'SLOT_CONFLICT',
        'The position is already used in this slot.',
        { slot, position },
      );
    }
    const mediaSlotKey = `${entry.mediaId}:${slot}`;
    if (seenMediaPerSlot.has(mediaSlotKey)) {
      throw new MediaContentError(
        409,
        'SLOT_CONFLICT',
        'The media item is already assigned to this slot.',
        { slot, mediaId: entry.mediaId },
      );
    }
    seenPositions.add(positionKey);
    seenMediaPerSlot.add(mediaSlotKey);

    result.push({
      mediaId: entry.mediaId,
      slot,
      position,
      refKey,
      alt,
    });
  }

  assertHeroPairs(result);
  return result;
}

/**
 * DD-MEDIA-01 section 4.2.2: desktop and mobile heroes are edited as one unit.
 * Because PUT replaces the whole Home, the complete set must be paired: every
 * HERO_DESKTOP position needs its HERO_MOBILE counterpart and vice versa.
 */
export function assertHeroPairs(assignments: readonly MediaAssignmentInput[]): void {
  const pairs = new Map<number, { desktop: boolean; mobile: boolean }>();
  for (const item of assignments) {
    if (item.slot !== 'HERO_DESKTOP' && item.slot !== 'HERO_MOBILE') continue;
    const pair = pairs.get(item.position) ?? { desktop: false, mobile: false };
    if (item.slot === 'HERO_DESKTOP') pair.desktop = true;
    if (item.slot === 'HERO_MOBILE') pair.mobile = true;
    pairs.set(item.position, pair);
  }
  for (const [position, pair] of pairs) {
    if (!pair.desktop || !pair.mobile) {
      throw new MediaContentError(
        422,
        'INVALID_ASSIGNMENTS',
        'Each hero position needs both HERO_DESKTOP and HERO_MOBILE.',
        { position },
      );
    }
  }
}

/** The paired hero slot, or null when the slot is not an ordered hero. */
export function heroCounterpart(slot: MediaSlotValue): MediaSlotValue | null {
  if (slot === 'HERO_DESKTOP') return 'HERO_MOBILE';
  if (slot === 'HERO_MOBILE') return 'HERO_DESKTOP';
  return null;
}

/**
 * A hero upload creates both sides of the slide so a position is never left
 * half-paired. Non-hero slots return the single assignment unchanged.
 */
export function expandHeroAssignment(
  assignment: MediaAssignmentInput,
): MediaAssignmentInput[] {
  const counterpart = heroCounterpart(assignment.slot);
  if (counterpart === null) return [assignment];
  return [
    { ...assignment, slot: assignment.slot },
    { ...assignment, slot: counterpart },
  ];
}

export type HomeAssignmentDto = {
  mediaId: string;
  slot: MediaSlotValue;
  position: number;
  refKey: string | null;
  alt: string | null;
  effectiveAlt: string | null;
  url: string;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
};

export type HomeAssignmentMediaRow = {
  url: string;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
  alt: string | null;
};

export type HomeAssignmentRow = MediaAssignmentRowLike & {
  mediaId: string;
  media: HomeAssignmentMediaRow;
};

/** Public shape of one Home assignment. Never exposes `storageKey`. */
export function toHomeAssignmentDto(row: HomeAssignmentRow): HomeAssignmentDto {
  return {
    mediaId: row.mediaId,
    slot: parseSlot(row.slot) ?? ('HERO_DESKTOP' as MediaSlotValue),
    position: row.position,
    refKey: row.refKey,
    alt: row.alt,
    effectiveAlt: row.alt ?? row.media.alt,
    url: row.media.url,
    mimeType: row.media.mimeType,
    width: row.media.width,
    height: row.media.height,
    bytes: row.media.bytes,
  };
}

export function assertMediaNotAssigned(assignmentCount: number): void {
  if (assignmentCount > 0) {
    // OB-8: an assigned medium must be detached before it can be deleted.
    throw new MediaContentError(
      409,
      'MEDIA_ASSIGNED',
      'The media item is assigned and must be detached first.',
    );
  }
}
