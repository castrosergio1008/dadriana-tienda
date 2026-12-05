import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { heroSlides, isLocalSlidePath } from '../../lib/hero-slides';

const ROOT = process.cwd();

const approvedSlides = [
  {
    id: 'slide-01',
    source: 'hero-1.jpg',
    destination: 'public/slides/hero-1.jpg',
    sha256: 'ca3743bd2f71277dacbce8981dcf20a4f6ce1e5e79bc8d0e2b24bcc825065a44',
  },
  {
    id: 'slide-02',
    source: 'hero-2.jpg',
    destination: 'public/slides/hero-2.jpg',
    sha256: 'a82078603a5c67986c6c9004a4aa24c86cd6bce6b60bd8ff22983e3758423376',
  },
  {
    id: 'slide-03',
    source: 'hero-3.jpg',
    destination: 'public/slides/hero-3.jpg',
    sha256: 'fc32bd4f18cf9af382c9acc750570d6767b44b553a408a1db8cda21b70c50bf4',
  },
  {
    id: 'slide-04',
    source: 'hero-4.jpg',
    destination: 'public/slides/hero-4.jpg',
    sha256: 'f2d8c2eb7e07722595ad5e65c5bb7a86325a0585ff1b30c2edbe52bd4337b4e7',
  },
] as const;

function sha256(relativePath: string): string {
  const absolutePath = join(ROOT, relativePath);

  // A missing source or copy fails the test explicitly instead of silently
  // comparing an empty or stale file.
  expect(existsSync(absolutePath), `${relativePath} must exist`).toBe(true);

  return createHash('sha256').update(readFileSync(absolutePath)).digest('hex');
}

describe('hero slides manifest', () => {
  it('exposes exactly four slides with the approved ids and paths', () => {
    expect(heroSlides).toHaveLength(4);
    expect(heroSlides.map((slide) => slide.id)).toEqual([
      'slide-01',
      'slide-02',
      'slide-03',
      'slide-04',
    ]);
    expect(heroSlides.map((slide) => slide.src)).toEqual([
      '/slides/hero-1.jpg',
      '/slides/hero-2.jpg',
      '/slides/hero-3.jpg',
      '/slides/hero-4.jpg',
    ]);
    expect(heroSlides.map((slide) => slide.mobileSrc)).toEqual([
      '/slides/responsive/hero-1.jpg',
      '/slides/responsive/hero-2.jpg',
      '/slides/responsive/hero-3.jpg',
      '/slides/responsive/hero-4.jpg',
    ]);
  });

  it('keeps every slide decorative, local and free of invented fields', () => {
    const bannedFields = ['title', 'name', 'price', 'href', 'claim'] as const;

    for (const slide of heroSlides) {
      expect(slide.alt, `${slide.id} must be decorative`).toBe('');
      expect(isLocalSlidePath(slide.src), `${slide.id} desktop src must be local`).toBe(true);
      expect(isLocalSlidePath(slide.mobileSrc), `${slide.id} mobile src must be local`).toBe(true);
      expect(Object.keys(slide).sort(), `${slide.id} field allowlist`).toEqual([
        'alt',
        'id',
        'mobileSrc',
        'src',
      ]);
      for (const field of bannedFields) {
        expect(Object.hasOwn(slide, field), `${slide.id} must not declare ${field}`).toBe(false);
      }
    }
  });

  it('rejects remote, raw and misplaced paths with the shared allowlist', () => {
    expect(isLocalSlidePath('/slides/hero-1.jpg')).toBe(true);
    expect(isLocalSlidePath('/slides/hero-4.jpg')).toBe(true);
    for (const path of [
      'https://example.com/slides/hero-1.jpg',
      'http://example.com/slides/hero-1.jpg',
      '/Imagenes/475978267_941094554864692_7081155730124177924_n.jpg',
      '/products/crema-hidratante-piel-sensible.jpg',
    ]) {
      expect(isLocalSlidePath(path), `${path} must be rejected`).toBe(false);
    }
  });

  it.each(approvedSlides)(
    '$id matches the approved SHA-256 in the root source and in public/slides/',
    ({ source, destination, sha256: expected }) => {
      expect(sha256(source)).toBe(expected);
      expect(sha256(destination)).toBe(expected);
    },
  );

  it('ships the responsive mobile slide assets', () => {
    const mobile = [
      { id: 'slide-01', path: 'public/slides/responsive/hero-1.jpg', sha256: 'c72c9ad98739edf10f875cb0ec5fc6aaef1c6a9b0f941116cbb287d0e780659e' },
      { id: 'slide-02', path: 'public/slides/responsive/hero-2.jpg', sha256: '0d1272874a89a55c8c42c8f42a0930d259e7eb3225566063a98096552878adb1' },
      { id: 'slide-03', path: 'public/slides/responsive/hero-3.jpg', sha256: '2d274040866f6670c47e9f479733e2ae008cec289a18eba4ef39c8cc683d8194' },
      { id: 'slide-04', path: 'public/slides/responsive/hero-4.jpg', sha256: 'e0c2f0b1ac76d57531e346f614925b9a785d731f691797216a5d706635715f1b' },
    ] as const;
    for (const item of mobile) {
      expect(sha256(item.path), `${item.id} mobile asset`).toBe(item.sha256);
    }
  });
});
