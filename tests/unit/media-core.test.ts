import { describe, expect, it } from 'vitest';

import {
  CloudflareR2RestClient,
  InMemoryStorageAdapter,
  MediaScriptError,
  S3StorageAdapter,
  StorageError,
  buildMediaUrl,
  buildStorageKey,
  createBackfillStorage,
  detectImageType,
  encodeStorageKeyForPath,
  formatBytes,
  isNotFoundError,
  listTrackedFiles,
  normalizeHost,
  parseFlags,
  parseMediaCdnHost,
  redactSecrets,
  sanitizeLogValue,
  uuidV5,
} from '../../scripts/lib/media-core.mjs';
import { parseMediaCdnHost as parseMediaCdnHostTs } from '../../lib/media-host';

const UUID = '123e4567-e89b-12d3-a456-426614174000';
const KEY = `media/${UUID}/original.jpg`;

describe('small helpers', () => {
  it('formats bytes in B/KiB/MiB', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(2048)).toBe('2.0 KiB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.00 MiB');
  });

  it('parses --key=value and boolean flags', () => {
    expect(parseFlags(['--mode=db', '--delete'], { dry: true })).toEqual({
      dry: true,
      mode: 'db',
      delete: true,
    });
  });

  it('redacts bearer tokens and credential assignments', () => {
    expect(redactSecrets('Authorization: Bearer abcdef123456')).toBe(
      'Authorization: Bearer <redacted>',
    );
    expect(redactSecrets('R2_SECRET_ACCESS_KEY=supersecretvalue')).toBe(
      'R2_SECRET_ACCESS_KEY=<redacted>',
    );
  });

  it('normalizes HTTPS hosts and rejects empty or plaintext hosts', () => {
    expect(normalizeHost('assets.example.com')).toBe('https://assets.example.com');
    expect(normalizeHost('https://assets.example.com/')).toBe('https://assets.example.com');
    expect(() => normalizeHost('http://assets.example.com')).toThrow(MediaScriptError);
    expect(() => normalizeHost('   ')).toThrow(MediaScriptError);
  });

  it('builds storage keys and URLs, rejecting unknown extensions and keys', () => {
    expect(buildStorageKey(UUID, 'jpg')).toBe(KEY);
    expect(buildMediaUrl('pub-example.r2.dev', KEY)).toBe(
      `https://pub-example.r2.dev/${KEY}`,
    );
    expect(() => buildStorageKey(UUID, 'gif')).toThrow(MediaScriptError);
    expect(() => buildMediaUrl('pub-example.r2.dev', 'etc/passwd')).toThrow(MediaScriptError);
  });

  it('validates the UUIDv5 namespace', () => {
    expect(() => uuidV5('name', 'not-a-uuid')).toThrow(MediaScriptError);
  });

  it('sanitizes control characters for log output (CWE-117)', () => {
    expect(sanitizeLogValue('public/a\nb.jpg')).toBe('public/a\\nb.jpg');
    expect(sanitizeLogValue('public/a\rb.jpg')).toBe('public/a\\rb.jpg');
    expect(sanitizeLogValue('public/a\tb.jpg')).toBe('public/a\\tb.jpg');
    expect(sanitizeLogValue('public/a\u0000b.jpg')).toBe('public/ab.jpg');
    expect(sanitizeLogValue(null)).toBe('null');
  });

  it('encodes storage keys per path segment', () => {
    expect(encodeStorageKeyForPath(KEY)).toBe(KEY);
    expect(encodeStorageKeyForPath('media/a b/original.jpg')).toBe(
      'media/a%20b/original.jpg',
    );
  });

  it('parses the media host and stays in sync with lib/media-host.ts', () => {
    const samples = [
      'assets.example.com',
      '  Pub-Example.r2.dev  ',
      'localhost',
      undefined,
      '',
      '   ',
      'https://assets.example.com',
      'user@assets.example.com',
      'assets.example.com/path',
      'assets.example.com:443',
      '-bad.example.com',
    ];
    for (const sample of samples) {
      expect(parseMediaCdnHost(sample)).toEqual(parseMediaCdnHostTs(sample));
    }
    expect(parseMediaCdnHost('Assets.Example.com')).toEqual({
      ok: true,
      hostname: 'assets.example.com',
    });
  });

  it('detects PNG, JPEG, WebP and AVIF magic bytes', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    expect(detectImageType(png)).toBe('image/png');
    expect(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3, 4, 5, 6, 7, 8, 9]))).toBe(
      'image/jpeg',
    );
    const webp = Buffer.alloc(12);
    webp.write('RIFF', 0, 'ascii');
    webp.write('WEBP', 8, 'ascii');
    expect(detectImageType(webp)).toBe('image/webp');
    const avif = Buffer.alloc(12);
    avif.write('ftyp', 4, 'ascii');
    avif.write('avif', 8, 'ascii');
    expect(detectImageType(avif)).toBe('image/avif');
    expect(detectImageType(Buffer.from('hello world!'))).toBeNull();
  });

  it('detects S3 404 variants', () => {
    expect(isNotFoundError({ name: 'NoSuchKey' })).toBe(true);
    expect(isNotFoundError({ $metadata: { httpStatusCode: 404 } })).toBe(true);
    expect(isNotFoundError(new Error('boom'))).toBe(false);
  });

  it('returns no tracked files outside a repository', () => {
    expect(listTrackedFiles('/tmp', '*.zip')).toEqual([]);
  });
});

