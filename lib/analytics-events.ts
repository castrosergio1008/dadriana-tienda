// DD-CAT-02 section 9.1: pure analytics event contract.
//
// F2 defines the payloads and the dataLayer hooks only. F3 wires GA4 and
// Consent Mode v2; until then these helpers are no-ops when no dataLayer
// exists. The payloads never carry PII or `utm_*` parameters, and the fixed
// shapes below make it impossible to smuggle a tracking parameter through.

export type AnalyticsCtaState = 'available' | 'unavailable';

export type WhatsappClickEvent = {
  event: 'whatsapp_click';
  item_id: string;
  item_name: string;
  cta_state: AnalyticsCtaState;
};

export type ProductViewItem = {
  item_id: string;
  item_name?: string;
  item_brand?: string;
  /** DD-CAT-V2 M1/M4: structured brand id and price. */
  item_brand_id?: string;
  price?: string;
  price_cents?: string;
  currency?: string;
};

export type ProductViewEvent = {
  event: 'view_item';
  items: ProductViewItem[];
};

export type PdpViewLog = {
  component: 'analytics-events';
  event: 'pdp_view';
  item_id: string;
  item_name?: string;
  item_brand?: string;
  /** DD-CAT-V2 M1/M4: resolved brand id and structured price. */
  item_brand_id?: string;
  price_cents?: string;
  currency?: string;
  requestId?: string;
};

export type WhatsappCtaUnavailableLog = {
  component: 'analytics-events';
  event: 'whatsapp_cta_unavailable';
  productSlug: string;
};

export type AnalyticsEvent =
  | WhatsappClickEvent
  | ProductViewEvent
  | PlpViewItemListEvent
  | PlpFilterApplyEvent
  | PlpSortChangeEvent
  | PlpSearchEvent
  | PlpSelectItemEvent;

export type AnalyticsProductItemInput = {
  item_id: unknown;
  item_name?: unknown;
  item_brand?: unknown;
  item_brand_id?: unknown;
  price?: unknown;
  price_cents?: unknown;
  currency?: unknown;
};

export type PdpViewInput = {
  item_id: unknown;
  item_name?: unknown;
  item_brand?: unknown;
  item_brand_id?: unknown;
  price_cents?: unknown;
  currency?: unknown;
  requestId?: unknown;
};

export type PdpViewLogger = (line: string) => void;

const MAX_ID_LENGTH = 180;
const MAX_NAME_LENGTH = 200;
const MAX_BRAND_LENGTH = 120;
const MAX_PRICE_LENGTH = 60;
const MAX_CURRENCY_LENGTH = 8;
const MAX_REQUEST_ID_LENGTH = 120;

/** Trims, removes control characters and caps the length; null when empty. */
function sanitizeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (cleaned.length === 0) return null;
  return cleaned.slice(0, maxLength);
}

function sanitizeId(value: unknown): string | null {
  return sanitizeText(value, MAX_ID_LENGTH);
}

function sanitizeCtaState(value: unknown): AnalyticsCtaState | null {
  return value === 'available' || value === 'unavailable' ? value : null;
}

function getDataLayer(): unknown[] | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { dataLayer?: unknown }).dataLayer;
  return Array.isArray(candidate) ? candidate : null;
}

/**
 * Pushes a validated event to `window.dataLayer`. Returns false when there is
 * no dataLayer (SSR, tests, or a storefront without a container): the caller
 * never depends on the push for navigation or rendering.
 */
export function pushAnalyticsEvent(event: AnalyticsEvent): boolean {
  const layer = getDataLayer();
  if (layer === null) return false;
  layer.push(event);
  return true;
}

/**
 * `whatsapp_click` contract: the CTA state is the only allowed enum and the
 * item name is a product name, never a person. Returns null (and pushes
 * nothing) for a malformed payload.
 */
export function trackWhatsappClick(input: {
  item_id: unknown;
  item_name: unknown;
  cta_state: unknown;
}): WhatsappClickEvent | null {
  const itemId = sanitizeId(input.item_id);
  const itemName = sanitizeText(input.item_name, MAX_NAME_LENGTH);
  const ctaState = sanitizeCtaState(input.cta_state);
  if (itemId === null || itemName === null || ctaState === null) return null;

  const event: WhatsappClickEvent = {
    event: 'whatsapp_click',
    item_id: itemId,
    item_name: itemName,
    cta_state: ctaState,
  };
  pushAnalyticsEvent(event);
  return event;
}

/**
 * `view_item` contract: one event with the product items rendered on the
 * sheet. Invalid items are dropped; an empty list pushes nothing.
 *
 * F3 debt: this helper is intentionally **not wired** into the PDP yet. Until
 * GA4 and Consent Mode v2 are instrumented, the PDP emits the server-side
 * `pdp_view` log (`trackPdpView`) as the source of truth; wiring this call is
 * part of F3, not F2.
 */
