import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import StorefrontLayout from '../../app/(storefront)/layout';
import { ProductGallery } from '../../app/(storefront)/productos/[slug]/ProductGallery';
import type { GalleryItemDto } from '../../lib/admin-api';

type MockedImageProps = React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean };

vi.mock('next/image', () => ({
  default: (props: MockedImageProps) => {
    const htmlProps = { ...props };
    // `priority` is a Next-only prop: a plain <img> must not leak it to the DOM.
    delete htmlProps.priority;
    return React.createElement('img', htmlProps);
  },
}));

vi.mock('@/lib/home-content', () => ({
  loadHomeContent: vi.fn(async () => ({
    hero: {
      headline: 'Tu belleza, nuestra inspiración.',
      primaryCta: { label: 'Ver', href: '/buscar' },
    },
    navigation: [{ label: 'Piel', href: '/piel' }],
    commitments: [],
    whatsappUrl: 'https://wa.me/573001234567',
    socials: [{ label: 'Instagram', url: 'https://instagram.com/dadriana' }],
    storesAvailable: false,
    selections: { masVendidos: [], masReferenciados: [] },
    showPricesInHome: false,
    legalLinks: [{ label: 'Privacidad', href: '/privacidad' }],
  })),
}));

vi.mock('@/lib/home-media', () => ({
  getHomeMedia: vi.fn(async () => ({
    source: 'local',
    logo: { url: '/brand/logo.png', alt: 'Logo de la tienda' },
    ogImage: { url: '/brand/og.png', alt: 'Imagen de apertura', width: 1200, height: 630 },
    heroes: [],
    highlights: [],
    banners: [],
  })),
}));

const readSource = (relativePath: string): string =>
  readFileSync(join(process.cwd(), relativePath), 'utf8');

const pdpSource = readSource('app/(storefront)/productos/[slug]/page.tsx');
const layoutSource = readSource('app/(storefront)/layout.tsx');
const gallerySource = readSource('app/(storefront)/productos/[slug]/ProductGallery.tsx');
const rootLayoutSource = readSource('app/layout.tsx');
const skipLinkSource = readSource('components/SkipLink.tsx');
const productCardSource = readSource('components/ProductCard.tsx');
const addToBagButtonSource = readSource('components/AddToBagButton.tsx');

const storefrontPages = [
  'app/(storefront)/productos/[slug]/page.tsx',
  'app/(storefront)/catalogo/page.tsx',
  'app/(storefront)/buscar/page.tsx',
  'app/(storefront)/piel/page.tsx',
  'app/(storefront)/cabello/page.tsx',
  'app/(storefront)/marcas/page.tsx',
  'app/(storefront)/tiendas/page.tsx',
  'app/(storefront)/privacidad/page.tsx',
];

const adminSources = [
  ['app/admin/(dashboard)/layout.tsx', readSource('app/admin/(dashboard)/layout.tsx')],
  ['app/admin/(dashboard)/AdminShell.tsx', readSource('app/admin/(dashboard)/AdminShell.tsx')],
  ['app/admin/login/page.tsx', readSource('app/admin/login/page.tsx')],
  ['app/admin/login/LoginForm.tsx', readSource('app/admin/login/LoginForm.tsx')],
] as const;

function galleryItem(overrides: Partial<GalleryItemDto> = {}): GalleryItemDto {
  return {
    mediaId: 'media-1',
    url: '/products/ok.jpg',
    position: 1,
    alt: 'Moisterizer Gel verde',
    mimeType: 'image/png',
    width: 288,
    height: 288,
    bytes: 2048,
    ...overrides,
  };
}

function renderGallery(items: readonly GalleryItemDto[], productName = 'Suet Free Moisturizer Gel') {
  return renderToStaticMarkup(React.createElement(ProductGallery, { items, productName }));
}

function countImages(markup: string): number {
  return markup.match(/<img\b/g)?.length ?? 0;
}

describe('source guards (DD-PDP-COLLAGE-SHELL)', () => {
  it('removes only the breadcrumb block from the product page', () => {
    expect(pdpSource).not.toContain('aria-label="Miga de pan"');
    expect(pdpSource).not.toContain('aria-current="page"');
  });

  it('keeps the shared storefront chrome without owning a main landmark', () => {
    expect(existsSync(join(process.cwd(), 'app/(storefront)/layout.tsx'))).toBe(true);
    for (const literal of [
      '<PromoBar />',
      '<SiteHeader',
      '<SiteFooter',
      'home-stage__chrome',
      'aria-hidden="true"',
      '{children}',
    ]) {
      expect(layoutSource, `storefront layout must keep ${literal}`).toContain(literal);
    }
    expect(layoutSource).not.toContain('<main');
  });

  it('keeps the gallery as an auto-playing slider with no manual controls', () => {
    expect(gallerySource).toContain("'use client'");
    for (const literal of [
      'isAllowedImageSource',
      'width={item.width}',
      'height={item.height}',
      'object-contain',
      'priority={index === 0}',
      'key={item.mediaId}',
      'prefers-reduced-motion',
      'AUTO_ADVANCE_MS',
    ]) {
      expect(gallerySource, `gallery must keep ${literal}`).toContain(literal);
    }
    for (const needle of ['<button', 'role="group"', 'onKeyDown']) {
      expect(gallerySource, `gallery must not contain manual control ${needle}`).not.toContain(needle);
    }
  });

  it('keeps benefit items as a clean list without bullet markers', () => {
    const tabsSource = readSource('app/(storefront)/productos/[slug]/ProductInfoTabs.tsx');
    expect(tabsSource).toContain('list-none');
    expect(tabsSource).not.toContain('◆');
  });

  it('isolates admin chrome from the storefront shell', () => {
    for (const [label, source] of adminSources) {
      for (const needle of ['PromoBar', 'SiteHeader', 'SiteFooter']) {
        expect(source, `${label} must not import ${needle}`).not.toContain(needle);
      }
    }
  });

  it('keeps the skip link target and one main landmark per storefront page', () => {
    expect(rootLayoutSource).toContain('<SkipLink />');
    expect(skipLinkSource).toContain("target = '#main'");
    const catalogShellSource = readSource('components/catalog/CatalogShell.tsx');
    for (const page of storefrontPages) {
      const source = readSource(page);
      const providesMain =
        source.includes('id="main"') ||
        (source.includes('CatalogShell') && catalogShellSource.includes('id="main"'));
      expect(providesMain, `${page} must provide id="main"`).toBe(true);
    }
  });
});

