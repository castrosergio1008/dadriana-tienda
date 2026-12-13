import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@prisma/client', () => ({ PrismaClient: class MockPrismaClient {} }));

import {
  createRuntime,
  getMediaRuntime,
  isDevBypassEnabled,
  readBool,
  readMediaEnv,
  setMediaRuntime,
} from '../../lib/media-runtime';
import { InMemoryRateLimitStore } from '../../lib/media-rate-limit';
import { InMemoryAdminSessionStore } from '../../lib/admin-auth';
import { InMemoryStorageAdapter } from '../../lib/media-storage';

type FakePrisma = Parameters<typeof createRuntime>[0]['prisma'];

const fakePrisma = {} as FakePrisma;

afterEach(() => {
  setMediaRuntime(null);
});

describe('environment parsing', () => {
  it('parses booleans strictly', () => {
    expect(readBool('true')).toBe(true);
    expect(readBool('1')).toBe(false);
    expect(readBool(undefined)).toBe(false);
  });

  it('ignores ADMIN_DEV_BYPASS in production only', () => {
    expect(isDevBypassEnabled({ ADMIN_DEV_BYPASS: 'true', NODE_ENV: 'production' })).toBe(false);
    expect(isDevBypassEnabled({ ADMIN_DEV_BYPASS: 'true', NODE_ENV: 'development' })).toBe(true);
    expect(isDevBypassEnabled({ ADMIN_DEV_BYPASS: 'false', NODE_ENV: 'development' })).toBe(false);
    expect(isDevBypassEnabled({ NODE_ENV: 'development' })).toBe(false);
  });

  it('reads every media/admin setting', () => {
    const env = readMediaEnv({
      MEDIA_ADMIN_ENABLED: 'true',
      MEDIA_UPLOAD_ENABLED: 'true',
      ADMIN_DEV_BYPASS: 'true',
      NODE_ENV: 'development',
      NEXT_PUBLIC_MEDIA_CDN_HOST: 'pub-example.r2.dev',
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD_HASH: 'hash',
      ADMIN_SESSION_SECRET: 'secret',
      ADMIN_IP_HASH_SALT: 'salt',
      TURNSTILE_SECRET_KEY: 'ts',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'tk',
    });
    expect(env).toMatchObject({
      mediaAdminEnabled: true,
      mediaUploadEnabled: true,
      devBypassEnabled: true,
      isProduction: false,
      mediaHost: 'pub-example.r2.dev',
      adminUsername: 'admin',
      turnstileSecretKey: 'ts',
      turnstileSiteKey: 'tk',
    });
  });

  it('infers the trusted-proxy mode from the delivery mode and the explicit flag', () => {
    expect(
      readMediaEnv({ MEDIA_DELIVERY_MODE: 'origin', BEHIND_CLOUDFLARE: 'false' }),
    ).toMatchObject({ deliveryMode: 'origin', behindCloudflare: false });
    expect(
      readMediaEnv({ MEDIA_DELIVERY_MODE: 'origin', BEHIND_CLOUDFLARE: 'true' }),
    ).toMatchObject({ deliveryMode: 'origin', behindCloudflare: true });
    expect(readMediaEnv({ MEDIA_DELIVERY_MODE: 'resized' })).toMatchObject({
      deliveryMode: 'resized',
      behindCloudflare: true,
    });
    expect(readMediaEnv({})).toMatchObject({ deliveryMode: 'origin', behindCloudflare: false });
  });

  it('defaults to a disabled, unconfigured runtime', () => {
    const env = readMediaEnv({});
    expect(env.mediaAdminEnabled).toBe(false);
    expect(env.mediaUploadEnabled).toBe(false);
    expect(env.isProduction).toBe(false);
    expect(env.mediaHost).toBe('');
    expect(env.adminUsername).toBe('');
  });
});

describe('runtime container', () => {
  it('builds a runtime with injected dependencies', () => {
    const storage = new InMemoryStorageAdapter();
    const rateLimiter = new InMemoryRateLimitStore();
    const sessionStore = new InMemoryAdminSessionStore();
    const runtime = createRuntime({
      prisma: fakePrisma,
      storage,
      rateLimiter,
      sessionStore,
      env: { MEDIA_ADMIN_ENABLED: 'true' },
    });
    expect(runtime.storage).toBe(storage);
    expect(runtime.rateLimiter).toBe(rateLimiter);
    expect(runtime.sessionStore).toBe(sessionStore);
    expect(runtime.env.mediaAdminEnabled).toBe(true);
  });

  it('falls back to the production adapters when they are not injected', () => {
    const runtime = createRuntime({
      prisma: fakePrisma,
      storage: null,
      env: {},
    });
    expect(runtime.storage).toBeNull();
  });

  it('resolves a lazy singleton and resets it for tests', () => {
    setMediaRuntime(null);
    const runtime = getMediaRuntime();
    expect(runtime.prisma).toBeDefined();
    expect(getMediaRuntime()).toBe(runtime);
    setMediaRuntime(null);
    expect(getMediaRuntime()).not.toBe(runtime);
  });
});
