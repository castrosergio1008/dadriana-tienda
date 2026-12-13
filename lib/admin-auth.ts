// DD-MEDIA-01 section 4.6.1 (OB-2, SEC-001, SEC-004, SEC-011): simple admin
// authentication with server-side revocation.
//
// Single admin, bcrypt cost 12, `__Host-admin_session` cookie (8 h) and an
// `admin_sessions` registry so logout and secret rotation revoke server-side.
// Login order is mandatory (C1): rate limit -> Turnstile -> bcrypt.
//
// The module is dependency-injected: persistence and HTTP calls are passed in,
// so the security logic is unit-testable without a database or network.

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

import bcrypt from 'bcryptjs';

import {
  ApiError,
  type ApiErrorCode,
} from './admin-errors';
import {
  buildLoginKey,
  type RateLimitOutcome,
  type RateLimitStore,
  RATE_LIMITS,
} from './media-rate-limit';

export const ADMIN_SESSION_COOKIE = '__Host-admin_session';
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60; // C3: 8 h
export const BCRYPT_COST = 12;
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 1000;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A small, explicit list of common passwords (SEC-001). The check is
// case-insensitive; a password equal to any entry is refused. This is a
// curated, non-exhaustive denylist: it catches the most common choices and is
// complemented by the 12-character minimum. A full breached-password feed is a
// go-live hardening item (F4).
const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  '123456', '123456789', '12345678', 'password', 'qwerty', 'abc123',
  '111111', '123123', 'admin123', 'letmein', 'welcome', 'monkey',
  'dragon', 'football', 'iloveyou', 'sunshine', 'princess', 'shadow',
  'superman', 'michael', 'password1', 'qwerty123', 'lovely', 'daniel',
  'access', '654321', 'master', 'hello123', 'freedom', 'whatever',
  'trustno1', 'starwars', 'batman', 'charlie', 'donald', 'matrix',
  'cheese', 'computer', 'corvette', 'pepper', 'ginger', 'jasmine',
  'orange', 'flower', 'cookie', 'banana', 'samantha', 'anthony',
  'admin123456', 'admin12345678', 'admin123456789', 'password123',
  'password1234', 'password12345', 'qwerty12345', 'qwerty123456',
  'abc123456', 'letmein123', 'welcome1', 'iloveyou123', 'sunshine1',
  'monkey123', 'dragon123', 'football1', 'baseball', 'superman1',
  'batman123', 'master123', 'hello1234', 'freedom1', 'whatever1',
]);

export function assertPasswordPolicy(password: string): void {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    throw new ApiError(
      400,
      'INVALID_REQUEST',
      'The admin password must be at least 12 characters long.',
    );
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The admin password is too long.');
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The admin password is too common.');
  }
}

export function hashAdminPassword(password: string): string {
  assertPasswordPolicy(password);
  return bcrypt.hashSync(password, BCRYPT_COST);
}

/**
 * Verifies a password against a bcrypt hash. Length is capped before the KDF
 * and a malformed hash yields `false` instead of throwing.
 */
export function verifyPassword(password: string, hash: string): boolean {
  if (typeof password !== 'string' || password.length > PASSWORD_MAX_LENGTH) {
    return false;
  }
  if (typeof hash !== 'string' || hash.length === 0) return false;
  try {
    return bcrypt.compareSync(password, hash);
  } catch {
    return false;
  }
}