describe('AddToBagButton PDP/card integration', () => {
  it('keeps a shared AddToBagButton component with the bag CTA markup', () => {
    expect(existsSync(join(process.cwd(), 'components/AddToBagButton.tsx'))).toBe(true);
    expect(addToBagButtonSource).toContain('Agregar a mi bolsa');
    expect(addToBagButtonSource).toContain('type="button"');
    expect(addToBagButtonSource).toContain('<svg');
    expect(addToBagButtonSource).toContain('M6 8V6a6 6 0 1 1 12 0v2');
    expect(addToBagButtonSource).toContain('M3 8h18l-1 13H4L3 8Z');
  });

  it('reuses AddToBagButton in ProductCard and the PDP with product data', () => {
    expect(productCardSource).toContain("import { AddToBagButton } from '@/components/AddToBagButton';");
    expect(productCardSource).toContain('<AddToBagButton');
    expect(productCardSource).toContain('product={{');
    expect(pdpSource).toContain("import { AddToBagButton } from '@/components/AddToBagButton';");
    expect(pdpSource).toContain('<AddToBagButton');
    expect(pdpSource).toContain('product={{');
  });

  it('renders AddToBagButton after the Uso detail in the PDP', () => {
    const usoIndex = pdpSource.indexOf('Uso:');
    const buttonIndex = pdpSource.indexOf('<AddToBagButton');

    expect(usoIndex).toBeGreaterThan(-1);
    expect(buttonIndex).toBeGreaterThan(-1);
    expect(buttonIndex).toBeGreaterThan(usoIndex);
  });
});

describe('ProductGallery server render', () => {
  it('renders nothing when there are no allowed images', () => {
    expect(renderGallery([])).toBe('');
    expect(renderGallery([galleryItem({ url: 'https://evil.example/x.jpg' })])).toBe('');
  });

  it('renders only allowlisted sources from a mixed list', () => {
    const markup = renderGallery([
      galleryItem({ mediaId: 'allowed', url: '/products/ok.jpg' }),
      galleryItem({ mediaId: 'evil', url: 'https://evil.example/x.jpg' }),
    ]);

    expect(countImages(markup)).toBe(1);
    expect(markup).toContain('src="/products/ok.jpg"');
    expect(markup).not.toContain('evil.example');
  });

  it('keeps intrinsic size, alt and contained rendering for a single image', () => {
    const markup = renderGallery([galleryItem()]);

    expect(countImages(markup)).toBe(1);
    expect(markup).toContain('alt="Moisterizer Gel verde"');
    expect(markup).toContain('width="288"');
    expect(markup).toContain('height="288"');
    expect(markup).toContain('object-contain');
  });

  it('renders all three images with no carousel controls or counter', () => {
    const markup = renderGallery([
      galleryItem({ mediaId: 'a', url: '/products/a.jpg', alt: 'Foto A' }),
      galleryItem({ mediaId: 'b', url: '/products/b.jpg', alt: 'Foto B', position: 2 }),
      galleryItem({ mediaId: 'c', url: '/products/c.jpg', alt: 'Foto C', position: 3 }),
    ]);

    expect(countImages(markup)).toBe(3);
    expect(markup).toContain('alt="Foto A"');
    expect(markup).toContain('alt="Foto B"');
    expect(markup).toContain('alt="Foto C"');
    expect(markup).not.toContain('<button');
    expect(markup).not.toMatch(/1\s*\/\s*3/);
  });

  it('falls back to the product name for blank alt text', () => {
    for (const alt of ['', '   ']) {
      const markup = renderGallery([galleryItem({ alt })], 'Gel hidratante');

      expect(countImages(markup)).toBe(1);
      expect(markup).toContain('alt="Gel hidratante"');
    }
  });
});

describe('StorefrontLayout server render', () => {
  it('wraps page children with promo bar, header and footer but no extra main', async () => {
    const children = React.createElement('main', { id: 'main', tabIndex: -1 }, 'Contenido de la página');
    const markup = renderToStaticMarkup(await StorefrontLayout({ children }));

    expect(markup).toContain('Coordina tu pago por WhatsApp · Envíos a toda Colombia');
    expect(markup).toContain('<header');
    expect(markup).toContain('<footer');
    expect(markup).toContain('home-stage__chrome');
    expect(markup).toContain('>Piel<');
    expect(markup).toContain('<main id="main"');
    expect(markup.match(/<main\b/g) ?? []).toHaveLength(1);
  });
});
