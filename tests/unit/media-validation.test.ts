import { createHash } from 'node:crypto';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import {
  detectImageType,
  extensionForMime,
  isAllowedMimeType,
  isUuid,
  MEDIA_LIMITS,
  MediaValidationError,
  sanitizeImage,
} from '../../lib/media-validation';

async function makeImage(
  format: 'jpeg' | 'png' | 'webp' | 'avif',
  width = 600,
  height = 400,
): Promise<Buffer> {
  const base = sharp({
    create: { width, height, channels: 3, background: '#3366cc' },
  });
  switch (format) {
    case 'jpeg':
      return base.jpeg({ quality: 90 }).toBuffer();
    case 'png':
      return base.png().toBuffer();
    case 'webp':
      return base.webp({ quality: 90 }).toBuffer();
    case 'avif':
      return base.avif({ quality: 60 }).toBuffer();
  }
}

function expectValidationCode(
  error: unknown,
  code: string,
): asserts error is MediaValidationError {
  expect(error).toBeInstanceOf(MediaValidationError);
  expect((error as MediaValidationError).code).toBe(code);
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected the operation to reject, but it resolved.');
}

async function expectRejectsWith(
  promise: Promise<unknown>,
  code: string,
): Promise<void> {
  expectValidationCode(await captureError(promise), code);
}

/** Builds a PNG whose IHDR declares huge dimensions without allocating pixels. */
async function makePngWithDimensions(
  width: number,
  height: number,
): Promise<Buffer> {
  const png = await sharp({
    create: { width: 64, height: 64, channels: 3, background: '#fff' },
  })
    .png()
    .toBuffer();
  const patched = Buffer.from(png);
  patched.writeUInt32BE(width, 16);
  patched.writeUInt32BE(height, 20);
  return patched;
}

describe('detectImageType (magic bytes, not file names)', () => {
  it('detects JPEG, PNG, WebP and AVIF', async () => {
    expect(detectImageType(await makeImage('jpeg'))).toBe('image/jpeg');
    expect(detectImageType(await makeImage('png'))).toBe('image/png');
    expect(detectImageType(await makeImage('webp'))).toBe('image/webp');
    expect(detectImageType(await makeImage('avif'))).toBe('image/avif');
  });

  it('accepts a PNG payload regardless of the user file name (.php -> .png)', async () => {
    // The route ignores the client file name; only the bytes matter.
    const png = await makeImage('png');
    expect(detectImageType(png)).toBe('image/png');
  });

  it('accepts the AVIF brands avif, avis, mif1 and msf1', async () => {
    const avif = await makeImage('avif');
    expect(detectImageType(avif)).toBe('image/avif');
    for (const brand of ['avif', 'avis', 'mif1', 'msf1']) {
      const patched = Buffer.from(avif);
      patched.write(brand, 8, 'ascii');
      expect(detectImageType(patched)).toBe('image/avif');
    }
  });

  it('rejects unknown and truncated payloads', () => {
    expect(detectImageType(Buffer.from('not an image'))).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
    expect(detectImageType(Buffer.from([0x89, 0x50]))).toBeNull();
    expect(detectImageType(Buffer.from('GIF89a'))).toBeNull();
  });
});

