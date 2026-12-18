import { describe, expect, it } from 'vitest';

import {
  assertHeroPairs,
  assertMediaNotAssigned,
  buildMediaUrl,
  buildStorageKey,
  expandHeroAssignment,
  heroCounterpart,
  HIGHLIGHT_SLUGS,
  isMediaUuid,
  MediaContentError,
  MEDIA_RULES,
  HOME_SLOTS,
  PRODUCT_SLOTS,
  normalizeHost,
  parseAlt,
  parseAssignmentsPayload,
  parsePosition,
  parseRefKey,
  parseSlot,
  parseUploadAssignment,
  toAssignmentDto,
  toHomeAssignmentDto,
  toMediaDto,
  validateAltField,
  validateRefKeyField,
} from '../../lib/media-content';

describe('slot rules', () => {
  it('exposes the six Home slots and the product gallery slot separately', () => {
    expect(HOME_SLOTS).toEqual([
      'HERO_DESKTOP',
      'HERO_MOBILE',
      'LOGO',
      'OG_IMAGE',
      'EDITORIAL_BANNER',
      'HIGHLIGHT',
    ]);
    expect(PRODUCT_SLOTS).toEqual(['PRODUCT_GALLERY']);
  });

  it('parses allowlisted Home and product slots only', () => {
    expect(parseSlot('HERO_DESKTOP')).toBe('HERO_DESKTOP');
    expect(parseSlot('LOGO')).toBe('LOGO');
    expect(parseSlot('PRODUCT_GALLERY')).toBe('PRODUCT_GALLERY');
    expect(parseSlot('product_gallery')).toBeNull();
    expect(parseSlot('hero_desktop')).toBeNull();
    expect(parseSlot('__proto__')).toBeNull();
    expect(parseSlot(42)).toBeNull();
    expect(parseSlot(undefined)).toBeNull();
  });

  it('derives the six highlight slugs from the static manifest', () => {
    expect(HIGHLIGHT_SLUGS).toHaveLength(6);
    expect(HIGHLIGHT_SLUGS).toContain('shampoo-purificante');
    expect(HIGHLIGHT_SLUGS).toContain('crema-hidratante');
  });
});

describe('position rules', () => {
  it('defaults singletons to 0 and ordered slots to 1', () => {
    expect(parsePosition('LOGO', undefined)).toBe(0);
    expect(parsePosition('OG_IMAGE', null)).toBe(0);
    expect(parsePosition('HERO_DESKTOP', undefined)).toBe(1);
    expect(parsePosition('HIGHLIGHT', null)).toBe(1);
  });

  it('accepts valid positions per slot', () => {
    expect(parsePosition('LOGO', 0)).toBe(0);
    expect(parsePosition('HERO_DESKTOP', 4)).toBe(4);
    expect(parsePosition('HIGHLIGHT', 6)).toBe(6);
    expect(parsePosition('EDITORIAL_BANNER', 64)).toBe(64);
  });

  it('rejects invalid positions', () => {
    expect(parsePosition('LOGO', 1)).toBeNull();
    expect(parsePosition('HERO_DESKTOP', 0)).toBeNull();
    expect(parsePosition('HERO_DESKTOP', 65)).toBeNull();
    expect(parsePosition('HERO_DESKTOP', -1)).toBeNull();
    expect(parsePosition('HERO_DESKTOP', 1.5)).toBeNull();
    expect(parsePosition('HERO_DESKTOP', '1')).toBeNull();
  });
});

