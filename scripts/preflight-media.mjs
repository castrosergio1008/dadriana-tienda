// F3 / B3.3 — Media preflight checklist (DD-MEDIA-01 section 4.3.1, M8).
//
// `npm run media:preflight`
//
// Runs with the client's credentials and prints an evidence checklist:
//   - required variables and delivery-mode consistency;
//   - bucket reachable (HeadBucket) with the app S3 token;
//   - the app token cannot list objects (or a warning when it can);
//   - a write probe (put + head + delete) proves Object Write;
//   - the r2.dev domain is enabled in `origin` mode and disabled in `resized`,
//     both from the API flag and from a real HTTP GET of the canary;
//   - a custom `assets.<domain>` is attached with an active cert;
//   - Cloudflare Image Resizing answers through `/cdn-cgi/image/` with a
//     transformed response (a redirect or the original PNG is never a PASS);
//   - the object is served with the immutable cache/nosniff/inline headers;
//   - `next.config.ts` keeps the CDN host in `img-src`.
//
// It never prints tokens, keys or endpoints. Any FAIL exits non-zero: the admin
// must not be enabled before this checklist is green (M8).

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

import {
  DeleteObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import sharp from 'sharp';

import {
  CloudflareR2RestClient,
  MediaScriptError,
  PROJECT_ROOT,
  createS3Client,
  isMainModule,
  parseFlags,
  parseMediaCdnHost,
  readMediaEnv,
  safeErrorType,
  sanitizeLogValue,
} from './lib/media-core.mjs';

const REQUIRED_VARIABLES = [
  'R2_ENDPOINT',
  'R2_BUCKET',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'NEXT_PUBLIC_MEDIA_CDN_HOST',
];

function isR2DevHost(host) {
  return /\.r2\.dev$/i.test(host);
}

function isAccessDenied(error) {
  const status = error?.$metadata?.httpStatusCode;
  return status === 403 || /accessdenied|forbidden/i.test(String(error?.name ?? ''));
}

/**
 * Runs the checklist. `s3` and `r2` are injected so the unit tests never touch
 * the network; `main()` builds them from the environment.
 */
export async function runPreflight({
  env = process.env,
  s3 = null,
  r2 = null,
  fetchImpl = fetch,
  canaryPng = null,
  logger = console,
  nextConfigPath = path.join(PROJECT_ROOT, 'next.config.ts'),
} = {}) {
  const config = readMediaEnv(env);
  const checks = [];
  const add = (id, title, status, evidence) => checks.push({ id, title, status, evidence });
  const missingOperational = ['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_API_TOKEN'].filter(
    (name) => !env[name],
  );

  // 1. Variables and delivery mode.
  const missing = REQUIRED_VARIABLES.filter((name) => !env[name]);
  add(
    'credentials',
    'Required R2 variables are present',
    missing.length === 0 ? 'pass' : 'fail',
    missing.length === 0 ? REQUIRED_VARIABLES.join(', ') : `missing: ${missing.join(', ')}`,
  );

  // Normalise with the same parser the app uses (lowercase, bare hostname) so a
  // trailing slash or an uppercase host cannot produce a false mismatch.
  const parsedHost = parseMediaCdnHost(String(config.host ?? '').trim().replace(/\/+$/, ''));
  const hostName = parsedHost.ok
    ? parsedHost.hostname
    : String(config.host ?? '').trim().toLowerCase();
  const hostIsR2Dev = isR2DevHost(hostName);
  const modeOk = !(config.deliveryMode === 'resized' && hostIsR2Dev);
  add(
    'delivery-mode',
    'Delivery mode matches the configured host',
    modeOk ? 'pass' : 'fail',
    `mode=${config.deliveryMode} host=${sanitizeLogValue(hostName || '(missing)')}`,
  );

  // 2. Bucket reachable with the app token.
  if (s3 === null) {
    add('bucket', 'Bucket is reachable with the app token', 'skip', 'no S3 client available');
  } else {
    try {
      await s3.send(new HeadBucketCommand({ Bucket: config.bucket }));
      add('bucket', 'Bucket is reachable with the app token', 'pass', `bucket=${sanitizeLogValue(config.bucket)}`);
    } catch (error) {
      add(
        'bucket',
        'Bucket is reachable with the app token',
        'fail',
        `HeadBucket rejected (${safeErrorType(error)})`,
      );
    }
  }

  // 3. Object-listing exposure of the app token. Cloudflare R2 has no per-action
  // IAM: its S3 tokens are limited to four levels and every Object-level one
  // ("Object Read & Write" / "Object Read only") already includes ListObjectsV2
  // (developers.cloudflare.com/r2/api/tokens). The real blast-radius control on
  // R2 is scoping the token to a single bucket, so a successful listing is a
  // documented warning, not a blocking failure. An explicit denial is still a pass.
  if (s3 === null) {
    add('token-scope', 'App token object-listing exposure', 'skip', 'no S3 client available');
  } else {
    try {
      await s3.send(new ListObjectsV2Command({ Bucket: config.bucket, MaxKeys: 1 }));
      add(
        'token-scope',
        'App token object-listing exposure',
        'warn',
        'ListObjectsV2 succeeded: R2 includes listing in every Object-level token; keep the token scoped to this single bucket',
      );
    } catch (error) {
      if (isAccessDenied(error)) {
        add('token-scope', 'App token object-listing exposure', 'pass', 'ListObjectsV2 denied');
      } else {
        add(
          'token-scope',
          'App token object-listing exposure',
          'warn',
          `ListObjectsV2 failed with ${safeErrorType(error)}, not an explicit denial`,
        );
      }
    }
  }

  // 3b. Account-wide-scope probe. `ListBuckets` is an Admin permission in R2, so
  // a successful listing means the token is account-wide. Object-level tokens
  // (even "all buckets") cannot list buckets and are reported as a pass here; the
  // real blast-radius control is creating the token with "Apply to specific
  // buckets only", which this probe cannot distinguish from an all-buckets Object
  // token. Keep that scope check as a documented manual control (acta F4).
  if (s3 === null) {
    add('token-bucket-scope', 'App token is not account-wide (Admin)', 'skip', 'no S3 client available');
  } else {
    try {
      await s3.send(new ListBucketsCommand({}));
      add(
        'token-bucket-scope',
        'App token is not account-wide (Admin)',
        'warn',
        'ListBuckets succeeded: account-wide Admin token; recreate it with "Apply to specific buckets only"',
      );
    } catch (error) {
      if (isAccessDenied(error)) {
        add(
          'token-bucket-scope',
          'App token is not account-wide (Admin)',
          'pass',
          'ListBuckets denied (not an account-wide Admin token)',
        );
      } else {
        add(
          'token-bucket-scope',
          'App token is not account-wide (Admin)',
          'warn',
          `ListBuckets failed with ${safeErrorType(error)}, not an explicit denial`,
        );
      }
    }
  }

  // 4. Write probe: put a canary, read its metadata, delete it. The app upload
  // path (`lib/media-storage.ts`) rejects a PutObject whose response does not
  // echo `ChecksumSHA256`, so the probe must exercise that exact contract: a
  // bucket that ignores the checksum would pass a naive probe and then fail
  // every real upload with STORAGE_FAILED.
  const canaryKey = `media/${randomUUID()}/original.png`;
  const canary = canaryPng ?? (await sharp({
    create: { width: 8, height: 8, channels: 3, background: '#ffffff' },
  }).png().toBuffer());
  const canaryChecksum = createHash('sha256').update(canary).digest('base64');
  let canaryUploaded = false;
  if (s3 === null) {
    add('write-probe', 'Object Write works (put + head + delete)', 'skip', 'no S3 client available');
  } else {
    try {
      const putResult = await s3.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: canaryKey,
          Body: canary,
          ContentType: 'image/png',
          CacheControl: 'public, max-age=31536000, immutable',
          ContentDisposition: 'inline',
          ChecksumSHA256: canaryChecksum,
        }),
      );
      canaryUploaded = true;
      await s3.send(new HeadObjectCommand({ Bucket: config.bucket, Key: canaryKey }));
      if (putResult?.ChecksumSHA256 !== canaryChecksum) {
        add(
          'write-probe',
          'Object Write works (put + head + delete)',
          'fail',
          'R2 did not echo ChecksumSHA256; the app upload path would reject with STORAGE_FAILED',
        );
      } else {
        add('write-probe', 'Object Write works (put + head + delete)', 'pass', `canary=${canaryKey}; checksum=sha256:ok`);
      }
    } catch (error) {
      add(
        'write-probe',
        'Object Write works (put + head + delete)',
        'fail',
        `probe failed (${safeErrorType(error)})`,
      );
    }
  }

  // 5. r2.dev public access follows the delivery mode. This is critical in both
  // modes, so a missing operational token fails instead of skipping.
  let managedDomain = null;
  if (r2 === null) {
    add(
      'r2dev',
      'r2.dev public access matches the delivery mode',
      'fail',
      `missing ${missingOperational.join(', ') || 'operational config'}: the operational token is required to read the managed domain`,
    );
  } else {
    try {
      const managed = await r2.getManagedDomain();
      managedDomain = typeof managed?.domain === 'string' ? managed.domain : null;
      const enabled = managed?.enabled === true;
      const expected = config.deliveryMode === 'origin';
      add(
        'r2dev',
        'r2.dev public access matches the delivery mode',
        enabled === expected ? 'pass' : 'fail',
        `mode=${config.deliveryMode} r2.dev enabled=${String(enabled)} domain=${sanitizeLogValue(managedDomain ?? 'unknown')}`,
      );
    } catch (error) {
      add(
        'r2dev',
        'r2.dev public access matches the delivery mode',
        'fail',
        `managed domain lookup failed (${safeErrorType(error)})`,
      );
    }
  }

  // 5b. The API flag alone is not evidence: the canary must actually be
  // downloadable from the managed r2.dev domain in `origin` mode and must be
  // rejected (4xx) in `resized` mode. A redirect is never a pass.
  if (!canaryUploaded || managedDomain === null) {
    add(
      'r2dev-http',
      'Managed r2.dev domain serves the canary over HTTP',
      'skip',
      'managed domain or canary object is unavailable',
    );
  } else {
    try {
      const url = `https://${managedDomain}/${canaryKey}`;
      const response = await fetchImpl(url, {
        headers: { Accept: 'image/png' },
        redirect: 'manual',
      });
      const expectOrigin = config.deliveryMode === 'origin';
      const ok = expectOrigin
        ? response.status >= 200 && response.status < 300
        : response.status >= 400 && response.status < 500;
      add(
        'r2dev-http',
        'Managed r2.dev domain serves the canary over HTTP',
        ok ? 'pass' : 'fail',
        `mode=${config.deliveryMode} status=${response.status} expected=${expectOrigin ? '2xx' : '4xx'}`,
      );
    } catch (error) {
      add(
        'r2dev-http',
        'Managed r2.dev domain serves the canary over HTTP',
        'fail',
        `request failed (${safeErrorType(error)})`,
      );
    }
  }

  // 6. Custom domain attached with an active certificate.
  if (hostIsR2Dev) {
    add('custom-domain', 'Custom domain attached and secured', 'skip', 'host is an r2.dev domain');
  } else if (r2 === null) {
    add(
      'custom-domain',
      'Custom domain attached and secured',
      'fail',
      `missing ${missingOperational.join(', ') || 'operational config'}: the operational token is required to read custom domains`,
    );
  } else {
    try {
      const domains = await r2.listCustomDomains();
      const match = domains.find((entry) => entry?.domain?.toLowerCase() === hostName);
      if (match === undefined) {
        add(
          'custom-domain',
          'Custom domain attached and secured',
          'fail',
          `${sanitizeLogValue(hostName)} is not attached to bucket ${sanitizeLogValue(config.bucket)}`,
        );
      } else {
        const secured =
          match.enabled === true &&
          match.status?.ownership === 'active' &&
          match.status?.ssl === 'active';
        add(
          'custom-domain',
          'Custom domain attached and secured',
          secured ? 'pass' : 'fail',
          `enabled=${String(match.enabled)} ownership=${match.status?.ownership} ssl=${match.status?.ssl}`,
        );
      }
    } catch (error) {
      add(
        'custom-domain',
        'Custom domain attached and secured',
        'fail',
        `custom domain lookup failed (${safeErrorType(error)})`,
      );
    }
  }

  // 7. Cloudflare Image Resizing answers through /cdn-cgi/image/. Mandatory in
  // `resized` mode; in `origin` mode on an r2.dev host next/image is used instead.
  // `onerror=redirect` is deliberately NOT used: with it, a disabled Resizing
  // service silently falls back to the original PNG and the check would PASS
  // without any transformation. `redirect: 'manual'` keeps any redirect
  // visible, and a PASS requires a 2xx plus real evidence of transformation.
  if (hostIsR2Dev && config.deliveryMode === 'origin') {
    add('image-resizing', 'Cloudflare Image Resizing answers', 'skip', 'origin mode uses next/image');
  } else if (!canaryUploaded) {
    add('image-resizing', 'Cloudflare Image Resizing answers', 'fail', 'canary object is unavailable');
  } else {
    try {
      const url = `${normalizeBase(hostName)}/cdn-cgi/image/width=100,quality=75,format=auto/${canaryKey}`;
      const response = await fetchImpl(url, {
        headers: { Accept: 'image/avif,image/webp' },
        redirect: 'manual',
      });
      const contentType = response.headers.get('content-type') ?? '';
      const transformHeader = ['cf-image', 'cf-cg-image'].some((name) =>
        response.headers.has(name),
      );
      // The canary is a PNG and the Accept header asks for avif/webp, so a
      // transformed response must be avif/webp (or carry a transform header).
      const transformed =
        transformHeader || /^image\/(avif|webp)(?:$|[;,])/i.test(contentType);
      const ok = response.ok && transformed;
      add(
        'image-resizing',
        'Cloudflare Image Resizing answers',
        ok ? 'pass' : 'fail',
        `status=${response.status} content-type=${contentType || 'missing'} transformed=${transformed ? 'yes' : 'no'}`,
      );
    } catch (error) {
      add(
        'image-resizing',
        'Cloudflare Image Resizing answers',
        'fail',
        `request failed (${safeErrorType(error)})`,
      );
    }
  }

  // 8. Cache headers on the stored object. `X-Content-Type-Options` is tracked
  // separately: R2/S3 does not allow setting it on the object, so its absence
  // must not fail this checklist. It has to be added at the custom domain or a
  // Worker (documented pending item).
  if (!canaryUploaded) {
    add('cache-headers', 'Object cache headers', 'fail', 'canary object is unavailable');
    add('nosniff', 'X-Content-Type-Options: nosniff', 'fail', 'canary object is unavailable');
  } else {
    try {
      const url = `${normalizeBase(hostName)}/${canaryKey}`;
      const response = await fetchImpl(url, { headers: { Accept: 'image/png' } });
      const headers = response.headers;
      const cacheControl = headers.get('cache-control') ?? '';
      const nosniff = headers.get('x-content-type-options') ?? '';
      const disposition = headers.get('content-disposition') ?? '';
      const contentType = headers.get('content-type') ?? '';
      const ok =
        response.ok &&
        /max-age=31536000/i.test(cacheControl) &&
        /immutable/i.test(cacheControl) &&
        /inline/i.test(disposition) &&
        contentType.startsWith('image/');
      add(
        'cache-headers',
        'Object cache headers',
        ok ? 'pass' : 'fail',
        `cache-control=${cacheControl || 'missing'} disposition=${disposition || 'missing'} content-type=${contentType || 'missing'}`,
      );
      add(
        'nosniff',
        'X-Content-Type-Options: nosniff',
        /nosniff/i.test(nosniff) ? 'pass' : 'warn',
        /nosniff/i.test(nosniff)
          ? 'header present'
          : 'R2/S3 cannot set X-Content-Type-Options; add it at the custom domain/worker (pending)',
      );
    } catch (error) {
      add('cache-headers', 'Object cache headers', 'fail', `request failed (${safeErrorType(error)})`);
      add('nosniff', 'X-Content-Type-Options: nosniff', 'fail', `request failed (${safeErrorType(error)})`);
    }
  }

  // 9. The CSP keeps the CDN host allowlisted. A missing `next.config.ts` is a
  // conscious warning, not a silent skip: the host cannot be verified, so the
  // operator must restore the config or add the host by hand.
  if (!existsSync(nextConfigPath)) {
    add(
      'csp-host',
      'next.config.ts allowlists the CDN host in img-src',
      'warn',
      'next.config.ts not found: the CDN host cannot be verified in img-src; restore the config or add the host manually',
    );
  } else {
    const source = readFileSync(nextConfigPath, 'utf8');
    // Match the actual directive line, not a commented-out example: a loose
    // whole-file regex can be satisfied by a comment and report a false pass.
    // The CSP derives the host through `mediaImgSource`, so validate that chain
    // (directive -> derived source -> NEXT_PUBLIC_MEDIA_CDN_HOST).
    const codeLines = source.split('\n').filter((line) => !line.trimStart().startsWith('//'));
    const imgSrcLine = codeLines.find((line) => line.includes('img-src'));
    const hostSourceBound = codeLines.some((line) =>
      /parseMediaCdnHost\(.*NEXT_PUBLIC_MEDIA_CDN_HOST/.test(line),
    );
    const ok =
      imgSrcLine !== undefined &&
      (imgSrcLine.includes('mediaImgSource') || imgSrcLine.includes('NEXT_PUBLIC_MEDIA_CDN_HOST')) &&
      hostSourceBound;
    add(
      'csp-host',
      'next.config.ts allowlists the CDN host in img-src',
      ok ? 'pass' : 'fail',
      ok
        ? 'img-src derives the CDN host from NEXT_PUBLIC_MEDIA_CDN_HOST'
        : 'img-src does not reference the CDN host derived from NEXT_PUBLIC_MEDIA_CDN_HOST',
    );
  }

  // Critical checks cannot stay `skip` when the delivery mode makes them
  // mandatory: a skipped critical check must fail the checklist, never PASS.
  const requiredCheckIds = ['r2dev', 'r2dev-http'];
  if (!hostIsR2Dev) requiredCheckIds.push('custom-domain');
  if (config.deliveryMode === 'resized') requiredCheckIds.push('image-resizing');
  for (const id of requiredCheckIds) {
    const check = checks.find((entry) => entry.id === id);
    if (check && check.status === 'skip') {
      check.status = 'fail';
      check.evidence = 'Required check was skipped; the delivery mode makes it mandatory.';
    }
  }

  // Best-effort canary cleanup: never leave an orphan behind.
  if (canaryUploaded && s3 !== null) {
    try {
      await s3.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: canaryKey }));
    } catch {
      // The reconcile script reports leftover objects; a failed cleanup must not
      // fail the whole checklist after the checks already ran.
    }
  }

  const failed = checks.filter((check) => check.status === 'fail').length;
  const warnings = checks.filter((check) => check.status === 'warn').length;
  const passed = checks.filter((check) => check.status === 'pass').length;
  const skipped = checks.filter((check) => check.status === 'skip').length;

  for (const check of checks) {
    logger.log(`[preflight] ${check.status.toUpperCase().padEnd(4)} ${check.id}: ${check.evidence}`);
  }
  logger.log(
    `[preflight] ${passed} passed, ${warnings} warning(s), ${failed} failed, ${skipped} skipped`,
  );
  return { ok: failed === 0, checks, failed, warnings, passed, skipped };
}

function normalizeBase(host) {
  const trimmed = String(host ?? '').trim().replace(/\/+$/, '');
  if (trimmed.length === 0) return '';
  return /^https:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const json = flags['json'] === true;
  const env = readMediaEnv(process.env);

  const s3 = env.accessKeyId ? createS3Client(env) : null;
  const r2 =
    env.accountId && env.bucket && env.apiToken
      ? new CloudflareR2RestClient({
          accountId: env.accountId,
          bucket: env.bucket,
          apiToken: env.apiToken,
        })
      : null;

  const result = await runPreflight({ env: process.env, s3, r2 });
  if (json) console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(`[preflight] failed: ${error?.code ?? 'UNKNOWN'} [${safeErrorType(error)}]`);
    process.exitCode = 1;
  });
}
