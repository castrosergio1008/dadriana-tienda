export const PRICE_SLIDER_STEP_PESOS = 1000;

export type PriceSliderDomain = {
  minPesos: number;
  maxPesos: number;
  step: number;
};

export type PriceRangePesos = {
  minPesos: number;
  maxPesos: number;
};

export type PriceBoundsCents = {
  minBoundCents: number | null;
  maxBoundCents: number | null;
};

const DEFAULT_MAX_PESOS = 200_000;
const DEFAULT_SPAN_PESOS = 200_000;
const MIN_DOMAIN_STEPS = 40;

function parseCentsToPesos(params: URLSearchParams, key: string): number | null {
  const raw = params.get(key);
  if (!raw || !/^\d+$/.test(raw)) return null;
  const pesos = Math.round(Number(raw) / 100);
  return Number.isFinite(pesos) ? pesos : null;
}

/**
 * Base domain derived only from the catalog's price bounds, aligned to the step
 * grid. Empty values become a usable 0..200000 COP range; narrow or degenerate
 * product ranges get symmetric padding up to at least 40 steps of travel so the
 * thumbs never start overlapping or locked against each other.
 */
export function getBasePriceDomain(
  minBoundCents: number | null,
  maxBoundCents: number | null,
): { minPesos: number; maxPesos: number; step: number } {
  const minPesosRaw =
    typeof minBoundCents === 'number' && Number.isFinite(minBoundCents) && minBoundCents > 0
      ? Math.floor(minBoundCents / 100)
      : null;
  const maxPesosRaw =
    typeof maxBoundCents === 'number' && Number.isFinite(maxBoundCents) && maxBoundCents > 0
      ? Math.ceil(maxBoundCents / 100)
      : null;

  const pMin = minPesosRaw ?? 0;
  const pMax = Math.max(
    maxPesosRaw ?? Math.max(DEFAULT_MAX_PESOS, pMin + DEFAULT_SPAN_PESOS),
    pMin,
  );
  const dataSpan = pMax - pMin;
  const step =
    dataSpan > 1_000_000 ? 10_000 : dataSpan > 200_000 ? 5_000 : PRICE_SLIDER_STEP_PESOS;
  const minSpan = MIN_DOMAIN_STEPS * step;
  const pad =
    dataSpan < minSpan
      ? Math.ceil((minSpan - dataSpan) / 2 / step) * step
      : 0;

  const baseMin = Math.max(0, Math.floor((pMin - pad) / step) * step);
  let baseMax = Math.ceil((pMax + pad) / step) * step;
  if (baseMax - baseMin < minSpan) {
    baseMax = baseMin + minSpan;
  }

  return { minPesos: baseMin, maxPesos: baseMax, step };
}

/** Snaps URL prices onto the step grid so native thumb, label and state match. */
function snapPesosToStep(pesos: number, step: number): number {
  return Math.max(0, Math.round(pesos / step) * step);
}

/**
 * Effective `<input type="range">` domain: base bounds expanded when the URL
 * carries a price outside them (e.g. a bookmarked or hand-typed filter).
 */
export function getPriceSliderDomain(
  minBoundCents: number | null,
  maxBoundCents: number | null,
  searchParamsString = '',
): PriceSliderDomain {
  const base = getBasePriceDomain(minBoundCents, maxBoundCents);
  const step = base.step;
  const params = new URLSearchParams(searchParamsString);
  const urlMinRaw = parseCentsToPesos(params, 'minPriceCents');
  const urlMaxRaw = parseCentsToPesos(params, 'maxPriceCents');
  const urlMin = urlMinRaw !== null ? snapPesosToStep(urlMinRaw, step) : null;
  const urlMax = urlMaxRaw !== null ? snapPesosToStep(urlMaxRaw, step) : null;

  // Expand symmetrically so both thumbs can sit on any URL price, even when a
  // `minPriceCents` is above baseMax or a `maxPriceCents` is below baseMin.
  const domainMin = Math.max(
    0,
    Math.min(
      base.minPesos,
      urlMin ?? base.minPesos,
      urlMax !== null ? urlMax - step : base.minPesos,
    ),
  );
  const domainMax = Math.max(
    base.maxPesos,
    urlMax ?? base.maxPesos,
    urlMin !== null ? urlMin + step : base.maxPesos,
  );

  return {
    minPesos: domainMin,
    maxPesos: domainMax - domainMin < step ? domainMin + step : domainMax,
    step,
  };
}

export function getPriceRangeFromSearchParams(
  searchParamsString: string,
  domain: PriceSliderDomain,
): PriceRangePesos {
  const params = new URLSearchParams(searchParamsString);
  const urlMinRaw = parseCentsToPesos(params, 'minPriceCents');
  const urlMaxRaw = parseCentsToPesos(params, 'maxPriceCents');
  const step = domain.step;
  const urlMin = urlMinRaw !== null ? snapPesosToStep(urlMinRaw, step) : null;
  const urlMax = urlMaxRaw !== null ? snapPesosToStep(urlMaxRaw, step) : null;

  const minPesos = Math.min(
    Math.max(urlMin ?? domain.minPesos, domain.minPesos),
    domain.maxPesos - step,
  );
  const maxPesos = Math.min(
    Math.max(urlMax ?? domain.maxPesos, minPesos + step),
    domain.maxPesos,
  );

  return { minPesos, maxPesos };
}

/**
 * Snaps a candidate onto the range input's step grid (`min + k * step`) and
 * keeps at least one step between the two thumbs.
 */
export function clampMinPesos(
  candidate: number,
  currentMaxPesos: number,
  domain: PriceSliderDomain,
): number {
  const step = domain.step;
  const snapped = domain.minPesos + Math.round((candidate - domain.minPesos) / step) * step;
  return Math.min(Math.max(snapped, domain.minPesos), currentMaxPesos - step);
}

export function clampMaxPesos(
  candidate: number,
  currentMinPesos: number,
  domain: PriceSliderDomain,
): number {
  const step = domain.step;
  const snapped = domain.minPesos + Math.round((candidate - domain.minPesos) / step) * step;
  return Math.min(Math.max(snapped, currentMinPesos + step), domain.maxPesos);
}

/**
 * Converts the slider state into hidden form values. Boundary values produce
 * empty strings so `filterParamsFromFormData` omits them from the URL.
 */
export function priceRangeToPesoFormValues(
  range: PriceRangePesos,
  domain: PriceSliderDomain,
  bounds: PriceBoundsCents,
): { minPricePesos: string; maxPricePesos: string } {
  const base = getBasePriceDomain(bounds.minBoundCents, bounds.maxBoundCents);
  const minPesos = Math.max(domain.minPesos, Math.min(domain.maxPesos, range.minPesos));
  const maxPesos = Math.max(domain.minPesos, Math.min(domain.maxPesos, range.maxPesos));

  return {
    minPricePesos: minPesos <= base.minPesos ? '' : String(minPesos),
    maxPricePesos: maxPesos >= base.maxPesos ? '' : String(maxPesos),
  };
}

export function formatCopPesos(pesos: number): string {
  return `$${Math.round(pesos).toLocaleString('es-CO')}`;
}
