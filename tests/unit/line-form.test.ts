import { describe, expect, it } from 'vitest';

import type { ProductLineDto } from '../../lib/admin-api';
import {
  buildLineMutationBody,
  emptyLineFormState,
  lineFormStateFromDto,
  validateLineForm,
  type LineFormState,
} from '../../app/admin/(dashboard)/lines/line-form-state';

const BRAND_ID = '11111111-1111-4111-8111-111111111111';

function line(overrides: Partial<ProductLineDto> = {}): ProductLineDto {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    slug: 'cremas',
    name: 'Cremas',
    description: 'Cremas hidratantes',
    banner: {
      url: 'https://pub-example.r2.dev/media/33333333-3333-4333-8333-333333333333/original.jpg',
      alt: 'Banner cremas',
      mediaId: '33333333-3333-4333-8333-333333333333',
      width: 800,
      height: 600,
    },
    mobileBanner: null,
    seoTitle: 'Cremas BellSkin',
    seoDescription: 'Cremas hidratantes y de tratamiento',
    brandId: BRAND_ID,
    isActive: true,
    position: 3,
    productCount: 2,
    createdAt: '2026-12-24T00:00:00.000Z',
    updatedAt: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

function form(overrides: Partial<LineFormState> = {}): LineFormState {
  return { ...emptyLineFormState(), name: 'Cremas', ...overrides };
}

describe('lineFormStateFromDto', () => {
  it('maps the DTO including the resolved banner media id', () => {
    expect(lineFormStateFromDto(line())).toEqual({
      name: 'Cremas',
      slug: 'cremas',
      description: 'Cremas hidratantes',
      bannerMediaId: '33333333-3333-4333-8333-333333333333',
      mobileBannerMediaId: null,
      bannerAlt: 'Banner cremas',
      isActive: true,
      position: '3',
      seoTitle: 'Cremas BellSkin',
      seoDescription: 'Cremas hidratantes y de tratamiento',
      brandId: BRAND_ID,
    });
  });

  it('maps the optional mobile banner media id when present', () => {
    const mobileBanner = {
      url: 'https://pub-example.r2.dev/media/44444444-4444-4444-8444-444444444444/original.jpg',
      alt: 'Banner móvil cremas',
      mediaId: '44444444-4444-4444-8444-444444444444',
      width: 1080,
      height: 1080,
    };
    const state = lineFormStateFromDto(line({ mobileBanner }));
    expect(state.mobileBannerMediaId).toBe(mobileBanner.mediaId);
    const body = buildLineMutationBody(state, 'edit', line({ mobileBanner }));
    expect(body.mobileBannerMediaId).toBe(mobileBanner.mediaId);
  });
});

describe('buildLineMutationBody', () => {
  it('omits a blank slug and brandId on creation so the server proposes/resolves them', () => {
    const body = buildLineMutationBody(form(), 'create');
    expect(body).toEqual({
      name: 'Cremas',
      description: null,
      bannerMediaId: null,
      mobileBannerMediaId: null,
      bannerAlt: null,
      isActive: true,
      position: 0,
      seoTitle: null,
      seoDescription: null,
    });
  });

  it('sends an explicit slug, brandId and banner on creation', () => {
    const mediaId = '33333333-3333-4333-8333-333333333333';
    const body = buildLineMutationBody(
      form({ slug: 'cremas', brandId: BRAND_ID, bannerMediaId: mediaId, bannerAlt: '  Alt  ' }),
      'create',
    );
    expect(body.slug).toBe('cremas');
    expect(body.brandId).toBe(BRAND_ID);
    expect(body.bannerMediaId).toBe(mediaId);
    expect(body.bannerAlt).toBe('Alt');
  });

  it('only sends a changed slug/alt on edit and never sends brandId', () => {
    const original = line();
    const unchanged = buildLineMutationBody(lineFormStateFromDto(original), 'edit', original);
    expect(unchanged.slug).toBeUndefined();
    expect(unchanged.bannerAlt).toBeUndefined();
    expect(unchanged.brandId).toBeUndefined();
    expect(unchanged.position).toBe(3);

    const changed = buildLineMutationBody(
      {
        ...lineFormStateFromDto(original),
        slug: 'cremas-faciales',
        bannerMediaId: null,
        bannerAlt: '',
      },
      'edit',
      original,
    );
    expect(changed.slug).toBe('cremas-faciales');
    expect(changed.bannerMediaId).toBeNull();
    expect(changed.bannerAlt).toBeNull();
  });
});

describe('validateLineForm', () => {
  it('requires the name and validates slug, position and lengths in Spanish', () => {
    expect(validateLineForm(form({ name: '  ' }), 'create')).toBe('El nombre es obligatorio.');
    expect(validateLineForm(form({ name: 'x'.repeat(141) }), 'create')).toBe(
      'El nombre debe tener 140 caracteres o menos.',
    );
    expect(validateLineForm(form({ slug: 'Cremas Faciales' }), 'create')).toContain(
      'El slug solo puede contener',
    );
    expect(validateLineForm(form({ slug: '' }), 'edit')).toBe('El slug es obligatorio.');
    expect(validateLineForm(form({ position: '-1' }), 'create')).toBe(
      'La posición debe ser un número entero entre 0 y 2147483647.',
    );
    expect(validateLineForm(form({ position: '2147483648' }), 'create')).toBe(
      'La posición debe ser un número entero entre 0 y 2147483647.',
    );
    expect(validateLineForm(form({ bannerAlt: 'x'.repeat(256) }), 'create')).toBe(
      'El texto alternativo debe tener 255 caracteres o menos.',
    );
    expect(validateLineForm(form({ seoTitle: 'x'.repeat(201) }), 'create')).toBe(
      'El título SEO debe tener 200 caracteres o menos.',
    );
    expect(validateLineForm(form({ seoDescription: 'x'.repeat(401) }), 'create')).toBe(
      'La descripción SEO debe tener 400 caracteres o menos.',
    );
    expect(validateLineForm(form({ description: 'x'.repeat(20001) }), 'create')).toBe(
      'La descripción es demasiado larga.',
    );
    expect(validateLineForm(form({ brandId: 'no-uuid' }), 'create')).toBe(
      'El identificador de marca no es válido.',
    );
    expect(validateLineForm(form({ brandId: BRAND_ID }), 'create')).toBeNull();
  });
});