export function trackProductView(
  items: readonly AnalyticsProductItemInput[],
): ProductViewEvent | null {
  if (!Array.isArray(items) || items.length === 0) return null;

  const normalized: ProductViewItem[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const itemId = sanitizeId(item.item_id);
    if (itemId === null) continue;

    const entry: ProductViewItem = { item_id: itemId };
    const name = sanitizeText(item.item_name, MAX_NAME_LENGTH);
    const brand = sanitizeText(item.item_brand, MAX_BRAND_LENGTH);
    const brandId = sanitizeId(item.item_brand_id);
    const price = sanitizeText(item.price, MAX_PRICE_LENGTH);
    const priceCents = sanitizeText(item.price_cents, MAX_PRICE_LENGTH);
    const currency = sanitizeText(item.currency, MAX_CURRENCY_LENGTH);
    if (name !== null) entry.item_name = name;
    if (brand !== null) entry.item_brand = brand;
    if (brandId !== null) entry.item_brand_id = brandId;
    if (price !== null) entry.price = price;
    if (priceCents !== null) entry.price_cents = priceCents;
    if (currency !== null) entry.currency = currency;
    normalized.push(entry);
  }

  if (normalized.length === 0) return null;
  const event: ProductViewEvent = { event: 'view_item', items: normalized };
  pushAnalyticsEvent(event);
  return event;
}

/**
 * `pdp_view` server log: one PII-free JSON line per sheet request. This is the
 * source of truth for `view_item` volume while GA4 is not instrumented (F3).
 */
export function trackPdpView(
  input: PdpViewInput,
  log: PdpViewLogger = (line) => console.info(line),
): PdpViewLog | null {
  if (typeof input !== 'object' || input === null) return null;
  const itemId = sanitizeId(input.item_id);
  if (itemId === null) return null;

  const entry: PdpViewLog = {
    component: 'analytics-events',
    event: 'pdp_view',
    item_id: itemId,
  };
  const name = sanitizeText(input.item_name, MAX_NAME_LENGTH);
  const brand = sanitizeText(input.item_brand, MAX_BRAND_LENGTH);
  const brandId = sanitizeId(input.item_brand_id);
  const priceCents = sanitizeText(input.price_cents, MAX_PRICE_LENGTH);
  const currency = sanitizeText(input.currency, MAX_CURRENCY_LENGTH);
  const requestId = sanitizeText(input.requestId, MAX_REQUEST_ID_LENGTH);
  if (name !== null) entry.item_name = name;
  if (brand !== null) entry.item_brand = brand;
  if (brandId !== null) entry.item_brand_id = brandId;
  if (priceCents !== null) entry.price_cents = priceCents;
  if (currency !== null) entry.currency = currency;
  if (requestId !== null) entry.requestId = requestId;

  log(JSON.stringify(entry));
  return entry;
}

/**
 * DD-CAT-02 §4.5.2: the PDP logs one PII-free `whatsapp_cta_unavailable` line
 * per request when no valid number is configured, so the missing CTA is
 * measurable without rendering a dead link. The slug is sanitized and an
 * invalid one logs nothing.
 */
export function logWhatsappCtaUnavailable(
  productSlug: unknown,
  log: (line: string) => void = (line) => console.warn(line),
): WhatsappCtaUnavailableLog | null {
  const slug = sanitizeId(productSlug);
  if (slug === null) return null;

  const entry: WhatsappCtaUnavailableLog = {
    component: 'analytics-events',
    event: 'whatsapp_cta_unavailable',
    productSlug: slug,
  };
  log(JSON.stringify(entry));
  return entry;
}
// --- DD-PLP-01 / F3: PLP analytics contracts (pure, no PII, no utm_*) -------

export type PlpFilterKey = 'line' | 'usage' | 'skin' | 'minPriceCents' | 'maxPriceCents' | 'available' | 'q';
export type PlpFiltersSnapshot = Partial<Record<PlpFilterKey, string | string[] | boolean>>;

export type PlpViewItemListEvent = {
  event: 'view_item_list';
  item_list_name: string;
  category: string;
  filters: PlpFiltersSnapshot;
  result_count: number;
};

export type PlpFilterApplyEvent = {
  event: 'plp_filter_apply';
  category: string;
  filters: PlpFiltersSnapshot;
  result_count: number;
};

export type PlpSortChangeEvent = {
  event: 'plp_sort_change';
  category: string;
  sort: 'newest' | 'price_asc' | 'price_desc';
  result_count: number;
};

export type PlpSearchEvent = {
  event: 'search';
  search_term: string;
  result_count: number;
  latency_ms?: number;
};

export type PlpSelectItemEvent = {
  event: 'select_item';
  source: 'plp';
  item_id: string;
  item_name?: string;
  category: string;
};

export type PlpViewLog = {
  component: 'analytics-events';
  event: 'plp_view';
  category: string;
  result_count: number;
  has_filters: boolean;
  sort: string;
  q_present: boolean;
  requestId?: string;
};

const MAX_TERM_LENGTH = 120;
const MAX_CATEGORY_LENGTH = 40;
const ALLOWED_SORTS = new Set(['newest', 'price_asc', 'price_desc']);
const ALLOWED_FILTER_KEYS = new Set<PlpFilterKey>(['line', 'usage', 'skin', 'minPriceCents', 'maxPriceCents', 'available', 'q']);

