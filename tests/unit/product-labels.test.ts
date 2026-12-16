import { describe, expect, it } from 'vitest';

import { SKIN_TYPE_VALUES, USAGE_TYPE_VALUES } from '../../lib/admin-api';
import { SKIN_TYPE_LABELS, USAGE_TYPE_LABELS } from '../../lib/product-labels';

// DD-CAT-02: the admin form and the storefront PDP must show the same Spanish
// copy for the controlled skin/usage vocabularies, so a missing or extra key is
// a regression even though the types already make the records exhaustive.

describe('SKIN_TYPE_LABELS', () => {
  it('has exactly one label per controlled skin type', () => {
    expect(Object.keys(SKIN_TYPE_LABELS).sort()).toEqual([...SKIN_TYPE_VALUES].sort());
  });

  it('labels every skin type with trimmed, non-empty Spanish copy', () => {
    for (const value of SKIN_TYPE_VALUES) {
      const label = SKIN_TYPE_LABELS[value];
      expect(label.trim().length).toBeGreaterThan(0);
      expect(label).toBe(label.trim());
    }
  });

  it('keeps the documented Spanish copy', () => {
    expect(SKIN_TYPE_LABELS).toEqual({
      NORMAL: 'Normal',
      DRY: 'Seca',
      OILY: 'Grasa',
      MIXED: 'Mixta',
      SENSITIVE: 'Sensible',
      MATURE: 'Madura',
    });
  });
});

describe('USAGE_TYPE_LABELS', () => {
  it('has exactly one label per controlled usage type', () => {
    expect(Object.keys(USAGE_TYPE_LABELS).sort()).toEqual([...USAGE_TYPE_VALUES].sort());
  });

  it('labels every usage type with trimmed, non-empty Spanish copy', () => {
    for (const value of USAGE_TYPE_VALUES) {
      const label = USAGE_TYPE_LABELS[value];
      expect(label.trim().length).toBeGreaterThan(0);
      expect(label).toBe(label.trim());
    }
  });

  it('keeps the documented Spanish copy', () => {
    expect(USAGE_TYPE_LABELS).toEqual({
      DAILY: 'Diario',
      NIGHTLY: 'Nocturno',
      WEEKLY: 'Semanal',
      AS_NEEDED: 'Cuando sea necesario',
    });
  });
});
