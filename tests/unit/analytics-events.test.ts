import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  logWhatsappCtaUnavailable,
  pushAnalyticsEvent,
  trackPdpView,
  trackPlpFilterApply,
  trackPlpSearch,
  trackPlpSelectItem,
  trackPlpSortChange,
  trackPlpView,
  trackPlpViewItemList,
  trackProductView,
  trackWhatsappClick,
} from '../../lib/analytics-events';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function dataLayer(): unknown[] {
  return vi.mocked((window as unknown as { dataLayer: unknown[] }).dataLayer);
}

describe('trackWhatsappClick', () => {
  it('pushes the validated contract to dataLayer', () => {
    vi.stubGlobal('window', { dataLayer: [] });

    const event = trackWhatsappClick({
      item_id: 'crema-facial',
      item_name: 'Crema facial',
      cta_state: 'available',
    });

    expect(event).toEqual({
      event: 'whatsapp_click',
      item_id: 'crema-facial',
      item_name: 'Crema facial',
      cta_state: 'available',
    });
    expect(dataLayer()).toEqual([event]);
    expect(JSON.stringify(event)).not.toContain('utm_');
  });

  it('is a no-op without a dataLayer but still returns the event', () => {
    const event = trackWhatsappClick({
      item_id: 'crema-facial',
      item_name: 'Crema facial',
      cta_state: 'unavailable',
    });

    expect(event?.cta_state).toBe('unavailable');
    expect(event).not.toBeNull();
  });

  it('rejects malformed ids, names and cta states', () => {
    vi.stubGlobal('window', { dataLayer: [] });

    expect(
      trackWhatsappClick({ item_id: '', item_name: 'Crema', cta_state: 'available' }),
    ).toBeNull();
    expect(
      trackWhatsappClick({ item_id: 'crema', item_name: 42, cta_state: 'available' }),
    ).toBeNull();
    expect(
      trackWhatsappClick({ item_id: 'crema', item_name: 'Crema', cta_state: 'sold' }),
    ).toBeNull();
    expect(dataLayer()).toEqual([]);
  });

  it('sanitizes control characters and caps the name', () => {
    const event = trackWhatsappClick({
      item_id: 'crema',
      item_name: `  Crema\u0000 facial ${'x'.repeat(250)}  `,
      cta_state: 'available',
    });

    expect(event?.item_name).not.toContain('\u0000');
    expect(event?.item_name.length).toBeLessThanOrEqual(200);
  });
});

describe('trackProductView', () => {
  it('pushes a view_item event with the valid items only', () => {
    vi.stubGlobal('window', { dataLayer: [] });

    const event = trackProductView([
      {
        item_id: 'crema-facial',
        item_name: 'Crema facial',
        item_brand: "D'Adriana",
        price: '$ 45.000',
      },
      { item_id: '', item_name: 'Inválido' },
      { item_id: 'serum', item_name: 'Sérum' },
    ]);

    expect(event).toEqual({
      event: 'view_item',
      items: [
        {
          item_id: 'crema-facial',
          item_name: 'Crema facial',
          item_brand: "D'Adriana",
          price: '$ 45.000',
        },
        { item_id: 'serum', item_name: 'Sérum' },
      ],
    });
    expect(dataLayer()).toEqual([event]);
    expect(JSON.stringify(event)).not.toContain('utm_');
  });

  it('pushes nothing for an empty or fully invalid list', () => {
    vi.stubGlobal('window', { dataLayer: [] });

    expect(trackProductView([])).toBeNull();
    expect(trackProductView([{ item_id: '  ' }])).toBeNull();
    expect(dataLayer()).toEqual([]);
  });

  it('is a no-op without a dataLayer', () => {
    expect(
      trackProductView([{ item_id: 'crema', item_name: 'Crema' }]),
    ).toEqual({
      event: 'view_item',
      items: [{ item_id: 'crema', item_name: 'Crema' }],
    });
  });

  it('carries the structured brand id and price (DD-CAT-V2 M1/M4)', () => {
    vi.stubGlobal('window', { dataLayer: [] });
    const event = trackProductView([
      {
        item_id: 'crema-facial',
        item_brand_id: '22222222-2222-4222-8222-222222222222',
        price_cents: '4500000',
        currency: 'COP',
      },
    ]);
    expect(event?.items[0]).toMatchObject({
      item_id: 'crema-facial',
      item_brand_id: '22222222-2222-4222-8222-222222222222',
      price_cents: '4500000',
      currency: 'COP',
    });
  });
});

describe('trackPdpView', () => {
  it('logs one PII-free pdp_view line', () => {
    const log = vi.fn();

    const entry = trackPdpView(
      {
        item_id: 'crema-facial',
        item_name: 'Crema facial',
        item_brand: "D'Adriana",
        requestId: 'req-1',
      },
      log,
    );

    expect(entry).toEqual({
      component: 'analytics-events',
      event: 'pdp_view',
      item_id: 'crema-facial',
      item_name: 'Crema facial',
      item_brand: "D'Adriana",
      requestId: 'req-1',
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0]?.[0] as string)).toEqual(entry);
    expect(log.mock.calls[0]?.[0]).not.toContain('utm_');
    expect(log.mock.calls[0]?.[0]).not.toContain('authorEmail');
  });

  it('carries the resolved brand id and structured price (DD-CAT-V2 M1/M4)', () => {
    const log = vi.fn();

    const entry = trackPdpView(
      {
        item_id: 'crema-facial',
        item_name: 'Crema facial',
        item_brand: "D'Adriana",
        item_brand_id: '22222222-2222-4222-8222-222222222222',
        price_cents: '4500000',
        currency: 'COP',
        requestId: 'req-v2',
      },
      log,
    );

    expect(entry).toEqual({
      component: 'analytics-events',
      event: 'pdp_view',
      item_id: 'crema-facial',
      item_name: 'Crema facial',
      item_brand: "D'Adriana",
      item_brand_id: '22222222-2222-4222-8222-222222222222',
      price_cents: '4500000',
      currency: 'COP',
      requestId: 'req-v2',
    });
    expect(JSON.parse(log.mock.calls[0]?.[0] as string)).toEqual(entry);
  });

  it('rejects an invalid id without logging', () => {
    const log = vi.fn();

    expect(trackPdpView({ item_id: '' }, log)).toBeNull();
    expect(trackPdpView(null as unknown as { item_id: string }, log)).toBeNull();
    expect(log).not.toHaveBeenCalled();
  });

  it('uses console.info by default', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    trackPdpView({ item_id: 'crema' });
    expect(info).toHaveBeenCalledTimes(1);
  });
});

