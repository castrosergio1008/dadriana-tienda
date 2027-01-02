import { describe, expect, it } from 'vitest';

import {
  addItemToBag,
  bagItemCount,
  bagSubtotalCents,
  buildBagWhatsappMessage,
  parseStoredBag,
  removeBagItem,
  serializeBag,
  updateBagItemQty,
  type BagItem,
} from '../../lib/bag';

function item(overrides: Partial<BagItem> = {}): BagItem {
  return {
    slug: 'crema-facial',
    name: 'Crema facial',
    brand: "D'Adriana",
    priceLabel: '$ 45.000',
    priceCents: 4500000,
    currency: 'COP',
    image: '/products/crema.jpg',
    quantity: 1,
    ...overrides,
  };
}

describe('bag storage', () => {
  it('round-trips valid items and ignores invalid entries', () => {
    const raw = serializeBag([item(), item({ slug: 'otro', name: 'Otro' })]);
    expect(parseStoredBag(raw)).toHaveLength(2);

    const mixed = JSON.stringify({
      version: 1,
      items: [item(), { slug: '', name: 'x' }, item({ slug: 'crema-facial', name: 'dup' })],
    });
    const parsed = parseStoredBag(mixed);
    expect(parsed.map((entry) => entry.slug)).toEqual(['crema-facial']);
  });

  it('returns empty for malformed or wrong-version payloads', () => {
    expect(parseStoredBag(null)).toEqual([]);
    expect(parseStoredBag('nope')).toEqual([]);
    expect(parseStoredBag(JSON.stringify({ version: 99, items: [] }))).toEqual([]);
  });
});

describe('bag mutations', () => {
  it('adds a new item and increments quantity for an existing slug', () => {
    const once = addItemToBag([], item());
    expect(once).toHaveLength(1);
    const twice = addItemToBag(once, item({ quantity: 2 }));
    expect(twice).toHaveLength(1);
    expect(twice[0].quantity).toBe(3);
  });

  it('updates quantity and removes when quantity reaches zero', () => {
    const items = [item({ quantity: 2 })];
    expect(updateBagItemQty(items, 'crema-facial', 5)[0].quantity).toBe(5);
    expect(updateBagItemQty(items, 'crema-facial', 0)).toEqual([]);
    expect(removeBagItem(items, 'crema-facial')).toEqual([]);
  });

  it('computes item count and subtotal from priced items', () => {
    const items = [
      item({ quantity: 2, priceCents: 4500000 }),
      item({ slug: 'shampoo', name: 'Shampoo', priceCents: 3000000, quantity: 1 }),
    ];
    expect(bagItemCount(items)).toBe(3);
    expect(bagSubtotalCents(items)).toBe(12000000);
  });
});

describe('buildBagWhatsappMessage', () => {
  it('returns null when number is invalid or bag is empty', () => {
    expect(buildBagWhatsappMessage(null, [item()])).toBeNull();
    expect(buildBagWhatsappMessage('300123', [item()])).toBeNull();
    expect(buildBagWhatsappMessage('573001234567', [])).toBeNull();
  });

  it('builds a WhatsApp order message with items and total', () => {
    const result = buildBagWhatsappMessage('573001234567', [
      item({ quantity: 2, priceCents: 4500000, priceLabel: '$ 45.000' }),
      item({
        slug: 'shampoo',
        name: 'Shampoo',
        brand: 'Marca',
        priceCents: 3000000,
        priceLabel: '$ 30.000',
        quantity: 1,
      }),
    ]);

    expect(result).not.toBeNull();
    expect(result?.message).toContain('Hola, quiero hacer este pedido:');
    expect(result?.message).toContain("- 2 x Crema facial (D'Adriana) — $ 45.000");
    expect(result?.message).toContain('- Shampoo (Marca) — $ 30.000');
    expect(result?.message).toContain('Total: $ 120.000');
    expect(result?.message).toContain('forma de pago');
    expect(result?.href).toContain('https://wa.me/573001234567?text=');
    expect(result?.href).not.toContain('utm_');
  });

  it('omits total when some items have no price', () => {
    const result = buildBagWhatsappMessage('573001234567', [
      item({ priceCents: null, priceLabel: null }),
    ]);
    expect(result?.message).toContain('- Crema facial');
    expect(result?.message).not.toContain('Total:');
  });
});
