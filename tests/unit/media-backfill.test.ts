import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BACKFILL_ASSETS,
  DEFAULT_OG_IMAGE_ALT,
  backfillMediaId,
  printBackfillReport,
  runBackfill,
  type BackfillPrisma,
  type BackfillReport,
} from '../../prisma/backfill-home-media.mjs';
import {
  HIGHLIGHT_SLUGS,
  InMemoryStorageAdapter,
  evaluateSlotBudgets,
  sanitizeImageBuffer,
  sha256Hex,
  uuidV5,
} from '../../scripts/lib/media-core.mjs';

const ROOT = process.cwd();
const HOST = 'pub-example.r2.dev';

const ENV = { NEXT_PUBLIC_MEDIA_CDN_HOST: HOST } as Record<string, string | undefined>;

type MediaUpsertArgs = {
  where: { id: string };
  create: Record<string, unknown>;
  update: Record<string, unknown>;
};
type AssignmentWrite = {
  kind: 'create' | 'update';
  data: Record<string, unknown>;
};

function fakePrisma() {
  const mediaUpserts: MediaUpsertArgs[] = [];
  const assignmentWrites: AssignmentWrite[] = [];
  const media = new Map<string, Record<string, unknown>>();
  const assignments = new Map<string, Record<string, unknown>>();
  const assignmentRows: Array<Record<string, unknown>> = [];
  const assignmentKey = (slot: string, position: number) => `${slot}:${position}`;
  const findAssignment = (slot: string, position: number) =>
    assignments.get(assignmentKey(slot, position)) ?? null;
  const prisma = {
    async $transaction(fn: (tx: unknown) => Promise<unknown>) {
      return fn({
        media: {
          async findUnique({ where }: { where: { id: string } }) {
            return media.get(where.id) ?? null;
          },
          async upsert(args: MediaUpsertArgs) {
            mediaUpserts.push(args);
            const existing = media.get(args.where.id);
            const row = existing
              ? { ...existing, ...args.update }
              : { ...args.create };
            media.set(args.where.id, row);
            return row;
          },
        },
        mediaAssignment: {
          async findFirst({
            where,
          }: {
            where: { slot: string; position: number };
          }) {
            return findAssignment(where.slot, where.position);
          },
          async update({
            where,
            data,
          }: {
            where: { id: string };
            data: Record<string, unknown>;
          }) {
            const row = assignmentRows.find((item) => item.id === where.id) ?? null;
            if (row === null) return null;
            Object.assign(row, data);
            assignmentWrites.push({ kind: 'update', data });
            assignments.set(assignmentKey(String(row.slot), Number(row.position)), row);
            return row;
          },
          async create({ data }: { data: Record<string, unknown> }) {
            const row: Record<string, unknown> = {
              id: `assignment-${assignmentRows.length + 1}`,
              ...data,
            };
            assignmentRows.push(row);
            assignmentWrites.push({ kind: 'create', data });
            assignments.set(assignmentKey(String(row.slot), Number(row.position)), row);
            return row;
          },
        },
      });
    },
  };
  return {
    prisma: prisma as unknown as BackfillPrisma,
    mediaUpserts,
    assignmentWrites,
    media,
    assignments,
  };
}

function assetByFile(file: string) {
  const asset = BACKFILL_ASSETS.find((item) => item.file === file);
  expect(asset, `${file} must be a canonical asset`).toBeDefined();
  return asset!;
}

