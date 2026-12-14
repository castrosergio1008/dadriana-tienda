import {
  DeleteObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  runPreflight,
  type PreflightLogger,
  type PreflightR2,
  type PreflightS3,
} from '../../scripts/preflight-media.mjs';

const ORIGIN_ENV = {
  R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
  R2_BUCKET: 'adriana-media-staging',
  R2_ACCESS_KEY_ID: 'app-key',
  R2_SECRET_ACCESS_KEY: 'app-secret',
  NEXT_PUBLIC_MEDIA_CDN_HOST: 'pub-example.r2.dev',
  MEDIA_DELIVERY_MODE: 'origin',
  R2_ACCOUNT_ID: 'account-id',
  R2_API_TOKEN: 'op-token',
} as Record<string, string | undefined>;

const CANARY = Buffer.from('fake-png-bytes');

function fakeS3(
  options: {
    listError?: unknown;
    putError?: unknown;
    checksumEcho?: boolean;
    listBucketsOk?: boolean;
  } = {},
): PreflightS3 {
  return {
    async send(command: unknown) {
      if (command instanceof HeadBucketCommand) {
        return { $metadata: { httpStatusCode: 200 } };
      }
      if (command instanceof ListObjectsV2Command) {
        if (options.listError !== undefined) throw options.listError;
        return { Contents: [] };
      }
      if (command instanceof PutObjectCommand) {
        if (options.putError !== undefined) throw options.putError;
        const checksum = options.checksumEcho === false ? undefined : command.input.ChecksumSHA256;
        return { $metadata: { httpStatusCode: 200 }, ChecksumSHA256: checksum };
      }
      if (command instanceof HeadObjectCommand) {
        return { $metadata: { httpStatusCode: 200 } };
      }
      if (command instanceof ListBucketsCommand) {
        if (options.listBucketsOk === true) return { Buckets: [] };
        // Default: an account-wide Admin token would list buckets; deny by default.
        throw { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } };
      }
      if (command instanceof DeleteObjectCommand) {
        return {};
      }
      return {};
    },
  } as unknown as PreflightS3;
}

function fakeR2(
  options: {
    managed?: { domain: string; enabled: boolean };
    custom?: Array<{ domain: string; enabled: boolean; status?: { ownership?: string; ssl?: string } }>;
  } = {},
): PreflightR2 {
  return {
    async getManagedDomain() {
      return options.managed ?? { domain: 'pub-example.r2.dev', enabled: true };
    },
    async listCustomDomains() {
      return options.custom ?? [];
    },
  } as unknown as PreflightR2;
}

function fakeFetch(
  options: {
    resizingContentType?: string;
    resizingStatus?: number;
    resizingHeaders?: Record<string, string>;
    objectHeaders?: Record<string, string>;
    objectStatus?: number;
    managedDomain?: string;
    managedStatus?: number;
    managedHeaders?: Record<string, string>;
  } = {},
) {
  const calls: string[] = [];
  const managedDomain = options.managedDomain ?? 'pub-example.r2.dev';
  const defaultObjectHeaders = {
    'content-type': 'image/png',
    'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
    'content-disposition': 'inline',
  };
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/cdn-cgi/image/')) {
      return new Response('image', {
        status: options.resizingStatus ?? 200,
        headers:
          options.resizingHeaders ?? { 'content-type': options.resizingContentType ?? 'image/webp' },
      });
    }
    if (url.includes(managedDomain)) {
      return new Response('image', {
        status: options.managedStatus ?? options.objectStatus ?? 200,
        headers: options.managedHeaders ?? options.objectHeaders ?? defaultObjectHeaders,
      });
    }
    return new Response('image', {
      status: options.objectStatus ?? 200,
      headers: options.objectHeaders ?? defaultObjectHeaders,
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function logger(): PreflightLogger & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    log: (message: string) => lines.push(message),
    warn: (message: string) => lines.push(message),
    error: (message: string) => lines.push(message),
  };
}

function statuses(result: Awaited<ReturnType<typeof runPreflight>>): Record<string, string> {
  return Object.fromEntries(result.checks.map((check) => [check.id, check.status]));
}

const RESIZED_ENV = {
  ...ORIGIN_ENV,
  NEXT_PUBLIC_MEDIA_CDN_HOST: 'assets.example.com',
  MEDIA_DELIVERY_MODE: 'resized',
} as Record<string, string | undefined>;

