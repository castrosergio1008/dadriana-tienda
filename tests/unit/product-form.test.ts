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
    instructions: null,
    precautions: null,
    benefits: [],
    size: null,
    skinTypes: [],
    usageTypes: [],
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
    instructions: '',
    precautions: '',
    benefits: [],
    size: '',
    skinTypes: [],
    usageTypes: [],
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
      instructions: '',
      precautions: '',
      benefits: [],
      size: '',
      skinTypes: [],
      usageTypes: [],
      ingredients: '',
      priceLabel: '$ 45.000',
      available: true,
      published: true,
      seoTitle: '',
      seoDescription: '',
      brandId: null,
      brandName: "D'Adriana",
      priceCents: '',
      currency: 'COP',
      taxRateBp: 1900,
      categoryIds: [],
      presentation: '',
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

  it('never sends a manual priceCents nor an empty presentation (DD-CAT-V2 M4/M5)', () => {
    const body = buildProductPatchBody(
      form({
        priceLabel: '$ 99.000',
        priceCents: '9900000',
        presentation: '50ml',
        size: '400 ml',
      }),
      { includeSlug: false },
    );
    expect(body.priceCents).toBeUndefined();
    expect(body.presentation).toBeUndefined();
    expect(body.brandId).toBeUndefined();
    expect(body.brand).toBe("D'Adriana");
    expect(body.priceLabel).toBe('$ 99.000');
    expect(body.size).toBe('400 ml');
  });
});

describe('product sheet fields (DD-CAT-02)', () => {
  it('maps and sends the new fields', () => {
    const dto = product({
      instructions: 'Aplicar de noche',
      precautions: 'Evitar ojos',
      benefits: ['Hidrata', 'Nutre'],
      size: '400 ml',
      skinTypes: ['DRY'],
      usageTypes: ['NIGHTLY'],
    });
    const state = productFormStateFromDto(dto);
    expect(state.instructions).toBe('Aplicar de noche');
    expect(state.precautions).toBe('Evitar ojos');
    expect(state.benefits).toEqual(['Hidrata', 'Nutre']);
    expect(state.size).toBe('400 ml');
    expect(state.skinTypes).toEqual(['DRY']);
    expect(state.usageTypes).toEqual(['NIGHTLY']);

    const body = buildProductPatchBody(
      {
        ...state,
        benefits: [' Hidrata ', '', 'Nutre'],
        size: ' 400 ml ',
      },
      { includeSlug: false },
    );
    expect(body.instructions).toBe('Aplicar de noche');
    expect(body.precautions).toBe('Evitar ojos');
    expect(body.benefits).toEqual(['Hidrata', 'Nutre']);
    expect(body.size).toBe('400 ml');
    expect(body.skinTypes).toEqual(['DRY']);
    expect(body.usageTypes).toEqual(['NIGHTLY']);
  });

  it('validates benefits, presentation and long text with Spanish copy', () => {
    expect(
      validateProductForm(form({ benefits: ['a', 'b', 'c', 'd', 'e', 'f'] })),
    ).toBe('Puedes añadir como máximo 5 beneficios.');
    expect(
      validateProductForm(form({ benefits: ['x'.repeat(141)] })),
    ).toBe('Cada beneficio debe tener 140 caracteres o menos.');
    expect(
      validateProductForm(form({ benefits: ['Hidrata', 'hidrata'] })),
    ).toBe('Los beneficios no pueden repetirse.');
    expect(validateProductForm(form({ size: 'x'.repeat(41) }))).toBe(
      'La presentación debe tener 40 caracteres o menos.',
    );
    expect(
      validateProductForm(form({ instructions: 'x'.repeat(20001) })),
    ).toBe('Las indicaciones de uso son demasiado largas.');
    expect(
      validateProductForm(form({ precautions: 'x'.repeat(20001) })),
    ).toBe('Las precauciones son demasiado largas.');
  });
});

describe('validateProductForm', () => {
  it('requires name, brand and slug with Spanish copy', () => {
    expect(validateProductForm(form({ name: '  ' }))).toBe('El nombre es obligatorio.');
    expect(validateProductForm(form({ brand: '' }))).toBe('La marca es obligatoria.');
    expect(validateProductForm(form({ slug: '' }))).toBe('El slug es obligatorio.');
    expect(validateProductForm(form())).toBeNull();
  });

  it('enforces the same field lengths as the server with Spanish copy', () => {
    expect(validateProductForm(form({ name: 'x'.repeat(201) }))).toBe(
      'El nombre debe tener 200 caracteres o menos.',
    );
    expect(validateProductForm(form({ brand: 'x'.repeat(121) }))).toBe(
      'La marca debe tener 120 caracteres o menos.',
    );
    expect(validateProductForm(form({ priceLabel: 'x'.repeat(61) }))).toBe(
      'El precio debe tener 60 caracteres o menos.',
    );
    expect(validateProductForm(form({ description: 'x'.repeat(20001) }))).toBe(
      'La descripción es demasiado larga.',
    );
    expect(validateProductForm(form({ ingredients: 'x'.repeat(20001) }))).toBe(
      'Los ingredientes son demasiado largos.',
    );
    expect(validateProductForm(form({ seoTitle: 'x'.repeat(201) }))).toBe(
      'El título SEO debe tener 200 caracteres o menos.',
    );
    expect(validateProductForm(form({ seoDescription: 'x'.repeat(401) }))).toBe(
      'La descripción SEO debe tener 400 caracteres o menos.',
    );
  });

  it('accepts values exactly at the server limits', () => {
    expect(
      validateProductForm(
        form({
          name: 'x'.repeat(200),
          brand: 'x'.repeat(120),
          description: 'x'.repeat(20000),
          ingredients: 'x'.repeat(20000),
          seoTitle: 'x'.repeat(200),
          seoDescription: 'x'.repeat(400),
        }),
      ),
    ).toBeNull();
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