function hmac(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) {
    // Compare against itself to keep the timing roughly constant without
    // leaking the expected length.
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/** Signed token: `<jti>.<base64url hmac>`. The signature binds the jti. */
export function signSessionToken(jti: string, secret: string): string {
  return `${jti}.${hmac(jti, secret)}`;
}

/** Returns the jti only when the HMAC is valid and the jti is a UUID. */
export function verifySessionToken(token: string, secret: string): string | null {
  if (typeof token !== 'string' || token.length === 0) return null;
  const separator = token.lastIndexOf('.');
  if (separator <= 0) return null;
  const jti = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  if (!UUID_PATTERN.test(jti)) return null;
  return safeEqual(signature, hmac(jti, secret)) ? jti : null;
}

export function buildSessionCookie(
  token: string,
  maxAgeSeconds: number = SESSION_MAX_AGE_SECONDS,
): string {
  // `__Host-` prefix requires: Secure, Path=/, no Domain attribute (M2).
  return [
    `${ADMIN_SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`,
  ].join('; ');
}

export function buildClearSessionCookie(): string {
  return buildSessionCookie('', 0);
}

export function readSessionToken(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === ADMIN_SESSION_COOKIE) {
      const value = rest.join('=').trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

export type AdminSessionRecord = {
  jti: string;
  adminId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  userAgent: string | null;
  createdAt: Date;
};

export interface AdminSessionStore {
  create(data: {
    jti: string;
    adminId: string;
    expiresAt: Date;
    userAgent: string | null;
  }): Promise<AdminSessionRecord>;
  findByJti(jti: string): Promise<AdminSessionRecord | null>;
  revoke(jti: string, revokedAt: Date): Promise<void>;
  purgeExpired(now?: Date): Promise<number>;
}

export interface AdminSessionPrisma {
  adminSession: {
    create(args: {
      data: {
        jti: string;
        adminId: string;
        expiresAt: Date;
        userAgent: string | null;
      };
    }): Promise<AdminSessionRecord>;
    findUnique(args: { where: { jti: string } }): Promise<AdminSessionRecord | null>;
    update(args: {
      where: { jti: string };
      data: { revokedAt: Date };
    }): Promise<unknown>;
    deleteMany(args: { where: { expiresAt: { lte: Date } } }): Promise<{ count: number }>;
  };
}

export class PrismaAdminSessionStore implements AdminSessionStore {
  private readonly prisma: AdminSessionPrisma;

  constructor(prisma: AdminSessionPrisma) {
    this.prisma = prisma;
  }

  create(data: {
    jti: string;
    adminId: string;
    expiresAt: Date;
    userAgent: string | null;
  }): Promise<AdminSessionRecord> {
    return this.prisma.adminSession.create({ data });
  }

  findByJti(jti: string): Promise<AdminSessionRecord | null> {
    return this.prisma.adminSession.findUnique({ where: { jti } });
  }

  async revoke(jti: string, revokedAt: Date): Promise<void> {
    try {
      await this.prisma.adminSession.update({
        where: { jti },
        data: { revokedAt },
      });
    } catch (error) {
      // P2025 (record not found) is an idempotent no-op, not a failure.
      if (isMissingRecordError(error)) return;
      throw error;
    }
  }

  async purgeExpired(now: Date = new Date()): Promise<number> {
    const result = await this.prisma.adminSession.deleteMany({
      where: { expiresAt: { lte: now } },
    });
    return result.count;
  }
}

export class InMemoryAdminSessionStore implements AdminSessionStore {
  private readonly sessions = new Map<string, AdminSessionRecord>();

  async create(data: {
    jti: string;
    adminId: string;
    expiresAt: Date;
    userAgent: string | null;
  }): Promise<AdminSessionRecord> {
    const record: AdminSessionRecord = {
      jti: data.jti,
      adminId: data.adminId,
      expiresAt: data.expiresAt,
      userAgent: data.userAgent,
      revokedAt: null,
      createdAt: new Date(),
    };
    this.sessions.set(data.jti, record);
    return { ...record };
  }

  async findByJti(jti: string): Promise<AdminSessionRecord | null> {
    const record = this.sessions.get(jti);
    return record ? { ...record } : null;
  }

  async revoke(jti: string, revokedAt: Date): Promise<void> {
    const record = this.sessions.get(jti);
    if (record) record.revokedAt = revokedAt;
  }

  async purgeExpired(now: Date = new Date()): Promise<number> {
    let removed = 0;
    for (const [jti, record] of this.sessions) {
      if (record.expiresAt.getTime() <= now.getTime()) {
        this.sessions.delete(jti);
        removed += 1;
      }
    }
    return removed;
  }

  get size(): number {
    return this.sessions.size;
  }
}

function assertSessionSecret(secret: string): void {
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new ApiError(
      500,
      'INTERNAL',
      'The admin session secret is not configured.',
    );
  }
}

function isMissingRecordError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2025'
  );
}

export type CreateSessionDeps = {
  store: AdminSessionStore;
  secret: string;
  adminId: string;
  userAgent: string | null;
  now?: Date;
};

export type CreatedSession = {
  record: AdminSessionRecord;
  token: string;
  cookie: string;
};

export async function createAdminSession(
  deps: CreateSessionDeps,
): Promise<CreatedSession> {
  assertSessionSecret(deps.secret);
  const now = deps.now ?? new Date();
  const jti = randomUUID();
  const expiresAt = new Date(now.getTime() + SESSION_MAX_AGE_SECONDS * 1000);
  const record = await deps.store.create({
    jti,
    adminId: deps.adminId,
    expiresAt,
    userAgent: deps.userAgent,
  });
  const token = signSessionToken(jti, deps.secret);
  return { record, token, cookie: buildSessionCookie(token) };
}

