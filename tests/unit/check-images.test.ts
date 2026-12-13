import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  resolveEffectiveMode,
  runCheckImages,
  type CheckLogger,
  type CheckPrisma,
} from '../../scripts/check-images.mjs';
import {
  evaluateSlotBudgets,
  findByteDuplicates,
  findUnreferenced,
  findUnreferencedRoot,
  isPublicPathReferenced,
  isRootFileReferenced,
  type PublicImageFile,
  type RootImageFile,
} from '../../scripts/lib/media-core.mjs';

const ROOT = process.cwd();

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'check-images-'));
}

const created: string[] = [];

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeTempDir(): string {
  const dir = tempDir();
  created.push(dir);
  return dir;
}

function silentLogger(): CheckLogger & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    log: (message: string) => lines.push(message),
    warn: (message: string) => lines.push(message),
    error: (message: string) => lines.push(message),
  };
}

const VALID_ROWS = [
  { slot: 'HERO_DESKTOP', position: 1, refKey: null, bytes: 1000, mimeType: 'image/jpeg' },
  { slot: 'HERO_DESKTOP', position: 2, refKey: null, bytes: 1000, mimeType: 'image/jpeg' },
  { slot: 'HERO_DESKTOP', position: 3, refKey: null, bytes: 1000, mimeType: 'image/jpeg' },
  { slot: 'HERO_DESKTOP', position: 4, refKey: null, bytes: 1000, mimeType: 'image/jpeg' },
  { slot: 'HERO_MOBILE', position: 1, refKey: null, bytes: 1000, mimeType: 'image/jpeg' },
  { slot: 'HERO_MOBILE', position: 2, refKey: null, bytes: 1000, mimeType: 'image/jpeg' },
  { slot: 'HERO_MOBILE', position: 3, refKey: null, bytes: 1000, mimeType: 'image/jpeg' },
  { slot: 'HERO_MOBILE', position: 4, refKey: null, bytes: 1000, mimeType: 'image/jpeg' },
  { slot: 'LOGO', position: 0, refKey: null, bytes: 1000, mimeType: 'image/png' },
  { slot: 'OG_IMAGE', position: 0, refKey: null, bytes: 1000, mimeType: 'image/png' },
  ...['shampoo-purificante', 'shampoo-morado', 'mascarilla-reparadora', 'aceite-argan', 'serum-vitamina-c', 'crema-hidratante'].map(
    (refKey, index) => ({
      slot: 'HIGHLIGHT',
      position: index + 1,
      refKey,
      bytes: 1000,
      mimeType: 'image/jpeg',
    }),
  ),
];

describe('findByteDuplicates', () => {
  it('groups byte-identical files and ignores unique ones', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, 'a.jpg'), 'same');
    writeFileSync(join(dir, 'b.jpg'), 'same');
    writeFileSync(join(dir, 'c.jpg'), 'different');
    const files = ['a.jpg', 'b.jpg', 'c.jpg'].map((name) => ({
      absolute: join(dir, name),
      relative: name,
    }));
    const groups = findByteDuplicates(files);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.map((file) => file.relative).sort()).toEqual(['a.jpg', 'b.jpg']);
  });
});

describe('reference detection', () => {
  it('matches public paths in plain and URL-encoded forms', () => {
    const source = ['const a = "/slides/hero-1.jpg";', 'const b = "%2Fslides%2Fhero-1.jpg";'].join('\n');
    expect(isPublicPathReferenced(source, '/slides/hero-1.jpg')).toBe(true);
    expect(isPublicPathReferenced(source, '/slides/hero-2.jpg')).toBe(false);
  });

  it('does not confuse a root file with a public path substring', () => {
    const source = 'const mobile = "/slides/responsive/hero-1.jpg";';
    expect(isRootFileReferenced(source, 'hero-1.jpg')).toBe(false);
    expect(isRootFileReferenced("'hero-1.jpg'", 'hero-1.jpg')).toBe(true);
    expect(isRootFileReferenced(source, 'responsive/hero-1.jpg')).toBe(false);
  });

  it('finds unreferenced public and root files', () => {
    const publicFiles: PublicImageFile[] = [
      { absolute: '/repo/public/a.jpg', relative: 'public/a.jpg', publicPath: '/a.jpg' },
    ];
    const rootFiles: RootImageFile[] = [{ absolute: '/repo/b.jpg', relative: 'b.jpg' }];
    expect(findUnreferenced(publicFiles, '')).toEqual(publicFiles);
    expect(findUnreferencedRoot(rootFiles, '')).toEqual(rootFiles);
    expect(findUnreferenced(publicFiles, '"/a.jpg"')).toEqual([]);
    expect(findUnreferencedRoot(rootFiles, "'b.jpg'")).toEqual([]);
  });
});

