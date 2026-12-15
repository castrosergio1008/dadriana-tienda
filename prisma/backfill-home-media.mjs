// F3 / B3.1 — Backfill of the 16 canonical Home assets into R2 + PostgreSQL.
//
// DD-MEDIA-01 section 4.7.2 (OB-3): 4 desktop heroes, 4 mobile heroes, 6
// highlight cards, the brand logo and the OG image. Every asset is sanitized
// with sharp (orientation applied, EXIF/XMP/IPTC/GPS stripped, sRGB), uploaded
// with `ChecksumSHA256`, and upserted idempotently into `media` +
// `media_assignments` using a deterministic UUIDv5 per logical asset.
//
// The script never prints credentials, endpoints or tokens. Run it with the
// F1/F2 environment (R2_*, NEXT_PUBLIC_MEDIA_CDN_HOST, DATABASE_URL).
//
//   node prisma/backfill-home-media.mjs
//   node prisma/backfill-home-media.mjs --dry-run
//
// `--dry-run` sanitizes and reports without touching R2 or the database.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

import {
  BACKFILL_NAMESPACE_UUID,
  InMemoryStorageAdapter,
  MediaScriptError,
  PROJECT_ROOT,
  buildMediaUrl,
  buildStorageKey,
  createBackfillStorage,
  formatBytes,
  isMainModule,
  parseFlags,
  readMediaEnv,
  safeErrorType,
  sanitizeImageBuffer,
  sha256Base64,
  uuidV5,
} from '../scripts/lib/media-core.mjs';

/** Accessible label of the OG card, mirroring `DEFAULT_OG_IMAGE_ALT`. */
export const DEFAULT_OG_IMAGE_ALT =
  "D'Adriana Tienda: composición tipográfica con el texto «Belleza para tu piel y tu cabello» sobre fondo crema";

/**
 * The 16 canonical assets (OB-3). Order matters for HIGHLIGHT positions: it
 * mirrors `PROTOTYPE_HIGHLIGHTS` in `lib/prototype-highlights.ts`.
 */
export const BACKFILL_ASSETS = [
  { slot: 'HERO_DESKTOP', position: 1, file: 'public/slides/hero-1.jpg', alt: null },
  { slot: 'HERO_DESKTOP', position: 2, file: 'public/slides/hero-2.jpg', alt: null },
  { slot: 'HERO_DESKTOP', position: 3, file: 'public/slides/hero-3.jpg', alt: null },
  { slot: 'HERO_DESKTOP', position: 4, file: 'public/slides/hero-4.jpg', alt: null },
  { slot: 'HERO_MOBILE', position: 1, file: 'public/slides/responsive/hero-1.jpg', alt: null },
  { slot: 'HERO_MOBILE', position: 2, file: 'public/slides/responsive/hero-2.jpg', alt: null },
  { slot: 'HERO_MOBILE', position: 3, file: 'public/slides/responsive/hero-3.jpg', alt: null },
  { slot: 'HERO_MOBILE', position: 4, file: 'public/slides/responsive/hero-4.jpg', alt: null },
  {
    slot: 'HIGHLIGHT',
    position: 1,
    refKey: 'shampoo-purificante',
    file: 'public/products/shampoo-purificante-anticaspa.jpg',
    alt: 'Shampoo Purificante Anticaspa',
  },
  {
    slot: 'HIGHLIGHT',
    position: 2,
    refKey: 'shampoo-morado',
    file: 'public/products/shampoo-morado-anti-amarillo.jpg',
    alt: 'Shampoo Morado Anti-amarillo',
  },
  {
    slot: 'HIGHLIGHT',
    position: 3,
    refKey: 'mascarilla-reparadora',
    file: 'public/products/mascarilla-reparadora-400-ml.jpg',
    alt: 'Mascarilla Reparadora 400 ml',
  },
  {
    slot: 'HIGHLIGHT',
    position: 4,
    refKey: 'aceite-argan',
    file: 'public/products/aceite-capilar-argan.jpg',
    alt: 'Aceite Capilar de Argán',
  },
  {
    slot: 'HIGHLIGHT',
    position: 5,
    refKey: 'serum-vitamina-c',
    file: 'public/products/serum-vitamina-c-30-ml.jpg',
    alt: 'Sérum Vitamina C 30 ml',
  },
  {
    slot: 'HIGHLIGHT',
    position: 6,
    refKey: 'crema-hidratante',
    file: 'public/products/crema-hidratante-piel-sensible.jpg',
    alt: 'Crema Hidratante Piel Sensible',
  },
  {
    slot: 'LOGO',
    position: 0,
    file: 'public/brand/logo.png',
    alt: "D'Adriana Tienda",
  },
  {
    slot: 'OG_IMAGE',
    position: 0,
    file: 'public/brand/og-image.png',
    alt: DEFAULT_OG_IMAGE_ALT,
  },
];

