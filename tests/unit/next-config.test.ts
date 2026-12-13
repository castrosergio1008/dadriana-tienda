import { afterEach, describe, expect, it, vi } from 'vitest';

type HeaderRow = { source: string; headers: Array<{ key: string; value: string }> };
type RemotePattern = { protocol: string; hostname: string };
type WebpackConfig = { resolve: { alias: Record<string, string> } };
type LoadedNextConfig = {
  poweredByHeader: boolean;
  images: {
    loader: string;
    loaderFile?: string;
    formats: string[];
    deviceSizes: number[];
    remotePatterns?: RemotePattern[];
  };
  headers?: () => Promise<HeaderRow[]>;
  webpack?: (config: WebpackConfig) => WebpackConfig;
  turbopack?: { resolveAlias: Record<string, string> };
};

async function loadConfig(): Promise<LoadedNextConfig> {
  vi.resetModules();
  const loaded = (await import('../../next.config')) as { default: LoadedNextConfig };
  return loaded.default;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('next.config images', () => {
  it('keeps the optimizer enabled and wires the custom loader through the aliases', async () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', 'pub-example.r2.dev');
    const config = await loadConfig();

    expect(config.poweredByHeader).toBe(false);
    // Next 15 disables the optimizer when `images.loader !== 'default'`; the
    // delivery rules live in `lib/next-image-loader.ts` and are installed via
    // the compiler aliases (see next.config.ts).
    expect(config.images.loader).toBe('default');
    expect(config.images.formats).toEqual(['image/avif', 'image/webp']);
    expect(config.images.deviceSizes).toEqual([320, 640, 768, 1024, 1280, 1440, 1920]);

    const webpackConfig: WebpackConfig = { resolve: { alias: {} } };
    config.webpack?.(webpackConfig);
    expect(
      webpackConfig.resolve.alias['next/dist/shared/lib/image-loader'],
    ).toMatch(/next-image-loader\.ts$/);
    expect(
      config.turbopack?.resolveAlias['next/dist/shared/lib/image-loader'],
    ).toMatch(/next-image-loader\.ts$/);
  });

  it('derives the optimizer allowlist from the single media host variable', async () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', 'pub-example.r2.dev');
    const config = await loadConfig();

    expect(config.images.remotePatterns).toEqual([
      { protocol: 'https', hostname: 'pub-example.r2.dev' },
    ]);
  });

  it('omits the allowlist when the host is not configured', async () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', '');
    const config = await loadConfig();

    expect(config.images.remotePatterns).toBeUndefined();
  });
});

describe('next.config security headers', () => {
  it('adds exactly the CDN host to img-src, allows Turnstile and keeps report-only', async () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', 'pub-example.r2.dev');
    const config = await loadConfig();
    const rows = (await config.headers?.()) ?? [];
    const headers = rows[0]?.headers ?? [];

    const csp = headers.find(
      (entry) => entry.key === 'Content-Security-Policy-Report-Only',
    )?.value;
    expect(csp).toBeDefined();
    expect(csp).toContain("img-src 'self' https://pub-example.r2.dev data:");
    // C1: the Turnstile challenge script and its frame come from Cloudflare.
    expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(csp).toContain("frame-src https://challenges.cloudflare.com");
    // The widget makes no cross-origin parent-document fetch/image request,
    // so these directives stay closed.
    expect(csp).toContain("connect-src 'self'");
    const imgSrc = /(?:^|;\s*)img-src ([^;]+)/.exec(csp ?? '')?.[1];
    expect(imgSrc).toBe("'self' https://pub-example.r2.dev data:");
    expect(headers.some((entry) => entry.key === 'Content-Security-Policy')).toBe(false);
  });

  it.each([
    ['a scheme', 'https://assets.example.com'],
    ['a path', 'assets.example.com/cdn'],
    ['a trailing slash', 'assets.example.com/'],
    ['a port', 'assets.example.com:8443'],
    ['userinfo', 'user@assets.example.com'],
    ['a query', 'assets.example.com?x=1'],
    ['a wildcard', '*'],
  ])('fails the build when the configured host has %s', async (_label, value) => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', value);

    await expect(loadConfig()).rejects.toThrow(/NEXT_PUBLIC_MEDIA_CDN_HOST/);
  });

  it('keeps the CSP and allowlist in sync for a bare host', async () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', 'assets.example.com');
    const config = await loadConfig();
    const rows = (await config.headers?.()) ?? [];
    const headers = rows[0]?.headers ?? [];
    const csp = headers.find(
      (entry) => entry.key === 'Content-Security-Policy-Report-Only',
    )?.value;

    expect(csp).toContain("img-src 'self' https://assets.example.com data:");
    expect(config.images.remotePatterns).toEqual([
      { protocol: 'https', hostname: 'assets.example.com' },
    ]);
  });

  it('leaves the existing hardening headers untouched', async () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', 'pub-example.r2.dev');
    const config = await loadConfig();
    const rows = (await config.headers?.()) ?? [];
    const headers = rows[0]?.headers ?? [];

    expect(headers).toEqual(
      expect.arrayContaining([
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        {
          key: 'Permissions-Policy',
          value: 'camera=(), microphone=(), geolocation=()',
        },
        {
          key: 'Strict-Transport-Security',
          value: 'max-age=31536000; includeSubDomains',
        },
      ]),
    );
  });
});