function sanitizeCategory(value: unknown): string | null {
  const v = sanitizeText(value, MAX_CATEGORY_LENGTH);
  return v;
}

function sanitizeSort(value: unknown): 'newest' | 'price_asc' | 'price_desc' | null {
  return typeof value === 'string' && ALLOWED_SORTS.has(value)
    ? (value as 'newest' | 'price_asc' | 'price_desc')
    : null;
}

function sanitizeCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.min(Math.floor(value), 100000);
}

function sanitizeLatency(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.min(Math.round(value), 600000);
}

function sanitizeFilters(input: unknown): PlpFiltersSnapshot {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return {};
  const out: PlpFiltersSnapshot = {};
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!ALLOWED_FILTER_KEYS.has(key as PlpFilterKey)) continue;
    if (key === 'available') {
      if (typeof raw === 'boolean') out.available = raw;
      continue;
    }
    if (Array.isArray(raw)) {
      const vals = raw
        .map((v) => sanitizeText(v, 60))
        .filter((v): v is string => v !== null)
        .slice(0, 20);
      if (vals.length > 0) out[key as PlpFilterKey] = vals;
      continue;
    }
    const val = sanitizeText(raw, 120);
    if (val !== null) out[key as PlpFilterKey] = val;
  }
  return out;
}

export function trackPlpViewItemList(input: {
  category: unknown;
  filters?: unknown;
  result_count: unknown;
}): PlpViewItemListEvent | null {
  const category = sanitizeCategory(input.category);
  const resultCount = sanitizeCount(input.result_count);
  if (category === null || resultCount === null) return null;
  const event: PlpViewItemListEvent = {
    event: 'view_item_list',
    item_list_name: `plp_${category}`,
    category,
    filters: sanitizeFilters(input.filters),
    result_count: resultCount,
  };
  pushAnalyticsEvent(event);
  return event;
}

export function trackPlpFilterApply(input: {
  category: unknown;
  filters?: unknown;
  result_count: unknown;
}): PlpFilterApplyEvent | null {
  const category = sanitizeCategory(input.category);
  const resultCount = sanitizeCount(input.result_count);
  if (category === null || resultCount === null) return null;
  const event: PlpFilterApplyEvent = {
    event: 'plp_filter_apply',
    category,
    filters: sanitizeFilters(input.filters),
    result_count: resultCount,
  };
  pushAnalyticsEvent(event);
  return event;
}

export function trackPlpSortChange(input: {
  category: unknown;
  sort: unknown;
  result_count: unknown;
}): PlpSortChangeEvent | null {
  const category = sanitizeCategory(input.category);
  const sort = sanitizeSort(input.sort);
  const resultCount = sanitizeCount(input.result_count);
  if (category === null || sort === null || resultCount === null) return null;
  const event: PlpSortChangeEvent = { event: 'plp_sort_change', category, sort, result_count: resultCount };
  pushAnalyticsEvent(event);
  return event;
}

export function trackPlpSearch(input: {
  search_term: unknown;
  result_count: unknown;
  latency_ms?: unknown;
}): PlpSearchEvent | null {
  const term = sanitizeText(input.search_term, MAX_TERM_LENGTH);
  const resultCount = sanitizeCount(input.result_count);
  if (term === null || resultCount === null) return null;
  const event: PlpSearchEvent = {
    event: 'search',
    search_term: term,
    result_count: resultCount,
  };
  const latency = sanitizeLatency(input.latency_ms);
  if (latency !== undefined) event.latency_ms = latency;
  pushAnalyticsEvent(event);
  return event;
}

export function trackPlpSelectItem(input: {
  item_id: unknown;
  item_name?: unknown;
  category: unknown;
}): PlpSelectItemEvent | null {
  const itemId = sanitizeId(input.item_id);
  const category = sanitizeCategory(input.category);
  if (itemId === null || category === null) return null;
  const event: PlpSelectItemEvent = { event: 'select_item', source: 'plp', item_id: itemId, category };
  const name = sanitizeText(input.item_name, MAX_NAME_LENGTH);
  if (name !== null) event.item_name = name;
  pushAnalyticsEvent(event);
  return event;
}

export function trackPlpView(
  input: { category: unknown; result_count: unknown; has_filters: unknown; sort: unknown; q_present: unknown; requestId?: unknown },
  log: (line: string) => void = (line) => console.info(line),
): PlpViewLog | null {
  const category = sanitizeCategory(input.category);
  const resultCount = sanitizeCount(input.result_count);
  const sort = sanitizeSort(input.sort);
  if (category === null || resultCount === null || sort === null) return null;
  const entry: PlpViewLog = {
    component: 'analytics-events',
    event: 'plp_view',
    category,
    result_count: resultCount,
    has_filters: input.has_filters === true,
    sort,
    q_present: input.q_present === true,
  };
  const requestId = sanitizeText(input.requestId, MAX_REQUEST_ID_LENGTH);
  if (requestId !== null) entry.requestId = requestId;
  log(JSON.stringify(entry));
  return entry;
}