/** Deterministic logical name -> UUIDv5. Same asset, same id, every environment. */
export function backfillMediaId(asset, namespace = BACKFILL_NAMESPACE_UUID) {
  return uuidV5(`${asset.slot}:${asset.position}:${asset.refKey ?? ''}`, namespace);
}

/**
 * Refuses to overwrite an admin-managed assignment. The backfill owns the
 * deterministic mapping; a live slot that points at a different media or
 * `refKey` is content an operator deliberately chose, so re-running the
 * backfill must abort for that asset instead of reverting it.
 */
export function assertNoBackfillConflict(asset, existingAssignment, mediaId) {
  if (existingAssignment?.mediaId && existingAssignment.mediaId !== mediaId) {
    throw new MediaScriptError(
      'BACKFILL_CONFLICT',
      `${asset.slot} ${asset.position} is assigned to a different media; refusing to overwrite it.`,
    );
  }
  if (existingAssignment?.refKey && existingAssignment.refKey !== (asset.refKey ?? null)) {
    throw new MediaScriptError(
      'BACKFILL_CONFLICT',
      `${asset.slot} ${asset.position} has a different refKey; refusing to overwrite it.`,
    );
  }
}

function emptyReport(assetCount) {
  return {
    assets: assetCount,
    uploaded: 0,
    failed: 0,
    bytes: 0,
    slots: {},
    failures: [],
  };
}

function slotSummary(report, slot) {
  const entry = report.slots[slot] ?? { count: 0, bytes: 0, failed: 0 };
  entry.count += 1;
  report.slots[slot] = entry;
}

/**
 * Runs the backfill. `storage` only needs `put`/`delete`; `prisma` is a real
 * client (or a transactional fake in unit tests). Returns a per-slot report.
 */
