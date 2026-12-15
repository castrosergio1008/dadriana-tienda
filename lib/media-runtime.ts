// DD-MEDIA-01: composition root for the media admin runtime.
//
// Routes never build their own PrismaClient, storage client or rate limiter;
// they read this lazy container. Integration tests replace it with an in-memory
// storage adapter and the ephemeral database, so the production wiring is not
// exercised by unit tests.

import 'server-only';

import { PrismaClient } from '@prisma/client';

import { PrismaAdminSessionStore, type AdminSessionStore } from './admin-auth';
import {
  type RateLimitStore,
  PostgresRateLimitStore,
} from './media-rate-limit';
import { S3StorageAdapter, type StorageAdapter } from './media-storage';

export type MediaEnv = {
  mediaAdminEnabled: boolean;
  mediaUploadEnabled: boolean;
  devBypassEnabled: boolean;
  isProduction: boolean;
  mediaHost: string;
  deliveryMode: 'origin' | 'resized';
  /** Proven Cloudflare ingress: only then is `CF-Connecting-IP` trusted. */
  behindCloudflare: boolean;
  adminUsername: string;
  adminPasswordHash: string;
  adminSessionSecret: string;
  adminIpHashSalt: string;
  turnstileSecretKey: string | undefined;
  turnstileSiteKey: string | undefined;
  /** DD-CAT-02: public review submission and moderation (default off). */
  reviewsEnabled: boolean;
};

export type MediaRuntime = {
  prisma: PrismaClient;
  storage: StorageAdapter | null;
  rateLimiter: RateLimitStore;
  sessionStore: AdminSessionStore;
  env: MediaEnv;
};

export type RuntimeDeps = {
  prisma: PrismaClient;
  env?: Record<string, string | undefined>;
  storage?: StorageAdapter | null;
  rateLimiter?: RateLimitStore;
  sessionStore?: AdminSessionStore;
};

export function readBool(value: string | undefined): boolean {
  return value === 'true';
}

/**
 * `ADMIN_DEV_BYPASS` is ignored in production (Low): a dev convenience can
 * never disable authentication in a real deployment.
 */
export function isDevBypassEnabled(env: Record<string, string | undefined>): boolean {
  return readBool(env.ADMIN_DEV_BYPASS) && env.NODE_ENV !== 'production';
}

export function readMediaEnv(env: Record<string, string | undefined> = process.env): MediaEnv {
  const deliveryMode: 'origin' | 'resized' =
    env.MEDIA_DELIVERY_MODE === 'resized' ? 'resized' : 'origin';
  return {
    mediaAdminEnabled: readBool(env.MEDIA_ADMIN_ENABLED),
    mediaUploadEnabled: readBool(env.MEDIA_UPLOAD_ENABLED),
    devBypassEnabled: isDevBypassEnabled(env),
    isProduction: env.NODE_ENV === 'production',
    mediaHost: env.NEXT_PUBLIC_MEDIA_CDN_HOST ?? '',
    deliveryMode,
    behindCloudflare: env.BEHIND_CLOUDFLARE === 'true' || deliveryMode === 'resized',
    adminUsername: env.ADMIN_USERNAME ?? '',
    adminPasswordHash: env.ADMIN_PASSWORD_HASH ?? '',
    adminSessionSecret: env.ADMIN_SESSION_SECRET ?? '',
    adminIpHashSalt: env.ADMIN_IP_HASH_SALT ?? '',
    turnstileSecretKey: env.TURNSTILE_SECRET_KEY,
    turnstileSiteKey: env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    reviewsEnabled: readBool(env.REVIEWS_ENABLED),
  };
}

/** Builds a runtime with explicit dependencies (also used by tests). */
export function createRuntime(deps: RuntimeDeps): MediaRuntime {
  const env = readMediaEnv(deps.env ?? process.env);
  return {
    prisma: deps.prisma,
    storage: deps.storage !== undefined ? deps.storage : S3StorageAdapter.fromEnv(deps.env ?? process.env),
    rateLimiter: deps.rateLimiter ?? new PostgresRateLimitStore(deps.prisma),
    sessionStore: deps.sessionStore ?? new PrismaAdminSessionStore(deps.prisma),
    env,
  };
}

let runtime: MediaRuntime | null = null;

/** Lazy singleton. Never built at import time so the Next.js build needs no env. */
export function getMediaRuntime(): MediaRuntime {
  if (runtime === null) {
    runtime = createRuntime({ prisma: new PrismaClient() });
  }
  return runtime;
}

/** Test seam: replaces or clears the runtime. */
export function setMediaRuntime(next: MediaRuntime | null): void {
  runtime = next;
}
