// DD-MEDIA-01 section 4.4.2 (SEC-028): image validation and sanitization.
//
// The pipeline is fail-closed and ordered from cheapest to most expensive:
// size -> markup signature -> magic bytes -> sharp metadata (dimensions) ->
// sharp decode + orientation + strip metadata + re-encode -> sRGB.
//
// This module is deliberately free of `server-only` and of any database or
// storage dependency so it can be unit-tested in isolation. It only reads the
// buffer it is given; the caller enforces the transport-level read cap.

import { createHash } from 'node:crypto';

import sharp, { type Metadata, type Sharp } from 'sharp';

export const MEDIA_LIMITS = {
  // Vercel caps request bodies at 4.5 MB; that platform limit is the transport
  // control. The handler additionally validates Content-Length, `file.size` and
  // the bytes actually read before any image work (DD-MEDIA-01 H1/R-13).
  maxBytes: 4 * 1024 * 1024,
  minSidePx: 200,
  maxSidePx: 8_000,
  maxPixels: 24_000_000,
  // Below sharp's default (268 MP): 20,000 x 20,000 (400 MP) is refused while
  // reading the header, before any pixel buffer is allocated.
  sharpLimitInputPixels: 250_000_000,
  decodeTimeoutMs: 20_000,
} as const;

export type MediaMimeType =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'image/avif';

export type MediaExtension = 'jpg' | 'png' | 'webp' | 'avif';

export type SanitizedImage = {
  buffer: Buffer;
  mimeType: MediaMimeType;
  extension: MediaExtension;
  width: number;
  height: number;
  bytes: number;
  checksum: string;
};

export type MediaValidationErrorCode =
  | 'TOO_LARGE'
  | 'UNSUPPORTED_TYPE'
  | 'INVALID_FILE'
  | 'INVALID_DIMENSIONS';

export class MediaValidationError extends Error {
  readonly code: MediaValidationErrorCode;

  constructor(code: MediaValidationErrorCode, message: string) {
    super(message);
    this.name = 'MediaValidationError';
    this.code = code;
  }
}

const MIME_BY_EXTENSION: Readonly<Record<MediaExtension, MediaMimeType>> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const AVIF_BRANDS: ReadonlySet<string> = new Set(['avif', 'avis', 'mif1', 'msf1']);

// Markup signatures rejected in the first 1 KiB. SVG/XML/HTML are explicitly
// forbidden (OB-9, SEC-028); the extra tags close the polyglot variants.
const FORBIDDEN_MARKUP: readonly string[] = [
  '<?xml',
  '<!doctype',
  '<svg',
  '<html',
  '<script',
  '<iframe',
  '<object',
  '<embed',
];

function hasForbiddenMarkup(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 1024).toString('latin1').toLowerCase();
  return FORBIDDEN_MARKUP.some((signature) => head.includes(signature));
}

/**
 * Magic-byte detection only. The declared `Content-Type` and the user-supplied
 * file name are never trusted: the extension is derived from this result.
 */
export function detectImageType(buffer: Buffer): MediaMimeType | null {
  if (buffer.length < 12) return null;

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  if (
    buffer.length >= PNG_SIGNATURE.length &&
    buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    return 'image/png';
  }

  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }

  if (buffer.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buffer.toString('ascii', 8, 12);
    if (AVIF_BRANDS.has(brand)) return 'image/avif';
  }

  return null;
}

export function extensionForMime(mimeType: MediaMimeType): MediaExtension {
  if (mimeType === 'image/jpeg') return 'jpg';
  return mimeType.slice('image/'.length) as MediaExtension;
}

export function isAllowedMimeType(value: string): value is MediaMimeType {
  return Object.values(MIME_BY_EXTENSION).includes(value as MediaMimeType);
}

