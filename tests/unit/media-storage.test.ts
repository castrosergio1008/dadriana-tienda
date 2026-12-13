import { createHash } from 'node:crypto';

import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';

import {
  computeChecksumSha256Base64,
  InMemoryStorageAdapter,
  isNotFoundError,
  S3StorageAdapter,
  type S3SendResult,
  type StorageTransport,
  StorageError,
} from '../../lib/media-storage';

const KEY = 'media/123e4567-e89b-12d3-a456-426614174000/original.jpg';

function fakeTransport(result: S3SendResult = {}): StorageTransport & {
  puts: PutObjectCommand[];
  removes: DeleteObjectCommand[];
} {
  const puts: PutObjectCommand[] = [];
  const removes: DeleteObjectCommand[] = [];
  return {
    puts,
    removes,
    async put(command) {
      puts.push(command);
      return result;
    },
    async remove(command) {
      removes.push(command);
      return result;
    },
  };
}

describe('InMemoryStorageAdapter', () => {
  it('stores and deletes objects with idempotent delete', async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.put({
      key: KEY,
      body: Buffer.from('hello'),
      contentType: 'image/jpeg',
      checksumSha256: 'abc',
    });
    expect(storage.has(KEY)).toBe(true);
    expect(storage.size).toBe(1);
    await storage.delete(KEY);
    expect(storage.has(KEY)).toBe(false);
    await expect(storage.delete(KEY)).resolves.toBeUndefined();
  });

  it('rejects a server-key violation', async () => {
    const storage = new InMemoryStorageAdapter();
    await expect(
      storage.put({
        key: '../../etc/passwd',
        body: Buffer.from('x'),
        contentType: 'image/jpeg',
        checksumSha256: 'abc',
      }),
    ).rejects.toBeInstanceOf(StorageError);
  });
});

describe('S3StorageAdapter', () => {
  it('sends PutObject with the integrity headers and echoes the checksum', async () => {
    const checksum = computeChecksumSha256Base64(Buffer.from('hello'));
    const transport = fakeTransport({
      ChecksumSHA256: checksum,
      $metadata: { httpStatusCode: 200 },
    });
    const storage = S3StorageAdapter.withTransport(transport, 'bucket');

    const result = await storage.put({
      key: KEY,
      body: Buffer.from('hello'),
      contentType: 'image/jpeg',
      checksumSha256: checksum,
    });

    expect(result.checksumSha256).toBe(checksum);
    expect(transport.puts).toHaveLength(1);
    const input = transport.puts[0]?.input;
    expect(input).toMatchObject({
      Bucket: 'bucket',
      Key: KEY,
      ContentType: 'image/jpeg',
      ChecksumSHA256: checksum,
      ContentDisposition: 'inline',
      CacheControl: 'public, max-age=31536000, immutable',
    });
  });

  it('fails when the stored checksum differs', async () => {
    const transport = fakeTransport({
      ChecksumSHA256: 'different-checksum',
      $metadata: { httpStatusCode: 200 },
    });
    const storage = S3StorageAdapter.withTransport(transport, 'bucket');
    await expect(
      storage.put({
        key: KEY,
        body: Buffer.from('hello'),
        contentType: 'image/jpeg',
        checksumSha256: 'expected',
      }),
    ).rejects.toBeInstanceOf(StorageError);
  });

  it('fails closed when the store returns no checksum or a non-2xx status', async () => {
    const storage = S3StorageAdapter.withTransport(
      fakeTransport({ $metadata: { httpStatusCode: 200 } }),
      'bucket',
    );
    await expect(
      storage.put({
        key: KEY,
        body: Buffer.from('hello'),
        contentType: 'image/jpeg',
        checksumSha256: 'expected',
      }),
    ).rejects.toBeInstanceOf(StorageError);

    const rejected = S3StorageAdapter.withTransport(
      fakeTransport({
        ChecksumSHA256: 'expected',
        $metadata: { httpStatusCode: 500 },
      }),
      'bucket',
    );
    await expect(
      rejected.put({
        key: KEY,
        body: Buffer.from('hello'),
        contentType: 'image/jpeg',
        checksumSha256: 'expected',
      }),
    ).rejects.toBeInstanceOf(StorageError);
  });

  it('treats a 404 delete as idempotent and propagates other failures', async () => {
    const okTransport = fakeTransport();
    const okStorage = S3StorageAdapter.withTransport(okTransport, 'bucket');
    await expect(okStorage.delete(KEY)).resolves.toBeUndefined();
    expect(okTransport.removes).toHaveLength(1);

    const notFoundTransport: StorageTransport = {
      put: async () => ({}),
      remove: async () => {
        throw { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } };
      },
    };
    await expect(
      S3StorageAdapter.withTransport(notFoundTransport, 'bucket').delete(KEY),
    ).resolves.toBeUndefined();

    const failingTransport: StorageTransport = {
      put: async () => ({}),
      remove: async () => {
        throw new Error('boom');
      },
    };
    await expect(
      S3StorageAdapter.withTransport(failingTransport, 'bucket').delete(KEY),
    ).rejects.toThrow('boom');
  });

  it('refuses a key that is not server-generated', async () => {
    const storage = S3StorageAdapter.withTransport(fakeTransport(), 'bucket');
    await expect(
      storage.put({
        key: 'media/not-a-uuid/original.jpg',
        body: Buffer.from('x'),
        contentType: 'image/jpeg',
        checksumSha256: 'abc',
      }),
    ).rejects.toBeInstanceOf(StorageError);
  });

  it('builds from the environment only when the four S3 settings exist', () => {
    expect(S3StorageAdapter.fromEnv({})).toBeNull();
    expect(
      S3StorageAdapter.fromEnv({
        R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
        R2_BUCKET: 'adriana-media-dev',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'secret',
      }),
    ).not.toBeNull();
  });
});

describe('helpers', () => {
  it('computes a base64 SHA-256 checksum', () => {
    expect(computeChecksumSha256Base64(Buffer.from('hello'))).toBe(
      createHash('sha256').update('hello').digest('base64'),
    );
  });

  it('detects S3 404 variants', () => {
    expect(isNotFoundError({ name: 'NoSuchKey' })).toBe(true);
    expect(isNotFoundError({ name: 'NotFound', $metadata: { httpStatusCode: 404 } })).toBe(true);
    expect(isNotFoundError(new Error('other'))).toBe(false);
    expect(isNotFoundError(null)).toBe(false);
  });
});
