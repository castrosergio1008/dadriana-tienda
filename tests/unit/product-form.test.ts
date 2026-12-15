import { describe, expect, it } from 'vitest';

import type { GalleryItemDto, MediaItem, ProductDto } from '../../lib/admin-api';
import {
  addGalleryItem,
  buildGalleryPayload,
  buildProductPatchBody,
  galleryMediaIdSet,
  moveGalleryItem,
  productFormStateFromDto,
  removeGalleryItem,
  updateGalleryAlt,
  validateProductForm,
  type ProductFormState,
} from '../../lib/product-form';

function product(overrides: Partial<ProductDto> = {}): ProductDto {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'crema-facial',
    name: 'Crema Facial',
    brand: "D'Adriana",
    shortDescription: null,
    description: 'Descripción',
    howToUse: null,
    ingredients: null,
    priceLabel: '$ 45.000',
    available: true,
    published: false,
    seoTitle: null,
    seoDescription: null,
    gallery: [],
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
    ...overrides,
  };
}

function media(overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    url: 'https://pub-example.r2.dev/media/22222222-2222-4222-8222-222222222222/original.jpg',
    mimeType: 'image/jpeg',
    width: 800,
    height: 600,
    bytes: 20_000,
    checksum: 'b'.repeat(64),
    alt: 'Imagen uno',
    assignment: null,
    assignments: [],
    ...overrides,
  };
}

function galleryItem(overrides: Partial<GalleryItemDto> = {}): GalleryItemDto {
  return {
    mediaId: '33333333-3333-4333-8333-333333333333',
    url: 'https://pub-example.r2.dev/media/33333333-3333-4333-8333-333333333333/original.jpg',
    position: 1,
    alt: null,
    mimeType: 'image/jpeg',
    width: 800,
    height: 600,
    bytes: 20_000,
    ...overrides,
  };
}

function form(overrides: Partial<ProductFormState> = {}): ProductFormState {
  return {
    name: 'Crema Facial',
    brand: "D'Adriana",
    slug: 'crema-facial',
    shortDescription: '',
    description: 'Descripción',
    howToUse: '',
    ingredients: '',
    priceLabel: '$ 45.000',
    available: true,
    published: false,
    seoTitle: '',
    seoDescription: '',
    ...overrides,
  };
}

describe('productFormStateFromDto', () => {
  it('maps the DTO and turns null text into empty strings', () => {
    const state = productFormStateFromDto(product({ published: true }));
    expect(state).toEqual({
      name: 'Crema Facial',
      brand: "D'Adriana",
      slug: 'crema-facial',
      shortDescription: '',
      description: 'Descripción',
      howToUse: '',
      ingredients: '',
      priceLabel: '$ 45.000',
      available: true,
      published: true,
      seoTitle: '',
      seoDescription: '',
    });
  });
});

describe('buildProductPatchBody', () => {
  it('includes the slug only when requested', () => {
    const withSlug = buildProductPatchBody(form({ slug: 'nuevo-slug' }), { includeSlug: true });
    expect(withSlug.slug).toBe('nuevo-slug');

    const withoutSlug = buildProductPatchBody(form({ slug: 'nuevo-slug' }), {
      includeSlug: false,
    });
    expect(withoutSlug.slug).toBeUndefined();
  });

  it('converts blank optional text to null and trims values', () => {
    const body = buildProductPatchBody(
      form({ name: '  Crema  ', priceLabel: '   ', description: '  Texto  ' }),
      { includeSlug: false },
    );
    expect(body.name).toBe('Crema');
    expect(body.priceLabel).toBeNull();
    expect(body.description).toBe('Texto');
    expect(body.shortDescription).toBeNull();
  });
});

describe('validateProductForm', () => {
  it('requires name, brand and slug with Spanish copy', () => {
    expect(validateProductForm(form({ name: '  ' }))).toBe('El nombre es obligatorio.');
    expect(validateProductForm(form({ brand: '' }))).toBe('La marca es obligatoria.');
    expect(validateProductForm(form({ slug: '' }))).toBe('El slug es obligatorio.');
    expect(validateProductForm(form())).toBeNull();
  });
});

describe('gallery ordering', () => {
  it('adds a library item and refuses duplicates', () => {
    const first = addGalleryItem([], media());
    expect(first).toHaveLength(1);
    expect(first[0]?.position).toBe(1);
    expect(first[0]?.url).toContain('22222222');

    const duplicate = addGalleryItem(first, media());
    expect(duplicate).toHaveLength(1);
  });

  it('removes an item and renumbers positions', () => {
    const items = [
      galleryItem({ mediaId: 'a', position: 1 }),
      galleryItem({ mediaId: 'b', position: 2 }),
      galleryItem({ mediaId: 'c', position: 3 }),
    ];
    const remaining = removeGalleryItem(items, 'b');
    expect(remaining.map((item) => item.mediaId)).toEqual(['a', 'c']);
    expect(remaining.map((item) => item.position)).toEqual([1, 2]);
  });

  it('moves items and clamps at the edges', () => {
    const items = [
      galleryItem({ mediaId: 'a', position: 1 }),
      galleryItem({ mediaId: 'b', position: 2 }),
      galleryItem({ mediaId: 'c', position: 3 }),
    ];
    const down = moveGalleryItem(items, 0, 1);
    expect(down.map((item) => item.mediaId)).toEqual(['b', 'a', 'c']);
    expect(down.map((item) => item.position)).toEqual([1, 2, 3]);

    expect(moveGalleryItem(items, 0, -1).map((item) => item.mediaId)).toEqual(['a', 'b', 'c']);
    expect(moveGalleryItem(items, 2, 1).map((item) => item.mediaId)).toEqual(['a', 'b', 'c']);
  });

  it('updates alt per item and builds the replacement payload', () => {
    const items = [
      galleryItem({ mediaId: 'a', position: 1 }),
      galleryItem({ mediaId: 'b', position: 2 }),
    ];
    const updated = updateGalleryAlt(items, 'a', 'Primera imagen');
    expect(updated[0]?.alt).toBe('Primera imagen');
    expect(updated[1]?.alt).toBeNull();

    expect(buildGalleryPayload(updated)).toEqual({
      items: [
        { mediaId: 'a', alt: 'Primera imagen' },
        { mediaId: 'b', alt: null },
      ],
    });
  });

  it('exposes the used media ids', () => {
    const ids = galleryMediaIdSet([galleryItem({ mediaId: 'a' }), galleryItem({ mediaId: 'b' })]);
    expect(ids.has('a')).toBe(true);
    expect(ids.has('c')).toBe(false);
  });
});