describe('alt and refKey rules', () => {
  it('normalizes alt text', () => {
    expect(parseAlt('  Hello  ')).toBe('Hello');
    expect(parseAlt('')).toBeNull();
    expect(parseAlt('   ')).toBeNull();
    expect(parseAlt('x'.repeat(MEDIA_RULES.maxAltLength))).toBe(
      'x'.repeat(MEDIA_RULES.maxAltLength),
    );
    expect(parseAlt('x'.repeat(MEDIA_RULES.maxAltLength + 1))).toBeNull();
    expect(parseAlt(42)).toBeNull();
  });

  it('validateAltField accepts absent/empty and rejects over-long/non-string', () => {
    expect(validateAltField(undefined)).toBeNull();
    expect(validateAltField(null)).toBeNull();
    expect(validateAltField('')).toBeNull();
    expect(validateAltField('Alt')).toBe('Alt');
    expect(() => validateAltField('x'.repeat(256))).toThrow(MediaContentError);
    expect(() => validateAltField(42)).toThrow(MediaContentError);
  });

  it('accepts only the six highlight slugs as HIGHLIGHT refKeys', () => {
    expect(parseRefKey('HIGHLIGHT', 'shampoo-morado')).toBe('shampoo-morado');
    expect(parseRefKey('HIGHLIGHT', 'unknown-product')).toBeNull();
    expect(parseRefKey('HIGHLIGHT', undefined)).toBeNull();
    expect(parseRefKey('EDITORIAL_BANNER', 'banner-2026')).toBe('banner-2026');
    expect(parseRefKey('EDITORIAL_BANNER', '../etc')).toBeNull();
  });

  it('validateRefKeyField requires a highlight refKey', () => {
    expect(validateRefKeyField('HIGHLIGHT', 'serum-vitamina-c')).toBe('serum-vitamina-c');
    expect(() => validateRefKeyField('HIGHLIGHT', undefined)).toThrow(MediaContentError);
    expect(() => validateRefKeyField('HIGHLIGHT', 'nope')).toThrow(MediaContentError);
    expect(validateRefKeyField('LOGO', undefined)).toBeNull();
    expect(validateRefKeyField('LOGO', 'brand')).toBe('brand');
  });

  it('requires a product slug as the PRODUCT_GALLERY refKey', () => {
    expect(parseRefKey('PRODUCT_GALLERY', 'crema-facial')).toBe('crema-facial');
    expect(parseRefKey('PRODUCT_GALLERY', 'slug con espacios')).toBeNull();
    expect(validateRefKeyField('PRODUCT_GALLERY', 'crema-facial')).toBe('crema-facial');
    try {
      validateRefKeyField('PRODUCT_GALLERY', undefined);
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(MediaContentError);
      expect((error as MediaContentError).code).toBe('INVALID_REF_KEY');
      expect((error as MediaContentError).status).toBe(422);
    }
  });
});

describe('storage keys and URLs', () => {
  it('builds a server-controlled storage key', () => {
    expect(buildStorageKey('123e4567-e89b-12d3-a456-426614174000', 'jpg')).toBe(
      'media/123e4567-e89b-12d3-a456-426614174000/original.jpg',
    );
  });

  it('normalizes the host and builds an HTTPS origin URL', () => {
    expect(normalizeHost('pub-example.r2.dev')).toBe('https://pub-example.r2.dev');
    expect(normalizeHost('https://assets.example.com/')).toBe('https://assets.example.com');
    expect(() => normalizeHost('http://insecure.example.com')).toThrow(MediaContentError);
    expect(() => normalizeHost('   ')).toThrow(MediaContentError);
  });

  it('builds a media URL only for a valid key', () => {
    const key = buildStorageKey('123e4567-e89b-12d3-a456-426614174000', 'png');
    expect(buildMediaUrl('pub-example.r2.dev', key)).toBe(
      `https://pub-example.r2.dev/${key}`,
    );
    expect(() => buildMediaUrl('pub-example.r2.dev', '../../etc/passwd')).toThrow(
      MediaContentError,
    );
  });
});