export async function requireAdminSession(deps: {
  store: AdminSessionStore;
  secret: string;
  cookieHeader: string | null;
  now?: Date;
}): Promise<AdminSessionRecord> {
  // Fail closed: an unconfigured secret must never authenticate.
  assertSessionSecret(deps.secret);
  const token = readSessionToken(deps.cookieHeader);
  if (token === null) {
    throw new ApiError(401, 'UNAUTHORIZED', 'An authenticated admin session is required.');
  }
  const jti = verifySessionToken(token, deps.secret);
  if (jti === null) {
    throw new ApiError(401, 'UNAUTHORIZED', 'The admin session is not valid.');
  }
  const record = await deps.store.findByJti(jti);
  const now = deps.now ?? new Date();
  if (record === null || record.revokedAt !== null || record.expiresAt.getTime() <= now.getTime()) {
    throw new ApiError(401, 'UNAUTHORIZED', 'The admin session is not valid.');
  }
  return record;
}

export async function logoutAdmin(deps: {
  store: AdminSessionStore;
  secret: string;
  cookieHeader: string | null;
  now?: Date;
}): Promise<void> {
  assertSessionSecret(deps.secret);
  const token = readSessionToken(deps.cookieHeader);
  if (token === null) return;
  const jti = verifySessionToken(token, deps.secret);
  if (jti === null) return;
  await deps.store.revoke(jti, deps.now ?? new Date());
}

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, '').toLowerCase();
}

const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
]);

function isLoopbackHost(host: string): boolean {
  const hostname = host.split(':')[0]?.replace(/^\[|\]$/g, '').toLowerCase() ?? '';
  return LOOPBACK_HOSTNAMES.has(hostname);
}

/**
 * Derives the expected same-origin value. The scheme comes from
 * `x-forwarded-proto` (Vercel/Cloudflare), defaults to HTTP on loopback so the
 * panel is usable in local development, and to HTTPS anywhere else.
 * `NEXT_PUBLIC_SITE_URL` is only a fallback when the host header is absent.
 */
export function deriveExpectedOrigin(
  headers: Headers,
  fallbackUrl?: string,
): string {
  const host = headers.get('host');
  if (host && host.length > 0) {
    const forwardedProto = headers.get('x-forwarded-proto');
    const proto =
      forwardedProto && forwardedProto.trim().length > 0
        ? forwardedProto.split(',')[0]?.trim().toLowerCase()
        : isLoopbackHost(host)
          ? 'http'
          : 'https';
    return `${proto}://${host}`;
  }
  if (fallbackUrl && fallbackUrl.length > 0) return normalizeOrigin(fallbackUrl);
  return '';
}

/**
 * CSRF / Origin guard for every admin mutation (M1). Requires the custom
 * header, a same-origin (or navigation) `Sec-Fetch-Site`, and an `Origin` that
 * matches the expected host. `logout` is included (C3).
 */
export function assertSafeMutationRequest(
  headers: Headers,
  expectedOrigin: string,
): void {
  if (headers.get('x-admin-request') !== '1') {
    throw new ApiError(403, 'FORBIDDEN', 'The request is not an approved admin request.');
  }
  const secFetchSite = headers.get('sec-fetch-site');
  if (
    secFetchSite !== null &&
    secFetchSite.toLowerCase() !== 'same-origin' &&
    secFetchSite.toLowerCase() !== 'none'
  ) {
    throw new ApiError(403, 'FORBIDDEN', 'The request origin is not allowed.');
  }
  const origin = headers.get('origin');
  if (origin === null || expectedOrigin.length === 0) {
    throw new ApiError(403, 'FORBIDDEN', 'The request origin is not allowed.');
  }
  if (normalizeOrigin(origin) !== normalizeOrigin(expectedOrigin)) {
    throw new ApiError(403, 'FORBIDDEN', 'The request origin is not allowed.');
  }
}

function firstForwarded(value: string): string {
  return value.split(',')[0]?.trim() || 'unknown';
}

function validIp(value: string): string | null {
  const trimmed = value.trim();
  return isIP(trimmed) === 0 ? null : trimmed;
}