export async function runBackfill({
  prisma,
  storage,
  env = process.env,
  rootDir = PROJECT_ROOT,
  assets = BACKFILL_ASSETS,
  dryRun = false,
}) {
  const host = env.NEXT_PUBLIC_MEDIA_CDN_HOST;
  if (!host) {
    throw new MediaScriptError(
      'MEDIA_HOST_INVALID',
      'NEXT_PUBLIC_MEDIA_CDN_HOST is required so Media.url can be built.',
    );
  }

  const report = emptyReport(assets.length);

  for (const asset of assets) {
    let storageKey;
    let uploaded = false;
    try {
      const input = readFileSync(path.join(rootDir, asset.file));
      const sanitized = await sanitizeImageBuffer(input);
      const mediaId = backfillMediaId(asset);
      storageKey = buildStorageKey(mediaId, sanitized.extension);
      const url = buildMediaUrl(host, storageKey);
      const checksumSha256 = sha256Base64(sanitized.buffer);

      // Read the live rows and guard before touching storage: a conflict aborts
      // the asset without uploading anything or deleting a live object.
      let existingMedia = null;
      let existingAssignment = null;
      if (!dryRun) {
        const snapshot = await prisma.$transaction(async (tx) => {
          const mediaRow = await tx.media.findUnique({
            where: { id: mediaId },
            select: { alt: true },
          });
          // DD-CAT-01: the compound unique includes a nullable `refKey`, so it
          // cannot be used as an upsert target when refKey is NULL (Prisma
          // requires a non-null value). A filtered read + update/create keeps
          // the same idempotency and works for every Home slot.
          const assignmentRow = await tx.mediaAssignment.findFirst({
            where: {
              scope: 'HOME',
              slot: asset.slot,
              position: asset.position,
              refKey: asset.refKey ?? null,
            },
            select: { mediaId: true, refKey: true, alt: true },
          });
          return { mediaRow, assignmentRow };
        });
        existingMedia = snapshot.mediaRow;
        existingAssignment = snapshot.assignmentRow;
        assertNoBackfillConflict(asset, existingAssignment, mediaId);
      }

      if (!dryRun) {
        await storage.put({
          key: storageKey,
          body: sanitized.buffer,
          contentType: sanitized.mimeType,
          checksumSha256,
        });
        uploaded = true;
      }

      if (!dryRun) {
        // Preserve an edited alt: the manifest only fills an empty value.
        const mediaAlt = existingMedia?.alt ?? asset.alt ?? null;
        await prisma.$transaction(async (tx) => {
          await tx.media.upsert({
            where: { id: mediaId },
            create: {
              id: mediaId,
              storageKey,
              url,
              mimeType: sanitized.mimeType,
              width: sanitized.width,
              height: sanitized.height,
              bytes: sanitized.bytes,
              alt: asset.alt ?? null,
              checksum: sanitized.checksum,
            },
            update: {
              storageKey,
              url,
              mimeType: sanitized.mimeType,
              width: sanitized.width,
              height: sanitized.height,
              bytes: sanitized.bytes,
              alt: mediaAlt,
              checksum: sanitized.checksum,
            },
          });
          const assignmentWhere = {
            scope: 'HOME',
            slot: asset.slot,
            position: asset.position,
            refKey: asset.refKey ?? null,
          };
          // Re-read inside the write transaction: the guard snapshot above is
          // only advisory, and this keeps an admin edit from being overwritten.
          const storedAssignment = await tx.mediaAssignment.findFirst({
            where: assignmentWhere,
            select: { id: true, mediaId: true, refKey: true, alt: true },
          });
          if (storedAssignment !== null) {
            await tx.mediaAssignment.update({
              where: { id: storedAssignment.id },
              data: {
                mediaId: storedAssignment.mediaId,
                refKey: storedAssignment.refKey ?? asset.refKey ?? null,
                alt: storedAssignment.alt ?? asset.alt ?? null,
              },
            });
          } else {
            await tx.mediaAssignment.create({
              data: {
                mediaId,
                scope: 'HOME',
                slot: asset.slot,
                position: asset.position,
                refKey: asset.refKey ?? null,
                alt: asset.alt ?? null,
              },
            });
          }
        });
      }

      report.uploaded += 1;
      report.bytes += sanitized.bytes;
      slotSummary(report, asset.slot);
      report.slots[asset.slot].bytes =
        (report.slots[asset.slot].bytes ?? 0) + sanitized.bytes;
    } catch (error) {
      report.failed += 1;
      report.failures.push({
        asset: asset.file,
        slot: asset.slot,
        position: asset.position,
        code: error?.code ?? 'UNKNOWN',
        errorType: safeErrorType(error),
      });
      if (report.slots[asset.slot] === undefined) {
        report.slots[asset.slot] = { count: 0, bytes: 0, failed: 0 };
      }
      report.slots[asset.slot].failed += 1;
      // Compensation: never leave a stored object without its database row.
      if (uploaded && !dryRun) {
        await storage.delete(storageKey).catch(() => undefined);
      }
    }
  }

  return report;
}

/** Human-readable per-slot report. Contains no credentials or storage keys. */
export function printBackfillReport(report, logger = console) {
  logger.log(
    `[backfill] assets=${report.assets} uploaded=${report.uploaded} failed=${report.failed} sanitized=${formatBytes(report.bytes)}`,
  );
  for (const [slot, entry] of Object.entries(report.slots)) {
    logger.log(
      `[backfill] ${slot}: ${entry.count} asset(s), ${formatBytes(entry.bytes ?? 0)}, failed=${entry.failed ?? 0}`,
    );
  }
  for (const failure of report.failures) {
    logger.error(
      `[backfill] FAIL ${failure.asset} (${failure.slot} ${failure.position}): ${failure.code} [${failure.errorType}]`,
    );
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const dryRun = flags['dry-run'] === true;
  const env = readMediaEnv(process.env);

  if (!env.host) {
    throw new MediaScriptError(
      'MEDIA_HOST_INVALID',
      'NEXT_PUBLIC_MEDIA_CDN_HOST is required (example: pub-<hash>.r2.dev).',
    );
  }
  if (!dryRun && !env.databaseUrl) {
    throw new MediaScriptError(
      'DATABASE_NOT_CONFIGURED',
      'DATABASE_URL is required unless --dry-run is used.',
    );
  }

  const storage = dryRun ? new InMemoryStorageAdapter() : createBackfillStorage(process.env);
  const prisma = dryRun ? null : new PrismaClient();

  try {
    const report = await runBackfill({
      prisma,
      storage,
      env: process.env,
      rootDir: PROJECT_ROOT,
      assets: BACKFILL_ASSETS,
      dryRun,
    });
    printBackfillReport(report);
    if (report.failed > 0) process.exitCode = 1;
  } finally {
    if (prisma !== null) await prisma.$disconnect();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(`[backfill] failed: ${error?.code ?? 'UNKNOWN'} [${safeErrorType(error)}]`);
    process.exitCode = 1;
  });
}