describe('sanitizeImage', () => {
  it('sanitizes a valid JPEG: keeps dimensions, derives extension and checksum', async () => {
    const result = await sanitizeImage(await makeImage('jpeg'));
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.extension).toBe('jpg');
    expect(result.width).toBe(600);
    expect(result.height).toBe(400);
    expect(result.bytes).toBe(result.buffer.length);
    expect(result.checksum).toBe(
      createHash('sha256').update(result.buffer).digest('hex'),
    );
  });

  it('sanitizes PNG, WebP and AVIF', async () => {
    const png = await sanitizeImage(await makeImage('png'));
    expect(png.mimeType).toBe('image/png');
    expect(png.extension).toBe('png');

    const webp = await sanitizeImage(await makeImage('webp'));
    expect(webp.mimeType).toBe('image/webp');
    expect(webp.extension).toBe('webp');

    const avif = await sanitizeImage(await makeImage('avif'));
    expect(avif.mimeType).toBe('image/avif');
    expect(avif.extension).toBe('avif');
  });

  it('strips EXIF and outputs sRGB', async () => {
    const withExif = await sharp({
      create: { width: 600, height: 400, channels: 3, background: '#3366cc' },
    })
      .jpeg({ quality: 90 })
      .withMetadata({ exif: { IFD0: { Copyright: 'secret-exif' } } })
      .toBuffer();
    const sanitized = await sanitizeImage(withExif);
    const metadata = await sharp(sanitized.buffer).metadata();
    expect(metadata.space).toBe('srgb');
    expect(metadata.exif === undefined || metadata.exif.length === 0).toBe(true);
  });

  it('applies EXIF orientation through rotate()', async () => {
    const oriented = await sharp({
      create: { width: 600, height: 400, channels: 3, background: '#3366cc' },
    })
      .jpeg({ quality: 90 })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const sanitized = await sanitizeImage(oriented);
    // Orientation 6 swaps width and height once applied.
    expect(sanitized.width).toBe(400);
    expect(sanitized.height).toBe(600);
  });

  it('rejects an empty buffer with INVALID_FILE', async () => {
    await expectRejectsWith(sanitizeImage(Buffer.alloc(0)), 'INVALID_FILE');
  });

  it('rejects a buffer larger than 4 MiB with TOO_LARGE', async () => {
    const oversized = Buffer.alloc(MEDIA_LIMITS.maxBytes + 1);
    await expectRejectsWith(sanitizeImage(oversized), 'TOO_LARGE');
  });

  it('rejects a corrupt JPEG with INVALID_FILE', async () => {
    const corrupt = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff]),
      Buffer.from('this is not a jpeg'),
    ]);
    await expectRejectsWith(sanitizeImage(corrupt), 'INVALID_FILE');
  });

  it('rejects SVG, XML and HTML signatures with UNSUPPORTED_TYPE', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    await expectRejectsWith(sanitizeImage(svg), 'UNSUPPORTED_TYPE');

    const xml = Buffer.from('<?xml version="1.0"?><root><script/></root>');
    await expectRejectsWith(sanitizeImage(xml), 'UNSUPPORTED_TYPE');

    const html = Buffer.from('<!DOCTYPE html><html><body></body></html>');
    await expectRejectsWith(sanitizeImage(html), 'UNSUPPORTED_TYPE');
  });

  it('rejects a PNG that embeds HTML in its first KiB with UNSUPPORTED_TYPE', async () => {
    const png = await makeImage('png');
    const polyglot = Buffer.concat([
      png.subarray(0, 64),
      Buffer.from('<script>alert(1)</script>'),
      png.subarray(64),
    ]);
    await expectRejectsWith(sanitizeImage(polyglot), 'UNSUPPORTED_TYPE');
  });

  it('rejects a JPEG polyglot carrying HTML in its first KiB', async () => {
    const jpeg = await makeImage('jpeg');
    const polyglot = Buffer.concat([
      jpeg.subarray(0, 16),
      Buffer.from('<script>alert(1)</script>'),
      jpeg.subarray(16),
    ]);
    await expectRejectsWith(sanitizeImage(polyglot), 'UNSUPPORTED_TYPE');
  });

  it('rejects sides below 200 px with INVALID_DIMENSIONS', async () => {
    const small = await makeImage('png', 100, 100);
    await expectRejectsWith(sanitizeImage(small), 'INVALID_DIMENSIONS');
  });

  it('rejects sides above 8000 px with INVALID_DIMENSIONS', async () => {
    const huge = await makePngWithDimensions(9000, 9000);
    await expectRejectsWith(sanitizeImage(huge), 'INVALID_DIMENSIONS');
  });

  it('rejects a 64 MP image without decoding it', async () => {
    const bomb = await makePngWithDimensions(8000, 8000);
    await expectRejectsWith(sanitizeImage(bomb), 'INVALID_DIMENSIONS');
  });

  it('rejects a 20000x20000 (400 MP) pixel bomb without OOM', async () => {
    const bomb = await makePngWithDimensions(20000, 20000);
    await expectRejectsWith(sanitizeImage(bomb), 'INVALID_DIMENSIONS');
  });

  it('times out while reading metadata and releases the decoder', async () => {
    const image = await makeImage('jpeg');
    await expectRejectsWith(sanitizeImage(image, { timeoutMs: 1 }), 'INVALID_FILE');
  });

  it('times out while decoding and releases the decoder', async () => {
    const big = await sharp({
      create: { width: 4000, height: 4000, channels: 3, background: '#fff' },
    })
      .png()
      .toBuffer();
    await expectRejectsWith(sanitizeImage(big, { timeoutMs: 50 }), 'INVALID_FILE');
  });
});

describe('helpers', () => {
  it('maps MIME types to extensions and validates the allowlist', () => {
    expect(extensionForMime('image/jpeg')).toBe('jpg');
    expect(extensionForMime('image/png')).toBe('png');
    expect(extensionForMime('image/webp')).toBe('webp');
    expect(extensionForMime('image/avif')).toBe('avif');
    expect(isAllowedMimeType('image/jpeg')).toBe(true);
    expect(isAllowedMimeType('image/svg+xml')).toBe(false);
    expect(isAllowedMimeType('application/pdf')).toBe(false);
  });

  it('validates UUID idempotency keys', () => {    expect(isUuid('123e4567-e89b-12d3-a456-426614174000')).toBe(true);
    expect(isUuid('not-a-uuid')).toBe(false);
    expect(isUuid('')).toBe(false);
    expect(isUuid('123e4567e89b12d3a456426614174000')).toBe(false);
  });
});