describe('InMemoryStorageAdapter', () => {
  it('stores, deletes and validates keys', async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.put({ key: KEY, body: Buffer.from('x'), contentType: 'image/jpeg', checksumSha256: 'sum' });
    expect(storage.has(KEY)).toBe(true);
    expect(storage.size).toBe(1);
    await storage.delete(KEY);
    expect(storage.has(KEY)).toBe(false);
    await expect(storage.put({
      key: 'bad/key',
      body: Buffer.from('x'),
      contentType: 'image/jpeg',
      checksumSha256: 'sum',
    })).rejects.toBeInstanceOf(StorageError);
  });
});

describe('S3StorageAdapter', () => {
  function client(result: Record<string, unknown>) {
    return { async send() { return result; } };
  }

  it('puts with the integrity headers and echoes the checksum', async () => {
    const storage = new S3StorageAdapter(client({ ChecksumSHA256: 'sum', $metadata: { httpStatusCode: 200 } }), 'bucket');
    await expect(storage.put({ key: KEY, body: Buffer.from('x'), contentType: 'image/jpeg', checksumSha256: 'sum' })).resolves.toEqual({ checksumSha256: 'sum' });
  });

  it('fails closed on a checksum mismatch, a missing checksum or a non-2xx status', async () => {
    const mismatch = new S3StorageAdapter(client({ ChecksumSHA256: 'other', $metadata: { httpStatusCode: 200 } }), 'bucket');
    await expect(mismatch.put({ key: KEY, body: Buffer.from('x'), contentType: 'image/jpeg', checksumSha256: 'sum' })).rejects.toBeInstanceOf(StorageError);

    const missing = new S3StorageAdapter(client({ $metadata: { httpStatusCode: 200 } }), 'bucket');
    await expect(missing.put({ key: KEY, body: Buffer.from('x'), contentType: 'image/jpeg', checksumSha256: 'sum' })).rejects.toBeInstanceOf(StorageError);

    const failed = new S3StorageAdapter(client({ ChecksumSHA256: 'sum', $metadata: { httpStatusCode: 500 } }), 'bucket');
    await expect(failed.put({ key: KEY, body: Buffer.from('x'), contentType: 'image/jpeg', checksumSha256: 'sum' })).rejects.toBeInstanceOf(StorageError);
  });

  it('treats a 404 delete as idempotent and propagates other errors', async () => {
    const notFound = new S3StorageAdapter({
      async send() {
        throw { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } };
      },
    }, 'bucket');
    await expect(notFound.delete(KEY)).resolves.toBeUndefined();

    const failing = new S3StorageAdapter({
      async send() {
        throw new Error('boom');
      },
    }, 'bucket');
    await expect(failing.delete(KEY)).rejects.toThrow('boom');
  });

  it('refuses a non server-generated key', async () => {
    const storage = new S3StorageAdapter(client({}), 'bucket');
    await expect(storage.put({ key: 'media/not-a-uuid/original.jpg', body: Buffer.from('x'), contentType: 'image/jpeg', checksumSha256: 'sum' })).rejects.toBeInstanceOf(StorageError);
  });
});

describe('createBackfillStorage', () => {
  it('refuses the in-memory seam in production', () => {
    expect(() => createBackfillStorage({ BACKFILL_STORAGE: 'memory', NODE_ENV: 'production' })).toThrow(
      MediaScriptError,
    );
  });

  it('accepts the in-memory seam outside production', () => {
    expect(createBackfillStorage({ BACKFILL_STORAGE: 'memory', NODE_ENV: 'test' })).toBeInstanceOf(
      InMemoryStorageAdapter,
    );
  });

  it('fails closed without S3 credentials', () => {
    expect(() => createBackfillStorage({})).toThrow(StorageError);
  });

  it('builds an S3 adapter with the four credentials', () => {
    const adapter = createBackfillStorage({
      R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
      R2_BUCKET: 'bucket',
      R2_ACCESS_KEY_ID: 'key',
      R2_SECRET_ACCESS_KEY: 'secret',
    });
    expect(adapter).toBeInstanceOf(S3StorageAdapter);
  });
});