describe('evaluateSlotBudgets', () => {
  it('accepts the canonical 16-assignment layout', () => {
    expect(evaluateSlotBudgets(VALID_ROWS)).toEqual([]);
  });

  it('fails on missing slots, unpaired heroes, unknown slugs and overweight media', () => {
    const failures = evaluateSlotBudgets([
      { slot: 'HERO_DESKTOP', position: 1, refKey: null, bytes: 1000, mimeType: 'image/jpeg' },
      { slot: 'LOGO', position: 0, refKey: null, bytes: 1000, mimeType: 'image/png' },
      { slot: 'HIGHLIGHT', position: 1, refKey: 'unknown-slug', bytes: 1000, mimeType: 'image/jpeg' },
      { slot: 'HIGHLIGHT', position: 1, refKey: 'shampoo-morado', bytes: 1000, mimeType: 'image/jpeg' },
      { slot: 'OG_IMAGE', position: 0, refKey: null, bytes: 10 * 1024 * 1024, mimeType: 'image/png' },
    ]);
    const codes = failures.map((failure) => failure.code);
    expect(codes).toContain('MISSING_SLOT');
    expect(codes).toContain('UNPAIRED_HERO');
    expect(codes).toContain('INVALID_REF_KEY');
    expect(codes).toContain('DUPLICATE_POSITION');
    expect(codes).toContain('OVER_BUDGET');
  });
});

describe('resolveEffectiveMode', () => {
  it('honours the CLI override first', async () => {
    const result = await resolveEffectiveMode({
      env: { HOME_MEDIA_SOURCE: 'db' },
      override: 'local',
    });
    expect(result).toMatchObject({ mode: 'local', source: 'cli' });
  });

  it('reads AppConfig.home_media_source when a database is available', async () => {
    const prisma = {
      appConfig: { findUnique: async () => ({ value: 'db' }) },
    } as unknown as CheckPrisma;
    const result = await resolveEffectiveMode({
      env: { DATABASE_URL: 'postgresql://localhost/db', HOME_MEDIA_SOURCE: 'local' },
      prisma,
    });
    expect(result).toMatchObject({ mode: 'db', source: 'app_config' });
  });

  it('falls back to the environment when AppConfig is unavailable', async () => {
    const prisma = {
      appConfig: { findUnique: async () => ({ value: null }) },
    } as unknown as CheckPrisma;
    const result = await resolveEffectiveMode({
      env: { DATABASE_URL: 'postgresql://localhost/db', HOME_MEDIA_SOURCE: 'local' },
      prisma,
    });
    expect(result.mode).toBe('local');
    expect(result.warning).not.toBeNull();

    const broken = {
      appConfig: {
        findUnique: async () => {
          throw new Error('relation does not exist');
        },
      },
    } as unknown as CheckPrisma;
    const degraded = await resolveEffectiveMode({
      env: { DATABASE_URL: 'postgresql://localhost/db', HOME_MEDIA_SOURCE: 'local' },
      prisma: broken,
    });
    expect(degraded.mode).toBe('local');
    expect(degraded.warning).toMatch(/AppConfig read failed/);
  });
});

