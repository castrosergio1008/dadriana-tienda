import { describe, expect, it } from 'vitest';

import {
  ADMIN_ERROR_MESSAGES,
  ADMIN_REQUEST_HEADER,
  adminCredentials,
  apiErrorMessage,
  formatBytes,
  isApiError,
  jsonAdminRequest,
  mediaLabel,
  multipartAdminRequest,
  parseApiResponse,
  type MediaItem,
} from '../../lib/admin-api';

function mediaItem(overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    url: 'https://pub-example.r2.dev/media/11111111-1111-4111-8111-111111111111/original.jpg',
    mimeType: 'image/jpeg',
    width: 800,
    height: 600,
    bytes: 20_000,
    checksum: 'a'.repeat(64),
    alt: null,
    assignment: null,
    assignments: [],
    ...overrides,
  };
}

describe('formatBytes', () => {
  it('formats bytes, kibibytes and mebibytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.00 MiB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.00 MiB');
  });

  it('renders an em dash for invalid values', () => {
    expect(formatBytes(-1)).toBe('—');
    expect(formatBytes(Number.NaN)).toBe('—');
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('—');
  });
});

describe('mediaLabel', () => {
  it('prefers the alt text', () => {
    expect(mediaLabel(mediaItem({ alt: 'Imagen uno' }))).toBe('Imagen uno');
  });

  it('uses the first assignment slot and position when there is no alt', () => {
    expect(
      mediaLabel(
        mediaItem({
          assignments: [
            { slot: 'HERO_DESKTOP', position: 1, refKey: null, alt: null },
            { slot: 'HERO_MOBILE', position: 1, refKey: null, alt: null },
          ],
        }),
      ),
    ).toBe('hero desktop 1');
  });

  it('falls back to the legacy assignment and then to dimensions', () => {
    expect(
      mediaLabel(
        mediaItem({
          assignment: { slot: 'LOGO', position: 0, refKey: null, alt: null },
        }),
      ),
    ).toBe('logo 0');
    expect(mediaLabel(mediaItem())).toBe('800×600');
  });
});

describe('apiErrorMessage', () => {
  it('translates a known error code to Spanish', () => {
    const payload = {
      ok: false as const,
      error: {
        code: 'MEDIA_ASSIGNED',
        message: 'The media item is assigned and must be detached first.',
      },
    };
    expect(apiErrorMessage(payload, 'Fallback')).toBe(
      ADMIN_ERROR_MESSAGES.MEDIA_ASSIGNED,
    );
    expect(apiErrorMessage(payload, 'Fallback')).toBe(
      'El medio está asignado y debe desasignarse primero.',
    );
  });

  it('translates the DD-CAT-01 product error codes to Spanish', () => {
    for (const code of [
      'INVALID_PRODUCT',
      'INVALID_SLUG',
      'SLUG_CONFLICT',
      'SLUG_IMMUTABLE',
      'PRODUCT_NOT_FOUND',
      'PRODUCT_PUBLISHED',
      'INVALID_GALLERY',
    ]) {
      expect(ADMIN_ERROR_MESSAGES[code]).toEqual(expect.any(String));
      expect(
        apiErrorMessage({ ok: false, error: { code, message: 'x' } }, 'Fallback'),
      ).toBe(ADMIN_ERROR_MESSAGES[code]);
    }
  });

  it('falls back for an unknown code or a non-envelope payload', () => {
    expect(
      apiErrorMessage({ ok: false, error: { code: 'NOPE', message: 'x' } }, 'Fallback'),
    ).toBe('Fallback');
    expect(apiErrorMessage({ ok: true, data: {} }, 'Fallback')).toBe('Fallback');
    expect(apiErrorMessage(null, 'Fallback')).toBe('Fallback');
    expect(apiErrorMessage('error', 'Fallback')).toBe('Fallback');
  });

  it('recognizes only the error envelope', () => {
    expect(isApiError({ ok: false, error: { code: 'X', message: 'y' } })).toBe(true);
    expect(isApiError({ ok: true })).toBe(false);
    expect(isApiError(null)).toBe(false);
  });
});

describe('request helpers', () => {
  it('adminCredentials forces same-origin credentials', () => {
    expect(adminCredentials({ method: 'GET' })).toEqual({
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('jsonAdminRequest sets the admin header and JSON body', () => {
    const init = jsonAdminRequest('PATCH', { alt: 'Nuevo' });
    expect(init.method).toBe('PATCH');
    expect(init.credentials).toBe('same-origin');
    expect((init.headers as Record<string, string>)[ADMIN_REQUEST_HEADER]).toBe('1');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(init.body).toBe(JSON.stringify({ alt: 'Nuevo' }));
  });

  it('multipartAdminRequest does not set Content-Type', () => {
    const formData = new FormData();
    const init = multipartAdminRequest(formData);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect((init.headers as Record<string, string>)[ADMIN_REQUEST_HEADER]).toBe('1');
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
    expect(init.body).toBe(formData);
  });
});

describe('parseApiResponse', () => {
  it('parses a JSON envelope', async () => {
    const response = new Response(JSON.stringify({ ok: true, data: { id: '1' } }), {
      headers: { 'Content-Type': 'application/json' },
    });
    await expect(parseApiResponse(response)).resolves.toEqual({ ok: true, data: { id: '1' } });
  });

  it('returns INVALID_RESPONSE for a non-JSON body', async () => {
    const response = new Response('not json', { headers: { 'Content-Type': 'text/plain' } });
    const payload = await parseApiResponse(response);
    expect(payload.ok).toBe(false);
    if (payload.ok) return;
    expect(payload.error.code).toBe('INVALID_RESPONSE');
  });
});