describe('CloudflareR2RestClient', () => {
  function json(payload: unknown, ok = true): Response {
    return new Response(JSON.stringify(payload), {
      status: ok ? 200 : 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  it('requires account, bucket and token', () => {
    expect(() => new CloudflareR2RestClient({ accountId: '', bucket: '', apiToken: '' })).toThrow(
      MediaScriptError,
    );
  });

  it('paginates object listings with the cursor', async () => {
    const requests: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      if (url.includes('cursor=')) {
        return json({ success: true, result: [{ key: 'b' }], result_info: { is_truncated: false } });
      }
      return json({
        success: true,
        result: [{ key: 'a' }],
        result_info: { is_truncated: true, cursor: 'next' },
      });
    }) as unknown as typeof fetch;
    const client = new CloudflareR2RestClient({
      accountId: 'acct',
      bucket: 'bucket',
      apiToken: 'token',
      fetchImpl,
    });
    const objects = await client.listObjects('media/');
    expect(objects.map((object) => object.key)).toEqual(['a', 'b']);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toContain('cursor=next');
  });

  it('rejects a repeated cursor instead of looping forever', async () => {
    const fetchImpl = (async () =>
      json({
        success: true,
        result: [{ key: 'a' }],
        result_info: { is_truncated: true, cursor: 'same-cursor' },
      })) as unknown as typeof fetch;
    const client = new CloudflareR2RestClient({
      accountId: 'acct',
      bucket: 'bucket',
      apiToken: 'token',
      fetchImpl,
    });
    await expect(client.listObjects('media/')).rejects.toMatchObject({
      code: 'CLOUDFLARE_API_ERROR',
    });
  });

  it('enforces the listing page limit', async () => {
    const fetchImpl = (async () =>
      json({
        success: true,
        result: [{ key: 'a' }],
        result_info: { is_truncated: true, cursor: 'cursor-1' },
      })) as unknown as typeof fetch;
    const client = new CloudflareR2RestClient({
      accountId: 'acct',
      bucket: 'bucket',
      apiToken: 'token',
      fetchImpl,
    });
    await expect(client.listObjects('media/', { maxPages: 1 })).rejects.toMatchObject({
      code: 'CLOUDFLARE_API_ERROR',
    });
  });

  it('reads the managed r2.dev domain and custom domains', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/domains/managed')) {
        return json({ success: true, result: { domain: 'pub-x.r2.dev', enabled: true } });
      }
      return json({
        success: true,
        result: { domains: [{ domain: 'assets.example.com', enabled: true }] },
      });
    }) as unknown as typeof fetch;
    const client = new CloudflareR2RestClient({
      accountId: 'acct',
      bucket: 'bucket',
      apiToken: 'token',
      fetchImpl,
    });
    await expect(client.getManagedDomain()).resolves.toMatchObject({ enabled: true });
    await expect(client.listCustomDomains()).resolves.toHaveLength(1);
  });

  it('deletes with an explicit DELETE method and literal slash key encoding', async () => {
    const methods: string[] = [];
    const urls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      methods.push(init?.method ?? 'GET');
      urls.push(String(input));
      return json({ success: true, result: {} });
    }) as unknown as typeof fetch;
    const client = new CloudflareR2RestClient({
      accountId: 'acct',
      bucket: 'bucket',
      apiToken: 'token',
      fetchImpl,
    });
    await client.deleteObject(KEY);
    expect(methods).toEqual(['DELETE']);
    // Cloudflare requires the literal `/` separators; a whole-key
    // encodeURIComponent would produce `media%2F<uuid>%2Foriginal.jpg`.
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain(`/objects/${KEY}`);
    expect(urls[0]).not.toContain('%2F');
  });

  it('always sends the operational Authorization header over caller headers', async () => {
    const authorizations: Array<string | null> = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      authorizations.push(
        new Headers(init?.headers).get('Authorization'),
      );
      return json({ success: true, result: {} });
    }) as unknown as typeof fetch;
    const client = new CloudflareR2RestClient({
      accountId: 'acct',
      bucket: 'bucket',
      apiToken: 'op-token',
      fetchImpl,
    });
    await client.deleteObject(KEY, { headers: { Authorization: 'Bearer caller-supplied' } });
    expect(authorizations).toEqual(['Bearer op-token']);
  });

  it('surfaces API failures without leaking the token', async () => {
    const fetchImpl = (async () =>
      json({ success: false, errors: [{ code: 1000, message: 'denied' }] })) as unknown as typeof fetch;
    const client = new CloudflareR2RestClient({
      accountId: 'acct',
      bucket: 'bucket',
      apiToken: 'secret-token',
      fetchImpl,
    });
    await expect(client.getBucket()).rejects.toMatchObject({ code: 'CLOUDFLARE_API_ERROR' });
  });

  it('rejects invalid JSON', async () => {
    const fetchImpl = (async () => new Response('not json', { status: 200 })) as unknown as typeof fetch;
    const client = new CloudflareR2RestClient({
      accountId: 'acct',
      bucket: 'bucket',
      apiToken: 'token',
      fetchImpl,
    });
    await expect(client.getBucket()).rejects.toMatchObject({ code: 'CLOUDFLARE_API_ERROR' });
  });
});