describe('runCheckImages (local mode)', () => {
  it('passes on the cleaned repository', async () => {
    const reportPath = join(makeTempDir(), 'report.json');
    const result = await runCheckImages({
      rootDir: ROOT,
      mode: 'local',
      env: {},
      reportPath,
      logger: silentLogger(),
    });
    expect(result.ok).toBe(true);
    expect(result.mode).toBe('local');
    expect(result.failures).toEqual([]);
    expect(result.counts.duplicateGroups).toBe(0);
    expect(result.counts.unreferencedPublic).toBe(0);
    expect(result.counts.unreferencedRoot).toBe(0);
    expect(result.counts.trackedZips).toBe(0);
    expect(result.warnings.some((warning) => warning.includes('assignment/weight gate skipped'))).toBe(true);
  });

  it('fails on an unreferenced public asset and a tracked zip', async () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, 'public'), { recursive: true });
    writeFileSync(join(dir, 'public', 'orphan.jpg'), 'bytes');
    const reportPath = join(dir, 'report.json');
    const result = await runCheckImages({
      rootDir: dir,
      mode: 'local',
      env: {},
      reportPath,
      logger: silentLogger(),
    });
    expect(result.ok).toBe(false);
    expect(result.failures).toContain('unreferenced file in public/: public/orphan.jpg');
  });

  it('detects a real tracked zip archive in a git repository', async () => {
    const dir = makeTempDir();
    execFileSync('git', ['init', '--quiet'], { cwd: dir });
    writeFileSync(join(dir, 'archive.zip'), 'zip-bytes');
    execFileSync('git', ['add', 'archive.zip'], { cwd: dir });

    const result = await runCheckImages({
      rootDir: dir,
      mode: 'local',
      env: {},
      reportPath: join(dir, 'report.json'),
      logger: silentLogger(),
    });
    expect(result.ok).toBe(false);
    expect(result.failures).toContain(
      'tracked archive (*.zip must stay untracked): archive.zip',
    );
    expect(result.counts.trackedZips).toBe(1);
  });

  it('escapes control characters in paths before logging (CWE-117)', async () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, 'public'), { recursive: true });
    const hostileName = 'evil\n[check:images] FAIL injected.jpg';
    writeFileSync(join(dir, 'public', hostileName), 'bytes');

    const log = silentLogger();
    const result = await runCheckImages({
      rootDir: dir,
      mode: 'local',
      env: {},
      reportPath: join(dir, 'report.json'),
      logger: log,
    });
    expect(result.ok).toBe(false);
    const output = log.lines.join('\n');
    expect(output).not.toContain(hostileName);
    expect(output).toContain('evil\\n[check:images] FAIL injected.jpg');
  });
});

describe('runCheckImages (db mode)', () => {
  function dbPrisma(rows: unknown[]): CheckPrisma {
    return {
      appConfig: { findUnique: async () => ({ value: 'db' }) },
      mediaAssignment: { findMany: async () => rows },
    } as unknown as CheckPrisma;
  }

  it('passes with a complete assignment set', async () => {
    const rows = VALID_ROWS.map((row) => ({
      slot: row.slot,
      position: row.position,
      refKey: row.refKey,
      media: { bytes: row.bytes, mimeType: row.mimeType },
    }));
    const result = await runCheckImages({
      rootDir: ROOT,
      mode: 'db',
      prisma: dbPrisma(rows),
      env: { DATABASE_URL: 'postgresql://localhost/db' },
      reportPath: join(makeTempDir(), 'report.json'),
      logger: silentLogger(),
    });
    expect(result.ok).toBe(true);
    expect(result.counts.assignments).toBe(16);
  });

  it('fails when the Home has no assignments', async () => {
    const result = await runCheckImages({
      rootDir: ROOT,
      mode: 'db',
      prisma: dbPrisma([]),
      env: { DATABASE_URL: 'postgresql://localhost/db' },
      reportPath: join(makeTempDir(), 'report.json'),
      logger: silentLogger(),
    });
    expect(result.ok).toBe(false);
    expect(result.failures).toContain(
      'mode=db but the Home has no media assignments; run the backfill.',
    );
  });

  it('fails when db mode has no DATABASE_URL', async () => {
    const result = await runCheckImages({
      rootDir: ROOT,
      mode: 'db',
      prisma: null,
      env: {},
      reportPath: join(makeTempDir(), 'report.json'),
      logger: silentLogger(),
    });
    expect(result.ok).toBe(false);
    expect(result.failures).toContain('mode=db requires DATABASE_URL.');
  });

  it('fails with a clear message when DATABASE_URL is set but Prisma is null', async () => {
    const result = await runCheckImages({
      rootDir: ROOT,
      mode: 'db',
      prisma: null,
      env: { DATABASE_URL: 'postgresql://localhost/db' },
      reportPath: join(makeTempDir(), 'report.json'),
      logger: silentLogger(),
    });
    expect(result.ok).toBe(false);
    expect(result.failures).toContain(
      'mode=db requires a database client (Prisma) even though DATABASE_URL is set.',
    );
    expect(result.failures).not.toContain('mode=db requires DATABASE_URL.');
  });
});
