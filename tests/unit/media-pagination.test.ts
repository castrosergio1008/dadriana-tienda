import { describe, expect, it } from 'vitest';

import { ApiError } from '../../lib/admin-errors';
import {
  decodeMediaCursor,
  encodeMediaCursor,
  MEDIA_LIST_DEFAULT_LIMIT,
  MEDIA_LIST_MAX_LIMIT,
  parseMediaListQuery,
} from '../../lib/media-pagination';

function queryFrom(record: Record<string, string>): URLSearchParams {
  return new URLSearchParams(record);
}

describe('parseMediaListQuery', () => {
  it('applies the documented defaults', () => {
    const query = parseMediaListQuery(new URLSearchParams());

    expect(query.limit).toBe(MEDIA_LIST_DEFAULT_LIMIT);
    expect(query.cursor).toBeNull();
    expect(query.slot).toBeNull();
  });

  it('accepts a limit inside the inclusive bounds', () => {
    expect(parseMediaListQuery(queryFrom({ limit: '1' })).limit).toBe(1);
    expect(
      parseMediaListQuery(queryFrom({ limit: String(MEDIA_LIST_MAX_LIMIT) })).limit,
    ).toBe(MEDIA_LIST_MAX_LIMIT);
  });

  it.each(['0', '-1', '101', 'abc', '1.5'])(
    'rejects an out-of-range or malformed limit (%p)',
    (value) => {
      expect(() => parseMediaListQuery(queryFrom({ limit: value }))).toThrow(ApiError);
    },
  );

  it('ignores an empty limit but rejects an over-large one', () => {
    expect(parseMediaListQuery(queryFrom({ limit: '' })).limit).toBe(
      MEDIA_LIST_DEFAULT_LIMIT,
    );
    expect(() => parseMediaListQuery(queryFrom({ limit: '101' }))).toThrow(
      /limit must be between 1 and/,
    );
  });

  it('parses a valid slot filter', () => {
    expect(parseMediaListQuery(queryFrom({ slot: 'HERO_DESKTOP' })).slot).toBe(
      'HERO_DESKTOP',
    );
    expect(parseMediaListQuery(queryFrom({ slot: '' })).slot).toBeNull();
  });

  it('rejects an unknown slot with INVALID_SLOT', () => {
    try {
      parseMediaListQuery(queryFrom({ slot: 'NOT_A_SLOT' }));
      expect.unreachable('expected the invalid slot to be rejected');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(422);
      expect((error as ApiError).code).toBe('INVALID_SLOT');
    }
  });

  it('round-trips an opaque cursor', () => {
    const cursor = {
      createdAt: new Date('2026-12-11T10:20:30.400Z'),
      id: '123e4567-e89b-12d3-a456-426614174000',
    };
    const encoded = encodeMediaCursor(cursor);

    expect(encoded).not.toContain(cursor.id);
    expect(parseMediaListQuery(queryFrom({ cursor: encoded })).cursor).toEqual(cursor);
  });

  it('returns null for an absent or empty cursor', () => {
    expect(decodeMediaCursor(null)).toBeNull();
    expect(decodeMediaCursor('')).toBeNull();
    expect(decodeMediaCursor('   ')).toBeNull();
  });

  it.each([
    'not-a-cursor',
    '!!!',
    'MTIzLjQ1Ng==', // "123.456": not a UUID
    'YWJjZA==', // "abcd": missing separator
  ])('rejects a malformed cursor (%p)', (value) => {
    expect(() => decodeMediaCursor(value)).toThrow(/cursor is not valid/);
  });

  it('rejects a cursor whose timestamp is not numeric', () => {
    const forged = Buffer.from('not-a-number.123e4567-e89b-12d3-a456-426614174000').toString(
      'base64url',
    );

    expect(() => decodeMediaCursor(forged)).toThrow(ApiError);
  });

  it('rejects a cursor whose timestamp is outside the Date range (no 500)', () => {
    const forged = Buffer.from(
      '999999999999999999999.123e4567-e89b-12d3-a456-426614174000',
    ).toString('base64url');

    expect(() => decodeMediaCursor(forged)).toThrow(/cursor is not valid/);
  });
});