describe('DTO mapping', () => {
  const row = {
    id: '123e4567-e89b-12d3-a456-426614174000',
    storageKey: 'media/123e4567-e89b-12d3-a456-426614174000/original.jpg',
    url: 'https://pub-example.r2.dev/media/123e4567-e89b-12d3-a456-426614174000/original.jpg',
    mimeType: 'image/jpeg',
    width: 1920,
    height: 1080,
    bytes: 123456,
    checksum: 'a'.repeat(64),
    alt: 'Hero',
  };

  it('never exposes storageKey', () => {
    const dto = toMediaDto({ ...row, assignments: [] });
    expect(dto).not.toHaveProperty('storageKey');
    expect(dto.id).toBe(row.id);
    expect(dto.assignment).toBeNull();
  });

  it('maps the first assignment', () => {
    const dto = toMediaDto({
      ...row,
      assignments: [
        { slot: 'HERO_DESKTOP', position: 1, refKey: null, alt: 'Slide' },
      ],
    });
    expect(dto.assignment).toEqual({
      slot: 'HERO_DESKTOP',
      position: 1,
      refKey: null,
      alt: 'Slide',
      productId: null,
    });
  });

  it('maps assignments deterministically (sorted by position then slot)', () => {
    const dto = toMediaDto({
      ...row,
      assignments: [
        { slot: 'HERO_MOBILE', position: 2, refKey: null, alt: 'Later' },
        { slot: 'HERO_DESKTOP', position: 1, refKey: null, alt: 'First' },
      ],
    });
    expect(dto.assignment).toMatchObject({ slot: 'HERO_DESKTOP', position: 1, alt: 'First' });
  });

  it('exposes every assignment and honours the preferred slot', () => {
    const dto = toMediaDto(
      {
        ...row,
        assignments: [
          { slot: 'HERO_DESKTOP', position: 1, refKey: null, alt: 'Desktop' },
          { slot: 'HERO_MOBILE', position: 1, refKey: null, alt: 'Mobile' },
        ],
      },
      { preferredSlot: 'HERO_MOBILE' },
    );

    expect(dto.assignment).toMatchObject({ slot: 'HERO_MOBILE', alt: 'Mobile' });
    expect(dto.assignments.map((item) => item.slot)).toEqual([
      'HERO_DESKTOP',
      'HERO_MOBILE',
    ]);
  });

  it('falls back to the first deterministic assignment for an unknown preferred slot', () => {
    const dto = toMediaDto(
      {
        ...row,
        assignments: [
          { slot: 'HERO_MOBILE', position: 1, refKey: null, alt: 'Mobile' },
          { slot: 'HERO_DESKTOP', position: 1, refKey: null, alt: 'Desktop' },
        ],
      },
      { preferredSlot: 'LOGO' },
    );

    expect(dto.assignment).toMatchObject({ slot: 'HERO_DESKTOP' });
  });

  it('maps a standalone assignment', () => {
    expect(
      toAssignmentDto({ slot: 'HIGHLIGHT', position: 2, refKey: 'serum-vitamina-c', alt: null }),
    ).toEqual({
      slot: 'HIGHLIGHT',
      position: 2,
      refKey: 'serum-vitamina-c',
      alt: null,
      productId: null,
    });
  });
});

