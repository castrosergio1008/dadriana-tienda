import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { ProductDto } from '../../lib/admin-api';
import {
  parseProductPayload,
  parseProductPatchPayload,
  PRODUCT_RULES,
  readOptionalLineId,
  toProductDto,
  toProductPageProduct,
  type ProductRow,
} from '../../lib/product-catalog';
import {
  buildProductPatchBody,
  productFormStateFromDto,
  type ProductFormState,
} from '../../lib/product-form';

const LINE_UUID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_PAYLOAD = { name: 'Crema Facial', brand: 'BellSkin' };

function productRow(overrides: Partial<ProductRow> = {}): ProductRow {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    slug: 'crema-facial',
    name: 'Crema Facial',
    brand: 'BellSkin',
    shortDescription: null,
    description: null,
    instructions: null,
    precautions: null,
    benefits: [],
    size: null,
    skinTypes: [],
    usageTypes: [],
    ingredients: null,
    priceLabel: null,
    available: true,
    published: false,
    seoTitle: null,
    seoDescription: null,
    createdAt: new Date('2026-12-23T00:00:00.000Z'),
    updatedAt: new Date('2026-12-23T00:00:00.000Z'),
    ...overrides,
  };
}

describe('readOptionalLineId (DD-PROD-LINE-01 PL-M1)', () => {
  it('accepts undefined, null and a valid UUID', () => {
    expect(readOptionalLineId(undefined)).toBeNull();
    expect(readOptionalLineId(null)).toBeNull();
    expect(readOptionalLineId(LINE_UUID)).toBe(LINE_UUID);
  });

  it('rejects invalid values with INVALID_PRODUCT on the lineId field', () => {
    for (const value of ['', 'not-a-uuid', 123, {}, [], '11111111-1111-4111-8111-11111111111g']) {
      const result = readOptionalLineId(value);
      expect(result).toBeInstanceOf(Error);
      if (!(result instanceof Error)) continue;
      expect(result.name).toBe('ProductContentError');
      expect((result as { code: string }).code).toBe('INVALID_PRODUCT');
      expect((result as { details?: { field?: string } }).details).toEqual({ field: 'lineId' });
    }
  });
});

describe('lineId in product payloads', () => {
  it('keeps a valid UUID and null on creation', () => {
    const withLine = parseProductPayload({ ...PRODUCT_PAYLOAD, lineId: LINE_UUID });
    expect(withLine).not.toBeInstanceOf(Error);
    if (withLine instanceof Error) return;
    expect(withLine.lineId).toBe(LINE_UUID);

    const unassigned = parseProductPayload({ ...PRODUCT_PAYLOAD, lineId: null });
    expect(unassigned).not.toBeInstanceOf(Error);
    if (unassigned instanceof Error) return;
    expect(unassigned.lineId).toBeNull();
  });

  it('omits lineId when absent from the creation payload', () => {
    const parsed = parseProductPayload(PRODUCT_PAYLOAD);
    expect(parsed).not.toBeInstanceOf(Error);
    if (parsed instanceof Error) return;
    expect('lineId' in parsed).toBe(false);
  });

  it('rejects an invalid lineId on creation', () => {
    const parsed = parseProductPayload({ ...PRODUCT_PAYLOAD, lineId: 'bad-uuid' });
    expect(parsed).toBeInstanceOf(Error);
    if (parsed instanceof Error) {
      expect((parsed as { code: string }).code).toBe('INVALID_PRODUCT');
      expect((parsed as { details?: { field?: string } }).details).toEqual({ field: 'lineId' });
    }
  });

  it('keeps a valid UUID and null on patch, and omits the key when absent', () => {
    const withLine = parseProductPatchPayload({ lineId: LINE_UUID });
    expect(withLine).not.toBeInstanceOf(Error);
    if (withLine instanceof Error) return;
    expect(withLine).toEqual({ lineId: LINE_UUID });

    const unassigned = parseProductPatchPayload({ lineId: null });
    expect(unassigned).not.toBeInstanceOf(Error);
    if (unassigned instanceof Error) return;
    expect(unassigned).toEqual({ lineId: null });

    const absent = parseProductPatchPayload({ name: 'Crema' });
    expect(absent).not.toBeInstanceOf(Error);
    if (absent instanceof Error) return;
    expect('lineId' in absent).toBe(false);
  });

  it('rejects an invalid lineId on patch', () => {
    const parsed = parseProductPatchPayload({ lineId: 'bad-uuid' });
    expect(parsed).toBeInstanceOf(Error);
    if (parsed instanceof Error) {
      expect((parsed as { code: string }).code).toBe('INVALID_PRODUCT');
      expect((parsed as { details?: { field?: string } }).details).toEqual({ field: 'lineId' });
    }
  });

  it('exposes the documented line validation limits in PRODUCT_RULES', () => {
    expect(PRODUCT_RULES.maxLineSlugLength).toBe(140);
    expect(PRODUCT_RULES.maxLineNameLength).toBe(140);
    expect(PRODUCT_RULES.maxLineBannerAltLength).toBe(255);
  });
});

