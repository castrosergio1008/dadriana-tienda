import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ApiError,
  errorEnvelope,
  jsonResponse,
  logStructured,
  newRequestId,
  okEnvelope,
  safeErrorType,
  toApiError,
} from '../../lib/admin-errors';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('envelopes', () => {
  it('builds the success envelope', () => {
    expect(okEnvelope({ id: '1' })).toEqual({ ok: true, data: { id: '1' } });
  });

  it('builds the error envelope with and without details', () => {
    expect(errorEnvelope('NOT_FOUND', 'Not found')).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'Not found' },
    });
    expect(errorEnvelope('SLOT_CONFLICT', 'Conflict', { position: 1 })).toEqual({
      ok: false,
      error: { code: 'SLOT_CONFLICT', message: 'Conflict', details: { position: 1 } },
    });
  });

  it('returns JSON with no-store and security headers', () => {
    const response = jsonResponse(errorEnvelope('UNAUTHORIZED', 'No'), { status: 401 });
    expect(response.status).toBe(401);
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
  });

  it('serializes the envelope body', async () => {
    const response = jsonResponse(okEnvelope({ a: 1 }));
    await expect(response.json()).resolves.toEqual({ ok: true, data: { a: 1 } });
  });
});

describe('error mapping', () => {
  it('extracts a safe error type', () => {
    expect(safeErrorType(new TypeError('x'))).toBe('TypeError');
    expect(safeErrorType(new Error('x'))).toBe('Error');
    expect(safeErrorType('x')).toBe('UnknownError');
    expect(safeErrorType({ name: 'weird name' })).toBe('UnknownError');
  });

  it('passes ApiError through and hides internal errors', () => {
    const apiError = new ApiError(409, 'SLOT_CONFLICT', 'Conflict');
    expect(toApiError(apiError)).toBe(apiError);
    expect(toApiError(new Error('connection string postgresql://user:pass@host'))).toEqual(
      expect.objectContaining({ status: 500, code: 'INTERNAL' }),
    );
  });
});

describe('structured logging', () => {
  it('writes one JSON line without error messages', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const requestId = newRequestId();
    logStructured('upload_rejected', {
      component: 'media-route',
      requestId,
      errorType: 'MediaValidationError',
      code: 'UNSUPPORTED_TYPE',
    });
    expect(warn).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(warn.mock.calls[0]?.[0]));
    expect(parsed).toMatchObject({
      event: 'upload_rejected',
      component: 'media-route',
      requestId,
      errorType: 'MediaValidationError',
      code: 'UNSUPPORTED_TYPE',
    });
    expect(JSON.stringify(parsed)).not.toContain('connection string');
  });
});