export type ClientIpOptions = {
  /**
   * True only when the request entered through Cloudflare (proven by
   * `BEHIND_CLOUDFLARE` or `MEDIA_DELIVERY_MODE=resized`). Without that proof,
   * `CF-Connecting-IP` is client-supplied and must be ignored: in the temporary
   * `origin` mode the app runs on `*.vercel.app` and an attacker could rotate it
   * to bypass the login rate limit (SEC-011) and poison `ipHash`/Turnstile.
   */
  behindCloudflare?: boolean;
};

/**
 * Best-effort client IP. In the temporary `origin` mode only Vercel-sanitized
 * headers are trusted (`x-vercel-forwarded-for`, then `x-forwarded-for`).
 * `CF-Connecting-IP` is honoured only behind Cloudflare. Values that are not
 * valid IPs are discarded. Without a trusted proxy `x-forwarded-for` can be
 * spoofed, so rate limiting must always run behind the platform proxy.
 */
export function getClientIp(headers: Headers, options: ClientIpOptions = {}): string {
  if (options.behindCloudflare === true) {
    const cfConnectingIp = headers.get('cf-connecting-ip');
    if (cfConnectingIp !== null) {
      const parsed = validIp(cfConnectingIp);
      if (parsed !== null) return parsed;
    }
  }

  const vercelForwardedFor = headers.get('x-vercel-forwarded-for');
  if (vercelForwardedFor !== null) {
    const parsed = validIp(firstForwarded(vercelForwardedFor));
    if (parsed !== null) return parsed;
  }

  const forwarded = headers.get('x-forwarded-for');
  if (forwarded !== null) {
    const parsed = validIp(firstForwarded(forwarded));
    if (parsed !== null) return parsed;
  }

  const realIp = headers.get('x-real-ip');
  if (realIp !== null) {
    const parsed = validIp(realIp);
    if (parsed !== null) return parsed;
  }

  return 'unknown';
}

/** sha256(salt + ip), truncated. The raw IP is never stored (OP-5, M4). */
export function hashIp(ip: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 64);
}

/**
 * `admin_sessions.userAgent` and `admin_audit.userAgent` are `VarChar(255)`.
 * A malicious or malformed client can send an arbitrarily long `User-Agent`
 * header; persisting it raw would make the write fail (or, with a driver that
 * silently truncates, lose audit data). Every mutation normalizes it first.
 */
export const USER_AGENT_MAX_LENGTH = 255;

/**
 * Truncates a User-Agent to the database column limit. `Array.from` counts
 * Unicode code points (matching PostgreSQL `varchar` semantics) and never
 * splits a surrogate pair, so an astral character at the boundary cannot
 * produce an invalid lone surrogate. `null` stays `null`.
 */
export function truncateUserAgent(value: string | null): string | null {
  if (value === null) return null;
  const codePoints = Array.from(value);
  if (codePoints.length <= USER_AGENT_MAX_LENGTH) return value;
  return codePoints.slice(0, USER_AGENT_MAX_LENGTH).join('');
}

/** Reads and normalizes the `User-Agent` header at the request boundary. */
export function readUserAgent(headers: Headers): string | null {
  return truncateUserAgent(headers.get('user-agent'));
}

/**
 * `return_to` allowlist (SEC-014, Low): internal `/admin...` paths only.
 * Protocol-relative, absolute and script URLs are replaced by `/admin`.
 */
export function validateReturnTo(value: unknown): string {
  if (typeof value !== 'string') return '/admin';
  const candidate = value.trim();
  if (candidate.length === 0) return '/admin';
  if (!candidate.startsWith('/admin')) return '/admin';
  if (candidate.startsWith('//')) return '/admin';
  if (/^(?:https?|javascript|data):/i.test(candidate)) return '/admin';
  if (candidate.includes('\\')) return '/admin';
  return candidate;
}

export type TurnstileDeps = {
  token: string | null;
  ip: string;
  secretKey: string | undefined;
  expectedHostname: string | undefined;
  /** Production is fail-closed; tests and local dev may disable the check. */
  enforce: boolean;
  fetchImpl?: typeof fetch;
};

export type TurnstileResult =
  | { ok: true }
  | { ok: false; reason: 'invalid' | 'unavailable' };

const TURNSTILE_SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const TURNSTILE_TIMEOUT_MS = 5_000;

/**
 * Server-side Turnstile verification (C1). Fail-closed: when enforcement is on
 * and the secret or the expected hostname is missing, or Siteverify is
 * unreachable/times out, the login is refused.
 */
