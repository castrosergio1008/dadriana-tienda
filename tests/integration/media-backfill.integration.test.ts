import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import {
  BACKFILL_ASSETS,
  backfillMediaId,
  runBackfill,
} from '../../prisma/backfill-home-media.mjs';
import {
  HIGHLIGHT_SLUGS,
  InMemoryStorageAdapter,
  evaluateSlotBudgets,
} from '../../scripts/lib/media-core.mjs';
import { applyMediaSchema, resetMediaData } from './helpers/media-admin-harness';

const ENV = { NEXT_PUBLIC_MEDIA_CDN_HOST: 'pub-example.r2.dev' } as Record<
  string,
  string | undefined
>;

let prisma: PrismaClient;
let storage: InMemoryStorageAdapter;

beforeAll(() => {
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  prisma = new PrismaClient();
});

beforeAll(async () => {
  await prisma.$connect();
  await applyMediaSchema(prisma);
});

beforeEach(async () => {
  await resetMediaData(prisma);
  storage = new InMemoryStorageAdapter();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('backfill-home-media (integration)', () => {
  it('uploads the 16 canonical assets and upserts Media + MediaAssignment', async () => {
    const report = await runBackfill({
      prisma,
      storage,
      env: ENV,
      rootDir: process.cwd(),
      assets: BACKFILL_ASSETS,
    });

    expect(report.failed).toBe(0);
    expect(report.uploaded).toBe(16);
    expect(storage.size).toBe(16);

    const media = await prisma.media.findMany();
    expect(media).toHaveLength(16);
    const assignments = await prisma.mediaAssignment.findMany();
    expect(assignments).toHaveLength(16);

    for (const asset of BACKFILL_ASSETS) {
      const row = await prisma.media.findUnique({ where: { id: backfillMediaId(asset) } });
      expect(row, `${asset.file} must be stored`).not.toBeNull();
      expect(row?.storageKey).toBe(`media/${backfillMediaId(asset)}/original.${row?.mimeType === 'image/png' ? 'png' : 'jpg'}`);
      expect(row?.url).toBe(`https://${ENV.NEXT_PUBLIC_MEDIA_CDN_HOST}/${row?.storageKey}`);
      expect(row?.checksum).toMatch(/^[0-9a-f]{64}$/);
    }

    const heroes = await prisma.mediaAssignment.findMany({
      where: { slot: { in: ['HERO_DESKTOP', 'HERO_MOBILE'] } },
      orderBy: { position: 'asc' },
    });
    for (let position = 1; position <= 4; position += 1) {
      const slots = heroes
        .filter((row) => row.position === position)
        .map((row) => row.slot)
        .sort();
      expect(slots, `hero position ${position} must be paired`).toEqual([
        'HERO_DESKTOP',
        'HERO_MOBILE',
      ]);
    }

    const highlights = await prisma.mediaAssignment.findMany({
      where: { slot: 'HIGHLIGHT' },
      orderBy: { position: 'asc' },
    });
    expect(highlights.map((row) => row.refKey)).toEqual([...HIGHLIGHT_SLUGS]);

    const withMedia = await prisma.mediaAssignment.findMany({
      where: { scope: 'HOME' },
      include: { media: true },
    });
    expect(
      evaluateSlotBudgets(
        withMedia.map((row) => ({
          slot: row.slot,
          position: row.position,
          refKey: row.refKey,
          bytes: row.media.bytes,
          mimeType: row.media.mimeType,
        })),
      ),
    ).toEqual([]);
  });

  it('is idempotent: repeating the backfill does not duplicate or drift', async () => {
    await runBackfill({ prisma, storage, env: ENV, rootDir: process.cwd(), assets: BACKFILL_ASSETS });
    const before = await prisma.media.findMany({ orderBy: { id: 'asc' } });
    const beforeAssignments = await prisma.mediaAssignment.findMany({
      orderBy: [{ slot: 'asc' }, { position: 'asc' }],
    });

    await runBackfill({ prisma, storage, env: ENV, rootDir: process.cwd(), assets: BACKFILL_ASSETS });
    const after = await prisma.media.findMany({ orderBy: { id: 'asc' } });
    const afterAssignments = await prisma.mediaAssignment.findMany({
      orderBy: [{ slot: 'asc' }, { position: 'asc' }],
    });

    expect(after).toHaveLength(16);
    expect(afterAssignments).toHaveLength(16);
    expect(storage.size).toBe(16);
    expect(after.map((row) => [row.id, row.storageKey, row.url, row.checksum])).toEqual(
      before.map((row) => [row.id, row.storageKey, row.url, row.checksum]),
    );
    expect(
      afterAssignments.map((row) => [row.mediaId, row.slot, row.position, row.refKey]),
    ).toEqual(
      beforeAssignments.map((row) => [row.mediaId, row.slot, row.position, row.refKey]),
    );
  });

  it('preserves an admin-edited alt on re-run', async () => {
    await runBackfill({ prisma, storage, env: ENV, rootDir: process.cwd(), assets: BACKFILL_ASSETS });

    const heroAsset = BACKFILL_ASSETS.find(
      (asset) => asset.slot === 'HERO_DESKTOP' && asset.position === 1,
    )!;
    const heroMediaId = backfillMediaId(heroAsset);
    const assignment = await prisma.mediaAssignment.findFirst({
      where: { scope: 'HOME', slot: 'HERO_DESKTOP', position: 1 },
    });
    expect(assignment).not.toBeNull();

    await prisma.mediaAssignment.update({
      where: { id: assignment!.id },
      data: { alt: 'Edited assignment alt' },
    });
    await prisma.media.update({
      where: { id: heroMediaId },
      data: { alt: 'Edited media alt' },
    });

    const report = await runBackfill({
      prisma,
      storage,
      env: ENV,
      rootDir: process.cwd(),
      assets: BACKFILL_ASSETS,
    });
    expect(report.failed).toBe(0);

    const afterAssignment = await prisma.mediaAssignment.findUnique({
      where: { id: assignment!.id },
    });
    const afterMedia = await prisma.media.findUnique({ where: { id: heroMediaId } });
    expect(afterAssignment?.alt).toBe('Edited assignment alt');
    expect(afterMedia?.alt).toBe('Edited media alt');
  });

  it('aborts an asset when the slot was reassigned to another media', async () => {
    await runBackfill({ prisma, storage, env: ENV, rootDir: process.cwd(), assets: BACKFILL_ASSETS });

    const heroAsset = BACKFILL_ASSETS.find(
      (asset) => asset.slot === 'HERO_DESKTOP' && asset.position === 1,
    )!;
    const deterministicId = backfillMediaId(heroAsset);
    const other = await prisma.media.create({
      data: {
        id: '11111111-1111-4111-8111-111111111111',
        storageKey: `media/11111111-1111-4111-8111-111111111111/original.jpg`,
        url: `https://${ENV.NEXT_PUBLIC_MEDIA_CDN_HOST}/media/11111111-1111-4111-8111-111111111111/original.jpg`,
        mimeType: 'image/jpeg',
        width: 100,
        height: 100,
        bytes: 10,
        checksum: 'a'.repeat(64),
      },
    });
    const reassigned = await prisma.mediaAssignment.findFirst({
      where: { scope: 'HOME', slot: 'HERO_DESKTOP', position: 1 },
    });
    await prisma.mediaAssignment.update({
      where: { id: reassigned!.id },
      data: { mediaId: other.id },
    });

    const report = await runBackfill({
      prisma,
      storage,
      env: ENV,
      rootDir: process.cwd(),
      assets: BACKFILL_ASSETS,
    });
    expect(report.failed).toBe(1);
    expect(report.failures[0]?.code).toBe('BACKFILL_CONFLICT');

    const assignment = await prisma.mediaAssignment.findFirst({
      where: { scope: 'HOME', slot: 'HERO_DESKTOP', position: 1 },
    });
    expect(assignment?.mediaId).toBe(other.id);
    // The deterministic object is still referenced by its own media row.
    await expect(prisma.media.findUnique({ where: { id: deterministicId } })).resolves.not.toBeNull();
  });
});
