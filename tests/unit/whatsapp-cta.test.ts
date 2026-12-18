import { describe, expect, it } from 'vitest';

import { buildWhatsappCta, type WhatsappCtaInput } from '../../lib/whatsapp-cta';

function input(overrides: Partial<WhatsappCtaInput> = {}): WhatsappCtaInput {
  return {
    whatsappNumber: '573001234567',
    name: 'Crema facial',
    brand: "D'Adriana",
    priceLabel: '$ 45.000',
    available: true,
    ...overrides,
  };
}

describe('buildWhatsappCta', () => {
  it('returns null when there is no valid WhatsApp number', () => {
    expect(buildWhatsappCta(input({ whatsappNumber: null }))).toBeNull();
    expect(buildWhatsappCta(input({ whatsappNumber: '' }))).toBeNull();
    expect(buildWhatsappCta(input({ whatsappNumber: '3001234567' }))).toBeNull();
    expect(buildWhatsappCta(input({ whatsappNumber: '57300123456' }))).toBeNull();
  });

  it('builds the available message with brand and price', () => {
    const cta = buildWhatsappCta(input());
    expect(cta).not.toBeNull();
    expect(cta?.message).toBe("Hola, quiero comprar Crema facial de D'Adriana ($ 45.000).");
    expect(cta?.label).toBe('Comprar por WhatsApp');
    expect(cta?.href).toBe(
      `https://wa.me/573001234567?text=${encodeURIComponent(cta?.message ?? '')}`,
    );
    expect(cta?.href).not.toContain('utm_');
  });

  it('builds the out-of-stock message and keeps the button clickable', () => {
    const cta = buildWhatsappCta(input({ available: false }));
    expect(cta?.message).toBe("Hola, ¿tienes disponibilidad de Crema facial de D'Adriana?");
    expect(cta?.label).toBe('Consulta disponibilidad por WhatsApp');
    expect(cta?.href).toContain('wa.me/573001234567');
  });

  it('omits the brand and the price when they are absent', () => {
    const noBrand = buildWhatsappCta(input({ brand: null }));
    expect(noBrand?.message).toBe('Hola, quiero comprar Crema facial ($ 45.000).');

    const noPrice = buildWhatsappCta(input({ priceLabel: null }));
    expect(noPrice?.message).toBe("Hola, quiero comprar Crema facial de D'Adriana.");

    const neither = buildWhatsappCta(input({ brand: '   ', priceLabel: '  ' }));
    expect(neither?.message).toBe('Hola, quiero comprar Crema facial.');
  });

  it('prefers the structured price over the legacy label (DD-CAT-V2 M4)', () => {
    const cta = buildWhatsappCta(
      input({ priceCents: 1_234_567_89n, priceLabel: '$ 1.234.567,89' }),
    );
    expect(cta?.message).toBe("Hola, quiero comprar Crema facial de D'Adriana ($ 1.234.567,89).");
  });

  it('drops the price when the message exceeds 400 characters', () => {
    const longPrice = `$ ${'9'.repeat(380)}`;
    const cta = buildWhatsappCta(input({ priceLabel: longPrice }));
    expect(cta).not.toBeNull();
    expect(cta?.message.length).toBeLessThanOrEqual(400);
    expect(cta?.message).not.toContain('9999');
    expect(cta?.message).toContain('Crema facial');
  });

  it('truncates the name at a word boundary when it is still too long', () => {
    const name = `${'palabra '.repeat(60)}final`;
    const cta = buildWhatsappCta(input({ name, priceLabel: null, brand: null }));
    expect(cta).not.toBeNull();
    expect(cta?.message.length).toBeLessThanOrEqual(400);
    expect(cta?.message).toContain('…');
    expect(cta?.message).not.toContain('palabrafinal');
  });

  it('returns null for an empty product name', () => {
    expect(buildWhatsappCta(input({ name: '   ' }))).toBeNull();
  });
});