describe('logWhatsappCtaUnavailable', () => {
  it('logs one PII-free whatsapp_cta_unavailable line', () => {
    const log = vi.fn();

    const entry = logWhatsappCtaUnavailable('crema-facial', log);

    expect(entry).toEqual({
      component: 'analytics-events',
      event: 'whatsapp_cta_unavailable',
      productSlug: 'crema-facial',
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0]?.[0] as string)).toEqual(entry);
    expect(log.mock.calls[0]?.[0]).not.toContain('utm_');
    expect(log.mock.calls[0]?.[0]).not.toContain('authorEmail');
  });

  it('sanitizes control characters and caps the slug', () => {
    const log = vi.fn();

    const entry = logWhatsappCtaUnavailable(
      `  crema\u0000 facial ${'x'.repeat(250)}  `,
      log,
    );

    expect(entry?.productSlug).not.toContain('\u0000');
    expect(entry?.productSlug.length).toBeLessThanOrEqual(180);
  });

  it('rejects an invalid slug without logging', () => {
    const log = vi.fn();

    expect(logWhatsappCtaUnavailable('   ', log)).toBeNull();
    expect(logWhatsappCtaUnavailable(42, log)).toBeNull();
    expect(log).not.toHaveBeenCalled();
  });

  it('uses console.warn by default', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    logWhatsappCtaUnavailable('crema-facial');
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('pushAnalyticsEvent', () => {
  it('returns false without a dataLayer and true when it pushes', () => {
    const event = {
      event: 'view_item' as const,
      items: [{ item_id: 'crema' }],
    };
    expect(pushAnalyticsEvent(event)).toBe(false);

    vi.stubGlobal('window', { dataLayer: [] });
    expect(pushAnalyticsEvent(event)).toBe(true);
    expect(dataLayer()).toEqual([event]);
  });

  it('ignores a non-array dataLayer', () => {
    vi.stubGlobal('window', { dataLayer: 'nope' });
    expect(
      pushAnalyticsEvent({ event: 'view_item', items: [{ item_id: 'crema' }] }),
    ).toBe(false);
  });
});
describe('PLP analytics contracts (F3)', () => {
  it('tracks view_item_list with sanitized filters and no utm keys', () => {
    vi.stubGlobal('window', { dataLayer: [] });
    const event = trackPlpViewItemList({
      category: 'catalogo',
      filters: { line: 'facial', usage: ['DAILY'], utm_source: 'google', q: 'crema' } as never,
      result_count: 12,
    });
    expect(event).not.toBeNull();
    expect(event?.event).toBe('view_item_list');
    expect(event?.category).toBe('catalogo');
    expect(event?.result_count).toBe(12);
    expect(event?.filters).toEqual({ line: 'facial', usage: ['DAILY'], q: 'crema' });
    expect(JSON.stringify(event)).not.toContain('utm_');
  });

  it('tracks filter apply and sort change', () => {
    vi.stubGlobal('window', { dataLayer: [] });
    expect(trackPlpFilterApply({ category: 'piel', filters: { skin: ['DRY'] }, result_count: 3 })?.event).toBe('plp_filter_apply');
    expect(trackPlpSortChange({ category: 'piel', sort: 'price_asc', result_count: 3 })?.event).toBe('plp_sort_change');
    expect(trackPlpSortChange({ category: 'piel', sort: 'bad', result_count: 3 })).toBeNull();
  });

  it('tracks search without PII/control chars and returns null for invalid payload', () => {
    vi.stubGlobal('window', { dataLayer: [] });
    const event = trackPlpSearch({ search_term: '  crema\u0000 ', result_count: 2, latency_ms: 12.7 });
    expect(event?.search_term).toBe('crema');
    expect(event?.latency_ms).toBe(13);
    expect(trackPlpSearch({ search_term: '', result_count: 2 })).toBeNull();
  });

  it('tracks select_item with source=plp', () => {
    vi.stubGlobal('window', { dataLayer: [] });
    const event = trackPlpSelectItem({ item_id: 'crema-facial', item_name: 'Crema', category: 'catalogo' });
    expect(event).toEqual({ event: 'select_item', source: 'plp', item_id: 'crema-facial', category: 'catalogo', item_name: 'Crema' });
  });

  it('logs plp_view as PII-free JSON and never pushes to dataLayer', () => {
    vi.stubGlobal('window', { dataLayer: [] });
    const lines: string[] = [];
    const entry = trackPlpView(
      { category: 'buscar', result_count: 0, has_filters: true, sort: 'newest', q_present: true, requestId: 'r1' },
      (line) => lines.push(line),
    );
    expect(entry?.event).toBe('plp_view');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"component":"analytics-events"');
    expect(lines[0]).not.toContain('utm_');
    expect(dataLayer()).toEqual([]);
  });
});