describe('upload assignment parsing', () => {
  it('returns no assignment when no slot is provided', () => {
    expect(parseUploadAssignment({})).toEqual({ slot: null, assignment: null });
    expect(parseUploadAssignment({ alt: 'Logo' })).toEqual({
      slot: null,
      assignment: null,
    });
    // Without a slot the alt is not validated: the client may send anything.
    expect(parseUploadAssignment({ alt: 'x'.repeat(256) })).toEqual({
      slot: null,
      assignment: null,
    });
    expect(parseUploadAssignment({ alt: 42 })).toEqual({ slot: null, assignment: null });
  });

  it('normalizes a hero assignment', () => {
    expect(
      parseUploadAssignment({ slot: 'HERO_DESKTOP', position: 2, alt: 'Slide 2' }),
    ).toEqual({
      slot: 'HERO_DESKTOP',
      assignment: {
        mediaId: '',
        slot: 'HERO_DESKTOP',
        position: 2,
        refKey: null,
        alt: 'Slide 2',
      },
    });
  });

  it('requires a valid highlight refKey', () => {
    expect(
      parseUploadAssignment({ slot: 'HIGHLIGHT', refKey: 'serum-vitamina-c' }),
    ).toEqual({
      slot: 'HIGHLIGHT',
      assignment: {
        mediaId: '',
        slot: 'HIGHLIGHT',
        position: 1,
        refKey: 'serum-vitamina-c',
        alt: null,
      },
    });
    expect(() => parseUploadAssignment({ slot: 'HIGHLIGHT' })).toThrow(MediaContentError);
  });

  it('rejects invalid slots, positions and alt values', () => {
    expect(() => parseUploadAssignment({ slot: 'NOPE' })).toThrow(MediaContentError);
    expect(() => parseUploadAssignment({ slot: 'HERO_DESKTOP', position: 0 })).toThrow(
      MediaContentError,
    );
    expect(() => parseUploadAssignment({ slot: 'LOGO', alt: 'x'.repeat(256) })).toThrow(
      MediaContentError,
    );
  });

  it('refuses product slots on the Home surfaces', () => {
    expect(() =>
      parseUploadAssignment({ slot: 'PRODUCT_GALLERY', refKey: 'crema-facial' }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_SLOT' }));
    expect(() =>
      parseAssignmentsPayload({
        assignments: [
          {
            mediaId: '123e4567-e89b-12d3-a456-426614174000',
            slot: 'PRODUCT_GALLERY',
            refKey: 'crema-facial',
          },
        ],
      }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_SLOT' }));
  });
});

describe('PUT /home/assignments payload', () => {
  const mediaId = '123e4567-e89b-12d3-a456-426614174000';
  const otherMediaId = '223e4567-e89b-12d3-a456-426614174000';

  it('accepts an empty list', () => {
    expect(parseAssignmentsPayload({ assignments: [] })).toEqual([]);
  });

  it('accepts a valid ordered list', () => {
    const thirdMediaId = '323e4567-e89b-12d3-a456-426614174000';
    const fourthMediaId = '423e4567-e89b-12d3-a456-426614174000';
    const result = parseAssignmentsPayload({
      assignments: [
        { mediaId, slot: 'HERO_DESKTOP', position: 1, alt: 'Uno' },
        { mediaId: thirdMediaId, slot: 'HERO_MOBILE', position: 1 },
        { mediaId: otherMediaId, slot: 'HERO_DESKTOP', position: 2 },
        { mediaId: fourthMediaId, slot: 'HERO_MOBILE', position: 2 },
        { mediaId, slot: 'LOGO', position: 0 },
        { mediaId: otherMediaId, slot: 'HIGHLIGHT', position: 1, refKey: 'serum-vitamina-c' },
      ],
    });
    expect(result).toHaveLength(6);
    expect(result[4]).toMatchObject({ slot: 'LOGO', position: 0 });
  });

  it('rejects non-object payloads and non-array assignments', () => {
    for (const payload of [null, [], 'x', 1, {}]) {
      expect(() => parseAssignmentsPayload(payload)).toThrow(MediaContentError);
    }
  });

  it('rejects an invalid mediaId and slot', () => {
    expect(() =>
      parseAssignmentsPayload({ assignments: [{ mediaId: 'nope', slot: 'LOGO' }] }),
    ).toThrow(MediaContentError);
    expect(() =>
      parseAssignmentsPayload({ assignments: [{ mediaId, slot: 'NOPE' }] }),
    ).toThrow(MediaContentError);
  });

  it('rejects duplicate positions and duplicate media per slot', () => {
    expect(() =>
      parseAssignmentsPayload({
        assignments: [
          { mediaId, slot: 'HERO_DESKTOP', position: 1 },
          { mediaId: otherMediaId, slot: 'HERO_DESKTOP', position: 1 },
        ],
      }),
    ).toThrow(MediaContentError);
    expect(() =>
      parseAssignmentsPayload({
        assignments: [
          { mediaId, slot: 'HERO_DESKTOP', position: 1 },
          { mediaId, slot: 'HERO_DESKTOP', position: 2 },
        ],
      }),
    ).toThrow(MediaContentError);
  });

  it('rejects more assignments than the cap', () => {
    const assignments = Array.from({ length: MEDIA_RULES.maxAssignmentsPerSave + 1 }, () => ({
      mediaId,
      slot: 'HERO_DESKTOP',
      position: 1,
    }));
    expect(() => parseAssignmentsPayload({ assignments })).toThrow(MediaContentError);
  });

  it('rejects an invalid highlight refKey', () => {
    expect(() =>
      parseAssignmentsPayload({
        assignments: [{ mediaId, slot: 'HIGHLIGHT', position: 1, refKey: 'unknown' }],
      }),
    ).toThrow(MediaContentError);
  });

  it('requires hero positions to be paired (B1)', () => {
    expect(() =>
      parseAssignmentsPayload({
        assignments: [
          { mediaId, slot: 'HERO_DESKTOP', position: 1 },
          { mediaId: otherMediaId, slot: 'HERO_DESKTOP', position: 2 },
          { mediaId, slot: 'HERO_MOBILE', position: 1 },
        ],
      }),
    ).toThrow(MediaContentError);

    expect(() =>
      parseAssignmentsPayload({
        assignments: [
          { mediaId, slot: 'HERO_DESKTOP', position: 1 },
          { mediaId: otherMediaId, slot: 'HERO_MOBILE', position: 2 },
        ],
      }),
    ).toThrow(MediaContentError);

    expect(() =>
      parseAssignmentsPayload({
        assignments: [
          { mediaId, slot: 'HERO_DESKTOP', position: 1 },
          { mediaId: otherMediaId, slot: 'HERO_MOBILE', position: 1 },
        ],
      }),
    ).not.toThrow();
  });
});

describe('hero pairing helpers', () => {
  const base = {
    mediaId: '123e4567-e89b-12d3-a456-426614174000',
    position: 1,
    refKey: null,
    alt: null,
  };

  it('maps each hero slot to its counterpart', () => {
    expect(heroCounterpart('HERO_DESKTOP')).toBe('HERO_MOBILE');
    expect(heroCounterpart('HERO_MOBILE')).toBe('HERO_DESKTOP');
    expect(heroCounterpart('LOGO')).toBeNull();
  });

  it('expands a hero upload into both slots and keeps other slots single', () => {
    expect(expandHeroAssignment({ ...base, slot: 'HERO_DESKTOP' })).toEqual([
      { ...base, slot: 'HERO_DESKTOP' },
      { ...base, slot: 'HERO_MOBILE' },
    ]);
    expect(expandHeroAssignment({ ...base, slot: 'LOGO' })).toEqual([
      { ...base, slot: 'LOGO' },
    ]);
  });

  it('asserts pairs on an arbitrary list', () => {
    expect(() => assertHeroPairs([{ ...base, slot: 'HERO_DESKTOP' }])).toThrow(MediaContentError);
    expect(() => assertHeroPairs([{ ...base, slot: 'LOGO' }])).not.toThrow();
    expect(() =>
      assertHeroPairs([
        { ...base, slot: 'HERO_DESKTOP' },
        { ...base, slot: 'HERO_MOBILE' },
      ]),
    ).not.toThrow();
  });
});

describe('deletion guard', () => {
  it('allows deleting an unassigned medium only', () => {
    expect(() => assertMediaNotAssigned(0)).not.toThrow();
    try {
      assertMediaNotAssigned(1);
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(MediaContentError);
      expect((error as MediaContentError).code).toBe('MEDIA_ASSIGNED');
      expect((error as MediaContentError).status).toBe(409);
    }
  });
});

describe('uuid guard', () => {
  it('validates media ids', () => {
    expect(isMediaUuid('123e4567-e89b-12d3-a456-426614174000')).toBe(true);
    expect(isMediaUuid('123E4567-E89B-12D3-A456-426614174000')).toBe(true);
    expect(isMediaUuid('not-a-uuid')).toBe(false);
    expect(isMediaUuid(1)).toBe(false);
  });
});

describe('Home assignment DTO', () => {
  const media = {
    url: 'https://pub-example.r2.dev/media/id/original.jpg',
    mimeType: 'image/jpeg',
    width: 1920,
    height: 1080,
    bytes: 1000,
    alt: 'Media alt',
  };

  it('uses the assignment alt over the media alt', () => {
    const dto = toHomeAssignmentDto({
      mediaId: '123e4567-e89b-12d3-a456-426614174000',
      slot: 'HERO_DESKTOP',
      position: 1,
      refKey: null,
      alt: 'Slot alt',
      media,
    });
    expect(dto.alt).toBe('Slot alt');
    expect(dto.effectiveAlt).toBe('Slot alt');
    expect(dto).not.toHaveProperty('storageKey');
  });

  it('falls back to the media alt when the slot has none', () => {
    const dto = toHomeAssignmentDto({
      mediaId: '123e4567-e89b-12d3-a456-426614174000',
      slot: 'LOGO',
      position: 0,
      refKey: null,
      alt: null,
      media,
    });
    expect(dto.alt).toBeNull();
    expect(dto.effectiveAlt).toBe('Media alt');
  });
});
