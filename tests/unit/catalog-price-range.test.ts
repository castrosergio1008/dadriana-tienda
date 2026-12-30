import { describe, expect, it } from 'vitest';

import {
  clampMaxPesos,
  clampMinPesos,
  formatCopPesos,
  getPriceRangeFromSearchParams,
  getPriceSliderDomain,
  priceRangeToPesoFormValues,
  PRICE_SLIDER_STEP_PESOS,
  type PriceSliderDomain,
} from '../../lib/catalog-price-range';
import { filterParamsFromFormData, shouldAutoApplyOnChange } from '../../lib/catalog-plp-shared';

const BOUNDS = { minBoundCents: 100_000, maxBoundCents: 20_000_000 };
const DOMAIN: PriceSliderDomain = { minPesos: 1000, maxPesos: 200_000, step: PRICE_SLIDER_STEP_PESOS };

describe('catalog-price-range', () => {
  it('formats COP pesos with es-CO grouping', () => {
    expect(formatCopPesos(20_000)).toBe('$20.000');
    expect(formatCopPesos(0)).toBe('$0');
    expect(formatCopPesos(1234.6)).toBe('$1.235');
  });

  it('builds an aligned domain from normal bounds', () => {
    expect(getPriceSliderDomain(100_000, 20_000_000)).toEqual(DOMAIN);
    expect(getPriceSliderDomain(123_456, 19_999_999)).toEqual(DOMAIN);
  });

  it('falls back to a usable domain when bounds are null', () => {
    expect(getPriceSliderDomain(null, null)).toEqual({
      minPesos: 0,
      maxPesos: 200_000,
      step: PRICE_SLIDER_STEP_PESOS,
    });
    expect(getPriceSliderDomain(50_000_000, null)).toEqual({
      minPesos: 500_000,
      maxPesos: 700_000,
      step: PRICE_SLIDER_STEP_PESOS,
    });
  });

  it('widens degenerate or inverted bounds to at least 40 steps', () => {
    const equal = getPriceSliderDomain(5_000_000, 5_000_000);
    expect(equal.minPesos).toBe(30_000);
    expect(equal.maxPesos - equal.minPesos).toBe(40 * PRICE_SLIDER_STEP_PESOS);

    const inverted = getPriceSliderDomain(8_000_000, 3_000_000);
    expect(inverted.minPesos).toBe(60_000);
    expect(inverted.maxPesos - inverted.minPesos).toBe(40 * PRICE_SLIDER_STEP_PESOS);
  });

  it('pads narrow catalog price spans so both thumbs have room to move', () => {
    // Real catalog case: products priced between $58.000 and $59.000 COP.
    const narrow = getPriceSliderDomain(5_800_000, 5_900_000);
    expect(narrow.minPesos).toBe(38_000);
    expect(narrow.maxPesos).toBe(79_000);
    expect(narrow.maxPesos - narrow.minPesos).toBeGreaterThanOrEqual(40 * narrow.step);

    const minAfterArrow = clampMinPesos(narrow.minPesos + narrow.step, narrow.maxPesos, narrow);
    expect(minAfterArrow).toBe(39_000);
    const maxAfterArrow = clampMaxPesos(narrow.maxPesos - narrow.step, minAfterArrow, narrow);
    expect(maxAfterArrow).toBe(78_000);
  });

  it('expands the domain to contain out-of-range URL prices', () => {
    const above = getPriceSliderDomain(
      BOUNDS.minBoundCents,
      BOUNDS.maxBoundCents,
      'minPriceCents=30000000',
    );
    expect(above.minPesos).toBe(1000);
    expect(above.maxPesos).toBeGreaterThanOrEqual(300_000);
    expect(getPriceRangeFromSearchParams('minPriceCents=30000000', above).minPesos).toBe(300_000);

    const below = getPriceSliderDomain(
      BOUNDS.minBoundCents,
      BOUNDS.maxBoundCents,
      'maxPriceCents=50000',
    );
    expect(below.minPesos).toBe(0);
    expect(below.maxPesos).toBe(200_000);
    // $500 snaps up to the 1-step grid so native thumb, label and state match.
    expect(getPriceRangeFromSearchParams('maxPriceCents=50000', below).maxPesos).toBe(1_000);
  });

  it('snaps off-grid URL pesos to step and never produces negative domain bounds', () => {
    // 2.042.000 cents = 20.420 pesos -> snaps to 20.000 on the 1.000 step grid.
    expect(getPriceRangeFromSearchParams('minPriceCents=2042000', DOMAIN)).toEqual({
      minPesos: 20_000,
      maxPesos: 200_000,
    });

    const tinyMax = getPriceSliderDomain(100_000, 20_000_000, 'maxPriceCents=10000');
    expect(tinyMax.minPesos).toBe(0);
    expect(tinyMax.minPesos % tinyMax.step).toBe(0);
  });

  it('reads full range from an empty URL and exact pesos from price params', () => {
    expect(getPriceRangeFromSearchParams('', DOMAIN)).toEqual({
      minPesos: 1000,
      maxPesos: 200_000,
    });
    expect(
      getPriceRangeFromSearchParams('minPriceCents=2000000&maxPriceCents=8000000', DOMAIN),
    ).toEqual({ minPesos: 20_000, maxPesos: 80_000 });
    expect(getPriceRangeFromSearchParams('minPriceCents=junk&maxPriceCents=-100', DOMAIN)).toEqual({
      minPesos: 1000,
      maxPesos: 200_000,
    });
  });

  it('keeps at least one step of separation for overlapping or extreme URL prices', () => {
    const overlapping = getPriceRangeFromSearchParams(
      'minPriceCents=15000000&maxPriceCents=5000000',
      DOMAIN,
    );
    expect(overlapping.maxPesos - overlapping.minPesos).toBeGreaterThanOrEqual(DOMAIN.step);
    expect(overlapping.maxPesos).toBeLessThanOrEqual(DOMAIN.maxPesos);

    const nearTop = getPriceRangeFromSearchParams('minPriceCents=19999000', DOMAIN);
    expect(nearTop).toEqual({ minPesos: 199_000, maxPesos: 200_000 });
  });

  it('clamps thumbs onto the step grid without crossing', () => {
    expect(clampMinPesos(12_400, 100_000, DOMAIN)).toBe(12_000);
    expect(clampMinPesos(12_600, 100_000, DOMAIN)).toBe(13_000);
    expect(clampMinPesos(150_000, 100_000, DOMAIN)).toBe(99_000);
    expect(clampMinPesos(-5_000, 100_000, DOMAIN)).toBe(1000);

    expect(clampMaxPesos(9_900, 20_000, DOMAIN)).toBe(21_000);
    expect(clampMaxPesos(19_900, 20_000, DOMAIN)).toBe(21_000);
    expect(clampMaxPesos(300_000, 20_000, DOMAIN)).toBe(200_000);
  });

  it('omits boundary prices and emits active prices through the URL contract', () => {
    const boundary = priceRangeToPesoFormValues({ minPesos: 1000, maxPesos: 200_000 }, DOMAIN, BOUNDS);
    expect(boundary).toEqual({ minPricePesos: '', maxPricePesos: '' });
    const boundaryData = new FormData();
    boundaryData.set('minPricePesos', boundary.minPricePesos);
    boundaryData.set('maxPricePesos', boundary.maxPricePesos);
    expect(filterParamsFromFormData(boundaryData).toString()).toBe('');

    const active = priceRangeToPesoFormValues({ minPesos: 20_000, maxPesos: 80_000 }, DOMAIN, BOUNDS);
    expect(active).toEqual({ minPricePesos: '20000', maxPricePesos: '80000' });
    const activeData = new FormData();
    activeData.set('minPricePesos', active.minPricePesos);
    activeData.set('maxPricePesos', active.maxPricePesos);
    const params = filterParamsFromFormData(activeData);
    expect(params.get('minPriceCents')).toBe('2000000');
    expect(params.get('maxPriceCents')).toBe('8000000');

    // A handle parked at a base boundary stays clean even on an expanded domain.
    const expandedDomain = getPriceSliderDomain(
      BOUNDS.minBoundCents,
      BOUNDS.maxBoundCents,
      'maxPriceCents=50000',
    );
    expect(
      priceRangeToPesoFormValues(
        { minPesos: expandedDomain.minPesos, maxPesos: 200_000 },
        expandedDomain,
        BOUNDS,
      ),
    ).toEqual({ minPricePesos: '', maxPricePesos: '' });

    expect(shouldAutoApplyOnChange({ type: 'range' })).toBe(false);
  });
});