export async function verifyTurnstile(deps: TurnstileDeps): Promise<TurnstileResult> {
  if (!deps.enforce) return { ok: true };
  if (deps.secretKey === undefined || deps.secretKey.length === 0) {
    return { ok: false, reason: 'unavailable' };
  }
  // Production must pin the expected hostname; omitting the comparison would
  // accept a token issued for another site.
  const expectedHostname = deps.expectedHostname;
  if (expectedHostname === undefined || expectedHostname.length === 0) {
    return { ok: false, reason: 'unavailable' };
  }
  if (deps.token === null || deps.token.length === 0) {
    return { ok: false, reason: 'invalid' };
  }

  const body = new URLSearchParams({
    secret: deps.secretKey,
    response: deps.token,
  });
  if (deps.ip.length > 0 && deps.ip !== 'unknown') body.set('remoteip', deps.ip);

  const fetchImpl = deps.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  if (!response.ok) return { ok: false, reason: 'unavailable' };

  let payload: {
    success?: unknown;
    hostname?: unknown;
    action?: unknown;
    'error-codes'?: unknown;
  };
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  if (payload.success !== true) return { ok: false, reason: 'invalid' };
  // The hostname must be present and pinned: omitting the check would accept a
  // token issued for another site.
  if (typeof payload.hostname !== 'string' || payload.hostname.length === 0) {
    return { ok: false, reason: 'invalid' };
  }
  if (payload.hostname.toLowerCase() !== expectedHostname.toLowerCase()) {
    return { ok: false, reason: 'invalid' };
  }
  // L2/C1: the widget declares `action: 'admin-login'`. When Siteverify echoes
  // it, a token minted for another action must not unlock this login. Absent
  // values stay accepted so older/foreign integrations keep working.
  if (payload.action !== undefined && payload.action !== 'admin-login') {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true };
}

export type LoginDeps = {
  store: AdminSessionStore;
  rateLimiter: RateLimitStore;
  secret: string;
  ipHashSalt: string;
  adminUsername: string;
  adminPasswordHash: string;
  turnstile: TurnstileDeps;
  username: string;
  password: string;
  ip: string;
  userAgent: string | null;
  now?: Date;
};

export type LoginResult =
  | {
      ok: true;
      session: CreatedSession;
      rateLimit: RateLimitOutcome;
    }
  | {
      ok: false;
      status: number;
      code: ApiErrorCode;
      message: string;
      retryAfterSeconds?: number;
      rateLimit: RateLimitOutcome;
    };

/**
 * Executes the login with the mandatory order: rate limit -> Turnstile -> bcrypt.
 * The failure response is uniform: the username is never confirmed or denied.
 */
export async function loginAdmin(deps: LoginDeps): Promise<LoginResult> {
  const now = deps.now ?? new Date();
  const ipHash = hashIp(deps.ip, deps.ipHashSalt);
  const key = buildLoginKey(ipHash, deps.username);
  const rateLimit = await deps.rateLimiter.hit(
    key,
    RATE_LIMITS.login.limit,
    RATE_LIMITS.login.windowSeconds,
    now,
  );
  if (!rateLimit.allowed) {
    return {
      ok: false,
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Too many attempts. Try again later.',
      retryAfterSeconds: rateLimit.retryAfterSeconds,
      rateLimit,
    };
  }

  const turnstile = await verifyTurnstile(deps.turnstile);
  if (!turnstile.ok) {
    return turnstile.reason === 'unavailable'
      ? {
          ok: false,
          status: 503,
          code: 'TURNSTILE_UNAVAILABLE',
          message: 'The login verification service is unavailable.',
          retryAfterSeconds: rateLimit.retryAfterSeconds,
          rateLimit,
        }
      : {
          ok: false,
          status: 400,
          code: 'TURNSTILE_FAILED',
          message: 'The login verification failed.',
          retryAfterSeconds: rateLimit.retryAfterSeconds,
          rateLimit,
        };
  }

  const usernameMatches = safeEqual(deps.username, deps.adminUsername);
  // The KDF always runs against the stored hash, so a wrong username costs the
  // same as a wrong password and the response cannot be used for enumeration.
  const passwordMatches = verifyPassword(deps.password, deps.adminPasswordHash);

  if (!usernameMatches || !passwordMatches) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'The username or password is incorrect.',
      rateLimit,
    };
  }

  const session = await createAdminSession({
    store: deps.store,
    secret: deps.secret,
    adminId: deps.adminUsername,
    userAgent: deps.userAgent,
    now,
  });
  return { ok: true, session, rateLimit };
}