describe('optional line fields in product DTO projections', () => {
  const line = { id: LINE_UUID, slug: 'cremas', name: 'Cremas' };

  it('omits lineId and line when the row does not select them', () => {
    const row = productRow();
    expect('lineId' in toProductDto(row)).toBe(false);
    expect('line' in toProductDto(row)).toBe(false);
    expect('lineId' in toProductPageProduct(row)).toBe(false);
    expect('line' in toProductPageProduct(row)).toBe(false);
  });

  it('emits lineId and line only when present in the row', () => {
    const withLine = productRow({ lineId: LINE_UUID, line });
    expect(toProductDto(withLine).lineId).toBe(LINE_UUID);
    expect(toProductDto(withLine).line).toEqual(line);
    expect(toProductPageProduct(withLine).lineId).toBe(LINE_UUID);
    expect(toProductPageProduct(withLine).line).toEqual(line);

    const unassigned = productRow({ lineId: null, line: null });
    expect(toProductDto(unassigned).lineId).toBeNull();
    expect(toProductDto(unassigned).line).toBeNull();
    expect(toProductPageProduct(unassigned).lineId).toBeNull();
    expect(toProductPageProduct(unassigned).line).toBeNull();
  });
});

describe('lineId in the product admin form contract', () => {
  function legacyDto(): ProductDto {
    return {
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'crema-facial',
      name: 'Crema Facial',
      brand: 'BellSkin',
      shortDescription: null,
      description: null,
      instructions: null,
      precautions: null,
      benefits: [],
      size: null,
      skinTypes: [],
      usageTypes: [],
      ingredients: null,
      priceLabel: null,
      available: true,
      published: false,
      seoTitle: null,
      seoDescription: null,
      gallery: [],
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
    };
  }

  function legacyForm(): ProductFormState {
    return {
      name: 'Crema Facial',
      brand: 'BellSkin',
      slug: 'crema-facial',
      shortDescription: '',
      description: '',
      instructions: '',
      precautions: '',
      benefits: [],
      size: '',
      skinTypes: [],
      usageTypes: [],
      ingredients: '',
      priceLabel: '',
      available: true,
      published: false,
      seoTitle: '',
      seoDescription: '',
    };
  }

  it('omits lineId from form state and patch body by default', () => {
    const state = productFormStateFromDto(legacyDto());
    expect('lineId' in state).toBe(false);
    const body = buildProductPatchBody(state, { includeSlug: false });
    expect('lineId' in body).toBe(false);
  });

  it('propagates a UUID or null (unassign) only when defined', () => {
    const state = productFormStateFromDto({ ...legacyDto(), lineId: LINE_UUID });
    expect(state.lineId).toBe(LINE_UUID);
    expect(buildProductPatchBody(state, { includeSlug: false }).lineId).toBe(LINE_UUID);

    const cleared = productFormStateFromDto({ ...legacyDto(), lineId: null });
    expect(cleared.lineId).toBeNull();
    expect(buildProductPatchBody(cleared, { includeSlug: false }).lineId).toBeNull();

    const explicitNullForm = buildProductPatchBody(
      { ...legacyForm(), lineId: null },
      { includeSlug: false },
    );
    expect(explicitNullForm.lineId).toBeNull();
  });
});
