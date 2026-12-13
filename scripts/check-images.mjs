// F3 / B3.2 — Mode-aware image gate (DD-MEDIA-01 section 4.5.3, Qualis H3).
//
// `npm run check:images`
//
// The effective source is resolved from `AppConfig.home_media_source` when a
// database is available (the same authority the storefront uses), falling back
// to `HOME_MEDIA_SOURCE`:
//
//   - local: fails on byte-identical duplicates in `public/`, unreferenced
//     files in `public/` and at the repository root, and tracked `*.zip`.
//     The assignment/weight gate is skipped with a warning.
//   - db:   additionally requires every mandatory Home slot and enforces the
//     per-slot origin budget on `media.bytes`.
//
// Hygiene runs in both modes. The JSON report is written to
// `test-results/check-images.json` (gitignored) so CI can upload it.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { PrismaClient } from '@prisma/client';

import {
  MediaScriptError,
  PROJECT_ROOT,
  collectImageFiles,
  collectSourceText,
  evaluateSlotBudgets,
  findByteDuplicates,
  findUnreferenced,
  findUnreferencedRoot,
  isMainModule,
  listTrackedFiles,
  parseFlags,
  readMediaEnv,
  safeErrorType,
  sanitizeLogValue,
} from './lib/media-core.mjs';

const DEFAULT_REPORT_PATH = path.join(PROJECT_ROOT, 'test-results', 'check-images.json');

/** Resolves the effective media source. Never throws: a DB failure falls back. */
export async function resolveEffectiveMode({ env = process.env, prisma = null, override = null } = {}) {
  if (override === 'local' || override === 'db') {
    return { mode: override, source: 'cli', warning: null };
  }
  if (prisma !== null && env.DATABASE_URL) {
    try {
      const row = await prisma.appConfig.findUnique({
        where: { key: 'home_media_source' },
        select: { value: true },
      });
      if (row?.value === 'db' || row?.value === 'local') {
        return { mode: row.value, source: 'app_config', warning: null };
      }
      return {
        mode: env.HOME_MEDIA_SOURCE === 'db' ? 'db' : 'local',
        source: 'env',
        warning: 'AppConfig.home_media_source is absent or invalid; using HOME_MEDIA_SOURCE.',
      };
    } catch (error) {
      return {
        mode: env.HOME_MEDIA_SOURCE === 'db' ? 'db' : 'local',
        source: 'env',
        warning: `AppConfig read failed (${safeErrorType(error)}); using HOME_MEDIA_SOURCE.`,
      };
    }
  }
  return {
    mode: env.HOME_MEDIA_SOURCE === 'db' ? 'db' : 'local',
    source: 'env',
    warning: null,
  };
}

function describeGroup(group) {
  // Paths reach the log line; keep control characters out of it (CWE-117).
  return group.map((file) => sanitizeLogValue(file.relative)).join(' == ');
}

/**
 * Runs the gate. Returns `{ ok, mode, source, failures, warnings, report }`.
 * `failures`/`warnings` are human-readable strings; the report is the JSON
 * artifact uploaded by CI.
 */