/** UUID validation for `Idempotency-Key` (DD-MEDIA-01 section 4.4.3). */
export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  onTimeout?: () => void,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      // Release the native decoder as soon as the deadline fires.
      onTimeout?.();
      reject(new MediaValidationError('INVALID_FILE', 'Image decoding timed out.'));
    }, timeoutMs);
  });
  return Promise.race([operation, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function isPixelLimitError(error: unknown): boolean {
  return error instanceof Error && /exceeds pixel limit/i.test(error.message);
}

function encode(image: Sharp, mimeType: MediaMimeType): Sharp {
  switch (mimeType) {
    case 'image/jpeg':
      // `mozjpeg` keeps re-encoded originals well below the 4 MiB cap.
      return image.jpeg({ quality: 85, mozjpeg: true });
    case 'image/png':
      return image.png({ compressionLevel: 9 });
    case 'image/webp':
      return image.webp({ quality: 85 });
    case 'image/avif':
      return image.avif({ quality: 55, effort: 4 });
  }
}

function assertAvifSupported(): void {
  const heif = sharp.format.heif;
  const supportsOutput = heif !== undefined && heif.output.buffer === true;
  if (!supportsOutput) {
    // Fail-closed: if the runtime cannot decode/encode AVIF, refuse it instead
    // of storing bytes we cannot verify (H4, OP-6).
    throw new MediaValidationError(
      'UNSUPPORTED_TYPE',
      'AVIF is not supported by this runtime.',
    );
  }
}

/**
 * Validates and sanitizes an image buffer. Throws `MediaValidationError` with
 * one of the contract codes; never throws a raw sharp error to the caller.
 */
export async function sanitizeImage(
  input: Buffer,
  options: { timeoutMs?: number } = {},
): Promise<SanitizedImage> {
  const timeoutMs = options.timeoutMs ?? MEDIA_LIMITS.decodeTimeoutMs;

  if (input.length === 0) {
    throw new MediaValidationError('INVALID_FILE', 'The uploaded file is empty.');
  }
  if (input.length > MEDIA_LIMITS.maxBytes) {
    throw new MediaValidationError(
      'TOO_LARGE',
      'The uploaded file exceeds the 4 MiB limit.',
    );
  }
  if (hasForbiddenMarkup(input)) {
    throw new MediaValidationError(
      'UNSUPPORTED_TYPE',
      'The file contains markup and cannot be accepted.',
    );
  }

  const mimeType = detectImageType(input);
  if (mimeType === null) {
    throw new MediaValidationError(
      'UNSUPPORTED_TYPE',
      'The file type is not in the allowed image list.',
    );
  }
  if (mimeType === 'image/avif') assertAvifSupported();

  let metadata: Metadata;
  try {
    const probe = sharp(input, {
      limitInputPixels: MEDIA_LIMITS.sharpLimitInputPixels,
      failOn: 'error',
    });
    metadata = await withTimeout(probe.metadata(), timeoutMs, () => {
      probe.destroy();
    });
  } catch (error) {
    if (error instanceof MediaValidationError) throw error;
    if (isPixelLimitError(error)) {
      throw new MediaValidationError(
        'INVALID_DIMENSIONS',
        'The image exceeds the maximum supported dimensions.',
      );
    }
    throw new MediaValidationError('INVALID_FILE', 'The image could not be decoded.');
  }

  const width = metadata.width;
  const height = metadata.height;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new MediaValidationError('INVALID_FILE', 'The image has no valid dimensions.');
  }
  if (
    width < MEDIA_LIMITS.minSidePx ||
    height < MEDIA_LIMITS.minSidePx ||
    width > MEDIA_LIMITS.maxSidePx ||
    height > MEDIA_LIMITS.maxSidePx ||
    width * height > MEDIA_LIMITS.maxPixels
  ) {
    throw new MediaValidationError(
      'INVALID_DIMENSIONS',
      'The image dimensions are outside the allowed range.',
    );
  }

  let output: Buffer;
  try {
    const decoded = sharp(input, {
      limitInputPixels: MEDIA_LIMITS.sharpLimitInputPixels,
      failOn: 'error',
    });
    // `rotate()` applies the EXIF orientation; no `withMetadata()` call means
    // EXIF, XMP, IPTC and GPS are dropped on re-encode.
    decoded.rotate().toColourspace('srgb');
    output = await withTimeout(
      encode(decoded, mimeType).toBuffer(),
      timeoutMs,
      () => {
        decoded.destroy();
      },
    );
  } catch (error) {
    if (error instanceof MediaValidationError) throw error;
    throw new MediaValidationError('INVALID_FILE', 'The image could not be decoded.');
  }

  if (output.length === 0) {
    throw new MediaValidationError('INVALID_FILE', 'The image could not be decoded.');
  }
  if (output.length > MEDIA_LIMITS.maxBytes) {
    throw new MediaValidationError(
      'TOO_LARGE',
      'The sanitized image exceeds the 4 MiB limit.',
    );
  }

  // Report the dimensions of the bytes that are actually stored: `rotate()`
  // may have swapped width and height according to the EXIF orientation.
  let finalWidth = width;
  let finalHeight = height;
  try {
    const outputMetadata = await sharp(output).metadata();
    if (
      typeof outputMetadata.width === 'number' &&
      typeof outputMetadata.height === 'number' &&
      outputMetadata.width > 0 &&
      outputMetadata.height > 0
    ) {
      finalWidth = outputMetadata.width;
      finalHeight = outputMetadata.height;
    }
  } catch {
    // Keep the pre-rotation dimensions: the header check already validated
    // them and the stored bytes are the source of truth for delivery.
  }

  const checksum = createHash('sha256').update(output).digest('hex');
  return {
    buffer: output,
    mimeType,
    extension: extensionForMime(mimeType),
    width: finalWidth,
    height: finalHeight,
    bytes: output.length,
    checksum,
  };
}
