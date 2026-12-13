import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { generateHomeMetadata } from '@/lib/home-metadata';
import {
  applyMediaSchema,
  installTestRuntime,
  resetMediaData,
} from './helpers/media-admin-harness';

// DD-MEDIA-01 section 4.7.1: the Home metadata must follow the effective
// source. The env default is `local`; the `AppConfig.home_media_source`
// override is resolved at request time, never during the build.

let prisma: PrismaClient;

const heroId = randomUUID();
const ogId = randomUUID();
const heroPath = '/slides/hero-1.jpg';
const ogUrl = `https://pub-example.r2.dev/media/${ogId}/original.png`;

async function createHero(): Promise<void> {
  await prisma.media.create({
    data: {
      id: heroId,
      storageKey: `media/${heroId}/original.jpg`,
      url: heroPath,
      mimeType: 'image/jpeg',
      width: 1920,
      height: 1080,
      bytes: 1000,
      alt: 'Hero db',
      checksum: heroId.replace(/-/g, ''),
    },
  });
  await prisma.mediaAssignment.createMany({
    data: [
      { mediaId: heroId, scope: 'HOME', slot: 'HERO_DESKTOP', position: 1, alt: 'Hero db' },
      { mediaId: heroId, scope: 'HOME', slot: 'HERO_MOBILE', position: 1, alt: 'Hero db' },
    ],
  });
}

async function createOg(): Promise<void> {
  await prisma.media.create({
    data: {
      id: ogId,
      storageKey: `media/${ogId}/original.png`,
      url: ogUrl,
      mimeType: 'image/png',
      width: 1200,
      height: 630,
      bytes: 3000,
      alt: 'OG db',
      checksum: ogId.replace(/-/g, ''),
    },
  });
  await prisma.mediaAssignment.create({
    data: { mediaId: ogId, scope: 'HOME', slot: 'OG_IMAGE', position: 0, alt: 'OG db' },
  });
}

async function setSource(value: 'local' | 'db' | null): Promise<void> {
  if (value === null) {
    await prisma.appConfig
      .delete({ where: { key: 'home_media_source' } })
      .catch(() => undefined);
    return;
  }
  await prisma.appConfig.upsert({
    where: { key: 'home_media_source' },
    create: { key: 'home_media_source', value },
    update: { value },
  });
}

beforeAll(() => {
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  prisma = new PrismaClient();
});

beforeAll(async () => {
  await prisma.$connect();
  await applyMediaSchema(prisma);
});

beforeEach(async () => {
  vi.unstubAllEnvs();
  await resetMediaData(prisma);
  await setSource(null);
  installTestRuntime(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('generateHomeMetadata', () => {
  it('follows the AppConfig db override for og:image even when the env default is local', async () => {
    vi.stubEnv('HOME_MEDIA_SOURCE', 'local');
    await createHero();
    await createOg();
    await setSource('db');

    const metadata = await generateHomeMetadata();

    expect(metadata.openGraph).toMatchObject({
      siteName: "D'Adriana Tienda",
      locale: 'es_CO',
      images: [{ url: ogUrl, width: 1200, height: 630, alt: 'OG db' }],
    });
  });

  it('lets AppConfig override an env db default back to local', async () => {
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    await createHero();
    await createOg();
    await setSource('local');

    const metadata = await generateHomeMetadata();

    expect(metadata.openGraph).toMatchObject({
      images: [{ url: '/brand/og-image.png', width: 1200, height: 630 }],
    });
  });

  it('keeps the local OG image when db mode has no OG assignment', async () => {
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    await createHero();
    await setSource('db');

    const metadata = await generateHomeMetadata();

    expect(metadata.openGraph).toMatchObject({
      images: [{ url: '/brand/og-image.png' }],
    });
  });

  it('degrades to the local OG image when db mode has no valid hero pair', async () => {
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    await createOg();
    await setSource('db');

    const metadata = await generateHomeMetadata();

    expect(metadata.openGraph).toMatchObject({
      images: [{ url: '/brand/og-image.png' }],
    });
  });
});