describe('uuidV5', () => {
  it('is deterministic and keeps the UUIDv5 variant/version bits', () => {
    const first = uuidV5('HERO_DESKTOP:1:');
    const second = uuidV5('HERO_DESKTOP:1:');
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('changes when the logical asset changes', () => {
    expect(backfillMediaId(assetByFile('public/slides/hero-1.jpg'))).not.toBe(
      backfillMediaId(assetByFile('public/slides/hero-2.jpg')),
    );
  });
});

describe('sanitizeImageBuffer', () => {
  it('sanitizes the 96x96 brand logo (the backfill allows small brand sides)', async () => {
    const sanitized = await sanitizeImageBuffer(readFileSync(join(ROOT, 'public/brand/logo.png')));
    expect(sanitized.mimeType).toBe('image/png');
    expect(sanitized.width).toBe(96);
    expect(sanitized.height).toBe(96);
    expect(sanitized.checksum).toBe(sha256Hex(sanitized.buffer));
    expect(sanitized.bytes).toBeLessThan(40 * 1024);
  });

  it('applies the EXIF orientation and strips metadata', async () => {
    const oriented = await sharpCreate(400, 200, 6);
    const sanitized = await sanitizeImageBuffer(oriented);
    expect(sanitized.width).toBe(200);
    expect(sanitized.height).toBe(400);
    expect(await sanitizeImageBuffer(sanitized.buffer)).toMatchObject({
      width: 200,
      height: 400,
    });
  });

  it('rejects markup, oversize and unknown bytes', async () => {
    await expect(sanitizeImageBuffer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_TYPE' });
    await expect(sanitizeImageBuffer(Buffer.alloc(4 * 1024 * 1024 + 1, 1)))
      .rejects.toMatchObject({ code: 'TOO_LARGE' });
    await expect(sanitizeImageBuffer(Buffer.from('not an image at all')))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_TYPE' });
  });
});

describe('canonical asset manifest', () => {
  it('covers the 16 approved assets and stays in sync with the manifests', () => {
    expect(BACKFILL_ASSETS).toHaveLength(16);
    expect(BACKFILL_ASSETS.filter((asset) => asset.slot === 'HERO_DESKTOP')).toHaveLength(4);
    expect(BACKFILL_ASSETS.filter((asset) => asset.slot === 'HERO_MOBILE')).toHaveLength(4);
    expect(BACKFILL_ASSETS.filter((asset) => asset.slot === 'HIGHLIGHT')).toHaveLength(6);
    expect(BACKFILL_ASSETS.filter((asset) => asset.slot === 'LOGO')).toHaveLength(1);
    expect(BACKFILL_ASSETS.filter((asset) => asset.slot === 'OG_IMAGE')).toHaveLength(1);

    const highlights = readFileSync(join(ROOT, 'lib/prototype-highlights.ts'), 'utf8');
    const slugs = [...highlights.matchAll(/slug: '([^']+)'/g)].map((match) => match[1]);
    expect(slugs).toEqual([...HIGHLIGHT_SLUGS]);

    const heroManifest = readFileSync(join(ROOT, 'lib/hero-slides.ts'), 'utf8');
    for (const asset of BACKFILL_ASSETS.filter((item) => item.slot.startsWith('HERO'))) {
      expect(heroManifest).toContain(asset.file.replace('public', ''));
    }

    const homeMedia = readFileSync(join(ROOT, 'lib/home-media.ts'), 'utf8');
    expect(homeMedia).toContain(DEFAULT_OG_IMAGE_ALT);
  });

  it('keeps every canonical asset inside its slot budget', async () => {
    const rows = [];
    for (const asset of BACKFILL_ASSETS) {
      const sanitized = await sanitizeImageBuffer(readFileSync(join(ROOT, asset.file)));
      rows.push({
        slot: asset.slot,
        position: asset.position,
        refKey: asset.refKey ?? null,
        bytes: sanitized.bytes,
        mimeType: sanitized.mimeType,
      });
    }
    expect(evaluateSlotBudgets(rows)).toEqual([]);
  }, 30_000);
});

describe('runBackfill', () => {
  it('uploads 16 sanitized assets and is idempotent', async () => {    const storage = new InMemoryStorageAdapter();
    const fake = fakePrisma();

    const first = await runBackfill({
      prisma: fake.prisma,
      storage,
      env: ENV,
      rootDir: ROOT,
      assets: BACKFILL_ASSETS,
    });
    expect(first.uploaded).toBe(16);
    expect(first.failed).toBe(0);
    expect(storage.size).toBe(16);
    expect(fake.mediaUpserts).toHaveLength(16);
    expect(fake.assignmentWrites).toHaveLength(16);
    expect(fake.assignmentWrites.every((write) => write.kind === 'create')).toBe(true);

    const createdAssignments = fake.assignmentWrites
      .filter((write) => write.kind === 'create')
      .map((write) => write.data);
    const heroDesktop = createdAssignments
      .filter((row) => row.slot === 'HERO_DESKTOP')
      .map((row) => Number(row.position))
      .sort((left, right) => left - right);
    expect(heroDesktop).toEqual([1, 2, 3, 4]);

    const highlights = createdAssignments
      .filter((row) => row.slot === 'HIGHLIGHT')
      .map((row) => row.refKey);
    expect(highlights).toEqual([...HIGHLIGHT_SLUGS]);

    const logo = fake.mediaUpserts
      .map((args) => args.create as { storageKey: string; url: string })
      .find((row) => row.storageKey.endsWith('/original.png'));
    expect(logo?.url).toBe(`https://${HOST}/${logo?.storageKey}`);

    const second = await runBackfill({
      prisma: fake.prisma,
      storage,
      env: ENV,
      rootDir: ROOT,
      assets: BACKFILL_ASSETS,
    });
    expect(second.uploaded).toBe(16);
    expect(second.failed).toBe(0);
    expect(storage.size).toBe(16);
    expect(fake.mediaUpserts).toHaveLength(32);
    expect(fake.assignmentWrites).toHaveLength(32);
    expect(fake.assignmentWrites.filter((write) => write.kind === 'update')).toHaveLength(16);
  }, 60_000);

  it('preserves an admin-edited alt and does not revert it on re-run', async () => {
    const storage = new InMemoryStorageAdapter();
    const fake = fakePrisma();

    await runBackfill({
      prisma: fake.prisma,
      storage,
      env: ENV,
      rootDir: ROOT,
      assets: BACKFILL_ASSETS,
    });

    const hero = BACKFILL_ASSETS.find(
      (asset) => asset.slot === 'HERO_DESKTOP' && asset.position === 1,
    )!;
    const heroMediaId = backfillMediaId(hero);
    (fake.media.get(heroMediaId) as { alt: string }).alt = 'Edited media alt';
    (fake.assignments.get('HERO_DESKTOP:1') as { alt: string }).alt = 'Edited assignment alt';

    const second = await runBackfill({
      prisma: fake.prisma,
      storage,
      env: ENV,
      rootDir: ROOT,
      assets: BACKFILL_ASSETS,
    });

    expect(second.failed).toBe(0);
    expect((fake.media.get(heroMediaId) as { alt: string }).alt).toBe('Edited media alt');
    expect((fake.assignments.get('HERO_DESKTOP:1') as { alt: string }).alt).toBe(
      'Edited assignment alt',
    );
  }, 60_000);

  it('refuses to overwrite an admin reassignment without deleting the object', async () => {
    const storage = new InMemoryStorageAdapter();
    const fake = fakePrisma();
    await runBackfill({
      prisma: fake.prisma,
      storage,
      env: ENV,
      rootDir: ROOT,
      assets: BACKFILL_ASSETS,
    });

    const hero = BACKFILL_ASSETS.find(
      (asset) => asset.slot === 'HERO_DESKTOP' && asset.position === 1,
    )!;
    const deterministicId = backfillMediaId(hero);
    const adminMediaId = '11111111-1111-4111-8111-111111111111';
    fake.media.set(adminMediaId, { alt: null });
    fake.assignments.set('HERO_DESKTOP:1', { mediaId: adminMediaId, refKey: null, alt: null });

    const second = await runBackfill({
      prisma: fake.prisma,
      storage,
      env: ENV,
      rootDir: ROOT,
      assets: BACKFILL_ASSETS,
    });

    expect(second.failed).toBe(1);
    expect(second.failures[0]?.code).toBe('BACKFILL_CONFLICT');
    expect((fake.assignments.get('HERO_DESKTOP:1') as { mediaId: string }).mediaId).toBe(
      adminMediaId,
    );
    expect(storage.has(`media/${deterministicId}/original.jpg`)).toBe(true);
  }, 60_000);

  it('reports a missing asset without storing anything', async () => {
    const storage = new InMemoryStorageAdapter();
    const fake = fakePrisma();
    const report = await runBackfill({
      prisma: fake.prisma,
      storage,
      env: ENV,
      rootDir: ROOT,
      assets: [{ slot: 'LOGO', position: 0, file: 'public/missing.png', alt: null }],
    });
    expect(report.uploaded).toBe(0);
    expect(report.failed).toBe(1);
    expect(report.failures).toHaveLength(1);
    expect(storage.size).toBe(0);
    expect(fake.mediaUpserts).toHaveLength(0);
  });

  it('supports a dry run without storage or database', async () => {
    const report = await runBackfill({
      prisma: null,
      storage: new InMemoryStorageAdapter(),
      env: ENV,
      rootDir: ROOT,
      assets: BACKFILL_ASSETS,
      dryRun: true,
    });
    expect(report.uploaded).toBe(16);
    expect(report.failed).toBe(0);
  }, 30_000);
});

describe('printBackfillReport', () => {
  it('prints per-slot counts without credentials or storage keys', () => {
    const lines: string[] = [];
    const report: BackfillReport = {
      assets: 16,
      uploaded: 16,
      failed: 0,
      bytes: 1234,
      slots: { HERO_DESKTOP: { count: 4, bytes: 500 } },
      failures: [],
    };
    printBackfillReport(report, {
      log: (message) => lines.push(message),
      error: (message) => lines.push(message),
    });
    const output = lines.join('\n');
    expect(output).toContain('HERO_DESKTOP: 4 asset(s)');
    expect(output).not.toContain('R2_SECRET_ACCESS_KEY');
    expect(output).not.toContain('R2_API_TOKEN');
  });
});

// `sharp` is imported lazily so the manifest-sync test does not pay for it when
// only the pure helpers run.
async function sharpCreate(width: number, height: number, orientation: number): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  return sharp({
    create: { width, height, channels: 3, background: '#123456' },
  })
    .jpeg()
    .withMetadata({ orientation })
    .toBuffer();
}
