// DD-MEDIA-01 section 4.3: storage adapter for Cloudflare R2 (S3 API).
//
// The application token is limited to Object Read/Write on a single bucket and
// has no `ListBucket`. This adapter therefore only implements put/delete; it
// never lists objects. Object listing lives exclusively in
// `scripts/reconcile-media.mjs` with the operational `R2_API_TOKEN` (C2).

import { createHash } from 'node:crypto';

import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

export class StorageError extends Error {
  readonly code: 'STORAGE_FAILED' | 'STORAGE_NOT_CONFIGURED';

  constructor(code: 'STORAGE_FAILED' | 'STORAGE_NOT_CONFIGURED', message: string) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
  }
}

export type PutObjectInput = {
  key: string;
  body: Buffer;
  contentType: string;
  /** Base64 SHA-256 of `body`, sent as `ChecksumSHA256`. */
  checksumSha256: string;
};

export type PutObjectResult = {
  checksumSha256: string;
};

export interface StorageAdapter {
  put(input: PutObjectInput): Promise<PutObjectResult>;
  /** Idempotent: deleting a missing object is a no-op, never an error. */
  delete(key: string): Promise<void>;
}

/** Minimal S3 response shape used by the adapter. */
export type S3SendResult = {
  ChecksumSHA256?: string;
  $metadata?: { httpStatusCode?: number };
};

export interface StorageTransport {
  put(command: PutObjectCommand): Promise<S3SendResult>;
  remove(command: DeleteObjectCommand): Promise<S3SendResult>;
}

// Boundary cast: the SDK types each command output specifically. The adapter
// only needs the checksum and the HTTP status, and both are verified at runtime.
export function createS3Transport(client: S3Client): StorageTransport {
  return {
    put: async (command) => client.send(command) as Promise<S3SendResult>,
    remove: async (command) => client.send(command) as Promise<S3SendResult>,
  };
}

export function computeChecksumSha256Base64(body: Buffer): string {
  return createHash('sha256').update(body).digest('base64');
}

export function isNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  if (record.$metadata?.httpStatusCode === 404) return true;
  return typeof record.name === 'string' && /notfound|nosuchkey/i.test(record.name);
}

const STORAGE_KEY_PATTERN =
  /^media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/original\.(jpg|png|webp|avif)$/i;

function assertKey(key: string): void {
  // Server-generated keys only (`media/<uuid>/original.<ext>`). The UUID shape
  // is validated explicitly so a malformed key can never reach the bucket.
  if (!STORAGE_KEY_PATTERN.test(key)) {
    throw new StorageError('STORAGE_FAILED', 'Invalid storage key.');
  }
}

export class S3StorageAdapter implements StorageAdapter {
  private readonly transport: StorageTransport;

  private readonly bucket: string;

  private constructor(transport: StorageTransport, bucket: string) {
    this.transport = transport;
    this.bucket = bucket;
  }

  /**
   * Builds an adapter over an injected transport. Production uses `fromEnv`;
   * this factory exists so tests can supply a deterministic transport.
   */
  static withTransport(transport: StorageTransport, bucket: string): S3StorageAdapter {
    return new S3StorageAdapter(transport, bucket);
  }

  /**
   * Builds the production adapter from the environment. Returns `null` when the
   * S3 credentials are incomplete: callers must fail closed (STORAGE_FAILED)
   * instead of silently writing elsewhere.
   */
  static fromEnv(env: Record<string, string | undefined> = process.env): S3StorageAdapter | null {
    const endpoint = env.R2_ENDPOINT;
    const bucket = env.R2_BUCKET;
    const accessKeyId = env.R2_ACCESS_KEY_ID;
    const secretAccessKey = env.R2_SECRET_ACCESS_KEY;
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      return null;
    }

    const client = new S3Client({
      region: env.R2_REGION || 'auto',
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
    return new S3StorageAdapter(createS3Transport(client), bucket);
  }

  async put(input: PutObjectInput): Promise<PutObjectResult> {
    assertKey(input.key);
    const result = await this.transport.put(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        ChecksumSHA256: input.checksumSha256,
        CacheControl: 'public, max-age=31536000, immutable',
        ContentDisposition: 'inline',
      }),
    );
    // Fail closed: an unexpected status or a missing checksum means the object
    // cannot be trusted and the caller must run its compensation.
    const status = result.$metadata?.httpStatusCode;
    if (status === undefined || status < 200 || status >= 300) {
      throw new StorageError('STORAGE_FAILED', 'The object store rejected the write.');
    }
    if (result.ChecksumSHA256 === undefined) {
      throw new StorageError('STORAGE_FAILED', 'The object store did not return a checksum.');
    }
    if (result.ChecksumSHA256 !== input.checksumSha256) {
      throw new StorageError('STORAGE_FAILED', 'The stored checksum does not match.');
    }
    return { checksumSha256: input.checksumSha256 };
  }

  async delete(key: string): Promise<void> {
    assertKey(key);
    try {
      await this.transport.remove(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } catch (error) {
      if (isNotFoundError(error)) return;
      throw error;
    }
  }
}

/**
 * Deterministic in-memory adapter for unit and integration tests. It mirrors
 * the S3 semantics that matter here: idempotent delete and checksum echo.
 */
export class InMemoryStorageAdapter implements StorageAdapter {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();

  async put(input: PutObjectInput): Promise<PutObjectResult> {
    assertKey(input.key);
    this.objects.set(input.key, {
      body: Buffer.from(input.body),
      contentType: input.contentType,
    });
    return { checksumSha256: input.checksumSha256 };
  }

  async delete(key: string): Promise<void> {
    assertKey(key);
    this.objects.delete(key);
  }

  has(key: string): boolean {
    return this.objects.has(key);
  }

  get size(): number {
    return this.objects.size;
  }
}