describe('runPreflight (origin mode)', () => {
  it('passes with r2.dev enabled, a minimal token and correct cache headers', async () => {
    const log = logger();
    const result = await runPreflight({
      env: ORIGIN_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({ managed: { domain: 'pub-example.r2.dev', enabled: true } }),
      fetchImpl: fakeFetch().fetchImpl,
      canaryPng: CANARY,
      logger: log,
    });
    const byId = statuses(result);
    expect(byId).toMatchObject({
      credentials: 'pass',
      'delivery-mode': 'pass',
      bucket: 'pass',
      'token-scope': 'pass',
      'token-bucket-scope': 'pass',
      'write-probe': 'pass',
      r2dev: 'pass',
      'r2dev-http': 'pass',
      'custom-domain': 'skip',
      'image-resizing': 'skip',
      'cache-headers': 'pass',
      'csp-host': 'pass',
    });
    expect(result.ok).toBe(true);
    expect(log.lines.join('\n')).not.toContain('app-secret');
    expect(log.lines.join('\n')).not.toContain('op-token');
  });

  it('fails the write probe when R2 does not echo ChecksumSHA256', async () => {
    const result = await runPreflight({
      env: ORIGIN_ENV,
      s3: fakeS3({
        checksumEcho: false,
        listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } },
      }),
      r2: fakeR2({ managed: { domain: 'pub-example.r2.dev', enabled: true } }),
      fetchImpl: fakeFetch().fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['write-probe']).toBe('fail');
    expect(result.ok).toBe(false);
  });

  it('fails csp-host when only a comment mentions the CDN host', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'preflight-csp-'));
    const configPath = path.join(dir, 'next.config.ts');
    writeFileSync(
      configPath,
      [
        '// img-src must include NEXT_PUBLIC_MEDIA_CDN_HOST here',
        'const csp = ["default-src \'self\'"];',
        'export default {',
        '  headers: async () => [{',
        '    source: "/(.*)",',
        '    headers: [{ key: "Content-Security-Policy", value: csp.join("; ") }],',
        '  }],',
        '};',
        '',
      ].join('\n'),
    );
    try {
      const result = await runPreflight({
        env: ORIGIN_ENV,
        s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
        r2: fakeR2({ managed: { domain: 'pub-example.r2.dev', enabled: true } }),
        fetchImpl: fakeFetch().fetchImpl,
        canaryPng: CANARY,
        logger: logger(),
        nextConfigPath: configPath,
      });
      expect(statuses(result)['csp-host']).toBe('fail');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails the r2.dev HTTP probe when the canary is not downloadable in origin mode', async () => {
    const result = await runPreflight({
      env: ORIGIN_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({ managed: { domain: 'pub-example.r2.dev', enabled: true } }),
      fetchImpl: fakeFetch({ managedStatus: 404 }).fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['r2dev-http']).toBe('fail');
    expect(result.ok).toBe(false);
  });

  it('fails the r2.dev HTTP probe when the managed domain redirects instead of serving', async () => {
    const result = await runPreflight({
      env: ORIGIN_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({ managed: { domain: 'pub-example.r2.dev', enabled: true } }),
      fetchImpl: fakeFetch({ managedStatus: 302 }).fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['r2dev-http']).toBe('fail');
    expect(result.ok).toBe(false);
  });

  it('escapes control characters in bucket evidence before logging (CWE-117)', async () => {
    const log = logger();
    await runPreflight({
      env: { ...ORIGIN_ENV, R2_BUCKET: 'bucket\nINJECTED' },
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({ managed: { domain: 'pub-example.r2.dev', enabled: true } }),
      fetchImpl: fakeFetch().fetchImpl,
      canaryPng: CANARY,
      logger: log,
    });
    const output = log.lines.join('\n');
    expect(output).toContain('bucket=bucket\\nINJECTED');
    expect(output).not.toContain('bucket=bucket\nINJECTED');
  });

  it('warns (not fails) when the app token can list objects (R2 Object-level tokens include listing)', async () => {
    const result = await runPreflight({
      env: ORIGIN_ENV,
      s3: fakeS3(),
      r2: fakeR2(),
      fetchImpl: fakeFetch().fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['token-scope']).toBe('warn');
  });

  it('warns when the token can list buckets (account-wide scope)', async () => {
    const result = await runPreflight({
      env: ORIGIN_ENV,
      s3: fakeS3({
        listBucketsOk: true,
        listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } },
      }),
      r2: fakeR2({ managed: { domain: 'pub-example.r2.dev', enabled: true } }),
      fetchImpl: fakeFetch().fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['token-bucket-scope']).toBe('warn');
  });

  it('fails the critical checks when the operational token is missing', async () => {
    const result = await runPreflight({
      env: { ...RESIZED_ENV, R2_ACCOUNT_ID: '', R2_API_TOKEN: '' },
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: null,
      fetchImpl: fakeFetch().fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    const byId = statuses(result);
    expect(byId.r2dev).toBe('fail');
    expect(byId['custom-domain']).toBe('fail');
    expect(result.ok).toBe(false);
  });

  it('fails the summary when resized mode is paired with an r2.dev host', async () => {
    const result = await runPreflight({
      env: { ...RESIZED_ENV, NEXT_PUBLIC_MEDIA_CDN_HOST: 'pub-example.r2.dev' },
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({ managed: { domain: 'pub-example.r2.dev', enabled: false } }),
      fetchImpl: fakeFetch().fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['delivery-mode']).toBe('fail');
    expect(result.ok).toBe(false);
  });

  it('normalizes the configured host before comparing custom domains', async () => {
    const result = await runPreflight({
      env: {
        ...RESIZED_ENV,
        NEXT_PUBLIC_MEDIA_CDN_HOST: '  Assets.Example.com/ ',
      },
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({
        managed: { domain: 'pub-example.r2.dev', enabled: false },
        custom: [
          {
            domain: 'assets.example.com',
            enabled: true,
            status: { ownership: 'active', ssl: 'active' },
          },
        ],
      }),
      fetchImpl: fakeFetch().fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['custom-domain']).toBe('pass');
  });
});

describe('runPreflight (resized mode)', () => {
  it('passes with a custom domain, r2.dev disabled and Image Resizing on', async () => {
    const { fetchImpl, calls } = fakeFetch({
      resizingContentType: 'image/avif',
      managedStatus: 404,
    });
    const result = await runPreflight({
      env: RESIZED_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({
        managed: { domain: 'pub-example.r2.dev', enabled: false },
        custom: [
          {
            domain: 'assets.example.com',
            enabled: true,
            status: { ownership: 'active', ssl: 'active' },
          },
        ],
      }),
      fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    const byId = statuses(result);
    expect(byId).toMatchObject({
      'delivery-mode': 'pass',
      r2dev: 'pass',
      'r2dev-http': 'pass',
      'custom-domain': 'pass',
      'image-resizing': 'pass',
      'cache-headers': 'pass',
    });
    expect(result.ok).toBe(true);
    expect(calls.some((url) => url.includes('/cdn-cgi/image/'))).toBe(true);
  });

  it('fails the r2.dev HTTP probe when resized mode still serves the canary', async () => {
    const result = await runPreflight({
      env: RESIZED_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({
        managed: { domain: 'pub-example.r2.dev', enabled: false },
        custom: [
          {
            domain: 'assets.example.com',
            enabled: true,
            status: { ownership: 'active', ssl: 'active' },
          },
        ],
      }),
      fetchImpl: fakeFetch({ managedStatus: 200 }).fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['r2dev-http']).toBe('fail');
    expect(result.ok).toBe(false);
  });

  it('fails when r2.dev is still public in resized mode', async () => {
    const result = await runPreflight({
      env: RESIZED_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({ managed: { domain: 'pub-example.r2.dev', enabled: true }, custom: [] }),
      fetchImpl: fakeFetch().fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result).r2dev).toBe('fail');
    expect(result.ok).toBe(false);
  });

  it('fails when the custom domain is missing or unsecured', async () => {
    const result = await runPreflight({
      env: RESIZED_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({
        managed: { domain: 'pub-example.r2.dev', enabled: false },
        custom: [
          {
            domain: 'assets.example.com',
            enabled: false,
            status: { ownership: 'pending', ssl: 'pending' },
          },
        ],
      }),
      fetchImpl: fakeFetch().fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['custom-domain']).toBe('fail');
    expect(result.ok).toBe(false);
  });

  it('fails when Image Resizing does not answer with an image', async () => {
    const result = await runPreflight({
      env: RESIZED_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({
        managed: { domain: 'pub-example.r2.dev', enabled: false },
        custom: [
          {
            domain: 'assets.example.com',
            enabled: true,
            status: { ownership: 'active', ssl: 'active' },
          },
        ],
      }),
      fetchImpl: fakeFetch({ resizingStatus: 404, resizingContentType: 'text/plain' }).fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['image-resizing']).toBe('fail');
    expect(result.ok).toBe(false);
  });

  it('fails when the object cache headers are missing', async () => {
    const result = await runPreflight({
      env: RESIZED_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({
        managed: { domain: 'pub-example.r2.dev', enabled: false },
        custom: [
          {
            domain: 'assets.example.com',
            enabled: true,
            status: { ownership: 'active', ssl: 'active' },
          },
        ],
      }),
      fetchImpl: fakeFetch({ objectHeaders: { 'content-type': 'image/png' } }).fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['cache-headers']).toBe('fail');
    expect(result.ok).toBe(false);
  });

  it('fails when Image Resizing redirects to the original object', async () => {
    const result = await runPreflight({
      env: RESIZED_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({
        managed: { domain: 'pub-example.r2.dev', enabled: false },
        custom: [
          {
            domain: 'assets.example.com',
            enabled: true,
            status: { ownership: 'active', ssl: 'active' },
          },
        ],
      }),
      fetchImpl: fakeFetch({
        managedStatus: 404,
        resizingStatus: 302,
        resizingHeaders: { 'content-type': 'image/png', location: '/media/canary/original.png' },
      }).fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['image-resizing']).toBe('fail');
    expect(result.ok).toBe(false);
  });

  it('fails when Image Resizing answers 200 with the untransformed PNG', async () => {
    const result = await runPreflight({
      env: RESIZED_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({
        managed: { domain: 'pub-example.r2.dev', enabled: false },
        custom: [
          {
            domain: 'assets.example.com',
            enabled: true,
            status: { ownership: 'active', ssl: 'active' },
          },
        ],
      }),
      fetchImpl: fakeFetch({
        managedStatus: 404,
        resizingContentType: 'image/png',
      }).fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    const check = result.checks.find((entry) => entry.id === 'image-resizing');
    expect(check?.status).toBe('fail');
    expect(check?.evidence).toContain('transformed=no');
    expect(result.ok).toBe(false);
  });

  it('passes Image Resizing on a transform header even when the type is PNG', async () => {
    const result = await runPreflight({
      env: RESIZED_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({
        managed: { domain: 'pub-example.r2.dev', enabled: false },
        custom: [
          {
            domain: 'assets.example.com',
            enabled: true,
            status: { ownership: 'active', ssl: 'active' },
          },
        ],
      }),
      fetchImpl: fakeFetch({
        managedStatus: 404,
        resizingContentType: 'image/png',
        resizingHeaders: { 'content-type': 'image/png', 'cf-image': 'width=100' },
      }).fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result)['image-resizing']).toBe('pass');
  });

  it('warns (without failing) when nosniff is absent', async () => {
    const result = await runPreflight({
      env: RESIZED_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({
        managed: { domain: 'pub-example.r2.dev', enabled: false },
        custom: [
          {
            domain: 'assets.example.com',
            enabled: true,
            status: { ownership: 'active', ssl: 'active' },
          },
        ],
      }),
      fetchImpl: fakeFetch({
        managedStatus: 404,
        objectHeaders: {
          'content-type': 'image/png',
          'cache-control': 'public, max-age=31536000, immutable',
          'content-disposition': 'inline',
        },
      }).fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
    });
    expect(statuses(result).nosniff).toBe('warn');
    expect(statuses(result)['cache-headers']).toBe('pass');
    expect(result.ok).toBe(true);
    expect(result.warnings).toBeGreaterThanOrEqual(1);
  });

  it('warns (without failing) when next.config.ts is missing', async () => {
    const result = await runPreflight({
      env: RESIZED_ENV,
      s3: fakeS3({ listError: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } }),
      r2: fakeR2({
        managed: { domain: 'pub-example.r2.dev', enabled: false },
        custom: [
          {
            domain: 'assets.example.com',
            enabled: true,
            status: { ownership: 'active', ssl: 'active' },
          },
        ],
      }),
      fetchImpl: fakeFetch({ managedStatus: 404 }).fetchImpl,
      canaryPng: CANARY,
      logger: logger(),
      nextConfigPath: '/tmp/opencode/does-not-exist-next.config.ts',
    });
    expect(statuses(result)['csp-host']).toBe('warn');
    expect(result.ok).toBe(true);
  });
});