export async function runCheckImages({
  rootDir = PROJECT_ROOT,
  mode = null,
  prisma = null,
  env = process.env,
  logger = console,
  reportPath = DEFAULT_REPORT_PATH,
} = {}) {
  const effective = await resolveEffectiveMode({ env, prisma, override: mode });
  const failures = [];
  const warnings = [];
  if (effective.warning !== null) warnings.push(effective.warning);

  const { publicFiles, rootFiles } = collectImageFiles(rootDir);
  const sourceText = collectSourceText(rootDir);

  // --- hygiene (always) -----------------------------------------------------
  const duplicates = findByteDuplicates(publicFiles);
  for (const group of duplicates) {
    failures.push(`byte-identical duplicates in public/: ${describeGroup(group)}`);
  }

  for (const file of findUnreferenced(publicFiles, sourceText)) {
    failures.push(sanitizeLogValue(`unreferenced file in public/: ${file.relative}`));
  }
  for (const file of findUnreferencedRoot(rootFiles, sourceText)) {
    failures.push(sanitizeLogValue(`unreferenced image at the repository root: ${file.relative}`));
  }
  for (const file of listTrackedFiles(rootDir, '*.zip')) {
    failures.push(sanitizeLogValue(`tracked archive (*.zip must stay untracked): ${file}`));
  }

  // --- slot / weight gate ---------------------------------------------------
  let assignmentCount = 0;
  if (effective.mode === 'db') {
    if (!env.DATABASE_URL) {
      failures.push('mode=db requires DATABASE_URL.');
    } else if (prisma === null) {
      failures.push('mode=db requires a database client (Prisma) even though DATABASE_URL is set.');
    } else {
      try {
        const rows = await prisma.mediaAssignment.findMany({
          where: { scope: 'HOME' },
          include: { media: true },
          orderBy: [{ slot: 'asc' }, { position: 'asc' }],
        });
        assignmentCount = rows.length;
        if (rows.length === 0) {
          failures.push('mode=db but the Home has no media assignments; run the backfill.');
        } else {
          const evaluated = evaluateSlotBudgets(
            rows.map((row) => ({
              slot: row.slot,
              position: row.position,
              refKey: row.refKey,
              bytes: row.media.bytes,
              mimeType: row.media.mimeType,
            })),
          );
          for (const failure of evaluated) {
            failures.push(sanitizeLogValue(`${failure.code}: ${failure.message}`));
          }
        }
      } catch (error) {
        failures.push(`database check failed (${safeErrorType(error)}).`);
      }
    }
  } else {
    warnings.push(
      'assignment/weight gate skipped: the effective source is local (DD-MEDIA-01 section 4.5.3).',
    );
  }

  const report = {
    ok: failures.length === 0,
    mode: effective.mode,
    source: effective.source,
    generatedAt: new Date().toISOString(),
    counts: {
      publicFiles: publicFiles.length,
      rootFiles: rootFiles.length,
      duplicateGroups: duplicates.length,
      unreferencedPublic: findUnreferenced(publicFiles, sourceText).length,
      unreferencedRoot: findUnreferencedRoot(rootFiles, sourceText).length,
      trackedZips: listTrackedFiles(rootDir, '*.zip').length,
      assignments: assignmentCount,
    },
    failures,
    warnings,
  };

  logger.log(`[check:images] mode=${report.mode} source=${report.source}`);
  logger.log(
    `[check:images] public=${report.counts.publicFiles} root=${report.counts.rootFiles} duplicateGroups=${report.counts.duplicateGroups} unreferencedPublic=${report.counts.unreferencedPublic} unreferencedRoot=${report.counts.unreferencedRoot} trackedZips=${report.counts.trackedZips} assignments=${report.counts.assignments}`,
  );
  for (const warning of warnings) logger.warn(`[check:images] WARN ${warning}`);
  for (const failure of failures) logger.error(`[check:images] FAIL ${failure}`);

  try {
    mkdirSync(path.dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    logger.log(`[check:images] report: ${sanitizeLogValue(path.relative(rootDir, reportPath))}`);
  } catch (error) {
    logger.error(`[check:images] could not write the report (${safeErrorType(error)}).`);
  }

  logger.log(`[check:images] ${report.ok ? 'PASS' : 'FAIL'}`);
  return { ok: report.ok, ...report };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const mode = typeof flags.mode === 'string' ? flags.mode : null;
  if (mode !== null && mode !== 'local' && mode !== 'db') {
    throw new MediaScriptError('INVALID_MODE', 'Use --mode=local or --mode=db.');
  }
  const reportPath =
    typeof flags.report === 'string'
      ? path.resolve(process.cwd(), flags.report)
      : DEFAULT_REPORT_PATH;

  const env = readMediaEnv(process.env);
  const prisma = env.databaseUrl ? new PrismaClient() : null;
  try {
    const result = await runCheckImages({
      rootDir: PROJECT_ROOT,
      mode,
      prisma,
      env: process.env,
      reportPath,
    });
    if (!result.ok) process.exitCode = 1;
  } finally {
    if (prisma !== null) await prisma.$disconnect();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(`[check:images] failed: ${error?.code ?? 'UNKNOWN'} [${safeErrorType(error)}]`);
    process.exitCode = 1;
  });
}
