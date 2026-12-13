// F3 / B3.4 — R2 orphan reconciliation (DD-MEDIA-01 section 4.3.3, C2/M7).
//
// `npm run media:reconcile`           # report only
// `npm run media:reconcile -- --delete --yes   # delete object orphans
//
// Object listing uses the OPERATIONAL `R2_API_TOKEN` through the Cloudflare
// REST API. The application token never lists objects and is never read here.
// The script compares the `media/` objects with the `media` rows and reports:
//   - object orphans: objects without a `media` row;
//   - row orphans: `media` rows whose object is missing.
// It also purges expired `admin_sessions` and `rate_limit_events` (C3).
//
// It never prints tokens, keys or endpoints.

import { PrismaClient } from '@prisma/client';

import {
  CloudflareR2RestClient,
  MediaScriptError,
  isMainModule,
  parseFlags,
  readMediaEnv,
  safeErrorType,
  redactSecrets,
  sanitizeLogValue,
} from './lib/media-core.mjs';

/**
 * Pure comparison used by the script and its tests.
 * `objects` are `[{ key }]`; `rows` are `[{ storageKey }]`.
 */
export function computeReconcile({ objects, rows }) {
  const objectKeys = new Set((objects ?? []).map((object) => object.key));
  const rowKeys = new Set((rows ?? []).map((row) => row.storageKey));
  const matched = [...objectKeys].filter((key) => rowKeys.has(key)).sort();
  const objectOrphans = [...objectKeys].filter((key) => !rowKeys.has(key)).sort();
  const rowOrphans = [...rowKeys].filter((key) => !objectKeys.has(key)).sort();
  return { totalObjects: objectKeys.size, totalRows: rowKeys.size, matched, objectOrphans, rowOrphans };
}

/**
 * Validates the operational configuration. Extracted so `main()` can fail with
 * a precise message before building the REST client, and so the rule is unit
 * testable.
 */
export function assertReconcileConfig(config) {
  if (!config.apiToken) {
    throw new MediaScriptError(
      'CLOUDFLARE_NOT_CONFIGURED',
      'R2_API_TOKEN is required: reconciliation uses the operational token, never the app token.',
    );
  }
  if (!config.accountId || !config.bucket) {
    throw new MediaScriptError(
      'CLOUDFLARE_NOT_CONFIGURED',
      'R2_ACCOUNT_ID and R2_BUCKET are required.',
    );
  }
  if (!config.databaseUrl) {
    throw new MediaScriptError('DATABASE_NOT_CONFIGURED', 'DATABASE_URL is required.');
  }
}

/**
 * Runs the reconciliation. `client` and `prisma` are injected for tests;
 * `main()` builds them from the environment.
 */
export async function runReconcile({
  env = process.env,
  prisma,
  client,
  logger = console,
  now = () => new Date(),
  deleteOrphans = false,
  yes = false,
} = {}) {
  const config = readMediaEnv(env);
  assertReconcileConfig(config);

  const objects = await client.listObjects('media/');
  const rows = await prisma.media.findMany({
    select: { id: true, storageKey: true, url: true },
    orderBy: { createdAt: 'asc' },
  });
  const result = computeReconcile({ objects, rows });

  const purgedSessions = await prisma.adminSession.deleteMany({
    where: { expiresAt: { lt: now() } },
  });
  const purgedRateLimits = await prisma.rateLimitEvent.deleteMany({
    where: { windowEnd: { lt: now() } },
  });

  const deleted = [];
  if (deleteOrphans && yes) {
    for (const key of result.objectOrphans) {
      await client.deleteObject(key);
      deleted.push(key);
    }
    result.objectOrphans = [];
  }

  logger.log(
    `[reconcile] objects=${result.totalObjects} rows=${result.totalRows} matched=${result.matched.length} objectOrphans=${result.objectOrphans.length} rowOrphans=${result.rowOrphans.length}`,
  );
  for (const key of result.objectOrphans) {
    logger.error(`[reconcile] object orphan: ${sanitizeLogValue(key)}`);
  }
  for (const key of result.rowOrphans) {
    logger.error(`[reconcile] row orphan: ${sanitizeLogValue(key)}`);
  }
  logger.log(
    `[reconcile] purged sessions=${purgedSessions.count} rate_limits=${purgedRateLimits.count}`,
  );
  if (deleteOrphans && !yes) {
    logger.warn('[reconcile] --delete requires --yes; no object was deleted.');
  }
  if (deleted.length > 0) {
    logger.log(
      `[reconcile] deleted object orphan(s): ${deleted.map((key) => sanitizeLogValue(key)).join(', ')}`,
    );
  }

  const ok = result.objectOrphans.length === 0 && result.rowOrphans.length === 0;
  logger.log(`[reconcile] ${ok ? 'PASS' : 'ORPHANS DETECTED'}`);
  return {
    ok,
    ...result,
    purgedSessions: purgedSessions.count,
    purgedRateLimits: purgedRateLimits.count,
    deleted,
  };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const env = readMediaEnv(process.env);

  // Validate before building the client so the operator gets a precise message
  // instead of the generic constructor error.
  assertReconcileConfig(env);

  const client = new CloudflareR2RestClient({
    accountId: env.accountId,
    bucket: env.bucket,
    apiToken: env.apiToken,
  });
  const prisma = new PrismaClient();
  try {
    const result = await runReconcile({
      env: process.env,
      prisma,
      client,
      deleteOrphans: flags['delete'] === true,
      yes: flags['yes'] === true,
    });
    if (!result.ok) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    // Only our own typed errors carry a static, safe message; unknown errors
    // (e.g. driver failures) may embed connection details, so they are reduced
    // to their code and type.
    const detail = error instanceof MediaScriptError ? ` ${redactSecrets(error.message)}` : '';
    console.error(
      `[reconcile] failed: ${error?.code ?? 'UNKNOWN'}${detail} [${safeErrorType(error)}]`,
    );
    process.exitCode = 1;
  });
}
