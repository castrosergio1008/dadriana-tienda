// Pure bag/cart helpers (no server-only, no React) so the client provider and
// unit tests share the same rules. The bag is client-side only; checkout is
// handed off to WhatsApp with a prefilled order message (no online payment).

import { formatPriceCents, parsePriceLabelToCents } from './price-format';

export const BAG_STORAGE_KEY = 'dadriana-bag';
export const BAG_STORAGE_VERSION = 1;
export const MAX_BAG_ITEM_QTY = 99;

export type BagItem = {
  slug: string;
  name: string;
  brand: string | null;
  /** Display label (may be null when the store hides prices). */
  priceLabel: string | null;
  /** Minor units (COP cents). Null when unknown. */
  priceCents: number | null;
  currency: string;
  image: string | null;
  quantity: number;
};

export type BagItemInput = Omit<BagItem, 'quantity'> & { quantity?: number };

type StoredBag = {
  version: number;
  items: BagItem[];
};

const WHATSAPP_NUMBER_PATTERN = /^57\d{10}$/;

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asNonNegativeInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (!Number.isInteger(value) || value < 0) return null;
  return value;
}

function clampQty(value: number): number {
  if (!Number.isInteger(value) || value < 1) return 1;
  return Math.min(value, MAX_BAG_ITEM_QTY);
}

export function normalizeBagItem(value: unknown): BagItem | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const slug = asTrimmedString(record.slug);
  const name = asTrimmedString(record.name);
  if (!slug || !name) return null;

  const brand = asTrimmedString(record.brand);
  const image = asTrimmedString(record.image);
  const priceLabel = asTrimmedString(record.priceLabel);
  const currency = asTrimmedString(record.currency) ?? 'COP';
  const priceCentsRaw = record.priceCents;
  const priceCents =
    priceCentsRaw === null || priceCentsRaw === undefined
      ? null
      : asNonNegativeInt(priceCentsRaw);
  const quantity = clampQty(typeof record.quantity === 'number' ? record.quantity : 1);

  return {
    slug,
    name,
    brand,
    priceLabel,
    priceCents,
    currency,
    image,
    quantity,
  };
}

export function parseStoredBag(raw: string | null): BagItem[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [];
    const record = parsed as Partial<StoredBag>;
    if (record.version !== BAG_STORAGE_VERSION || !Array.isArray(record.items)) return [];
    const items: BagItem[] = [];
    const seen = new Set<string>();
    for (const entry of record.items) {
      const item = normalizeBagItem(entry);
      if (!item || seen.has(item.slug)) continue;
      seen.add(item.slug);
      items.push(item);
    }
    return items;
  } catch {
    return [];
  }
}

export function serializeBag(items: readonly BagItem[]): string {
  const payload: StoredBag = { version: BAG_STORAGE_VERSION, items: [...items] };
  return JSON.stringify(payload);
}

export function readBagFromStorage(storage: Pick<Storage, 'getItem'>): BagItem[] {
  try {
    return parseStoredBag(storage.getItem(BAG_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function writeBagToStorage(
  storage: Pick<Storage, 'setItem'>,
  items: readonly BagItem[],
): void {
  try {
    storage.setItem(BAG_STORAGE_KEY, serializeBag(items));
  } catch {
    // Storage may be unavailable (private mode/quota). The in-memory bag still works.
  }
}

export function bagItemCount(items: readonly BagItem[]): number {
  return items.reduce((sum, item) => sum + item.quantity, 0);
}

export function bagSubtotalCents(items: readonly BagItem[]): number | null {
  let total = 0;
  let hasAnyPrice = false;
  for (const item of items) {
    const cents = resolveItemPriceCents(item);
    if (cents === null) continue;
    hasAnyPrice = true;
    total += cents * item.quantity;
  }
  return hasAnyPrice ? total : null;
}

export function resolveItemPriceCents(item: Pick<BagItem, 'priceCents' | 'priceLabel'>): number | null {
  if (typeof item.priceCents === 'number' && Number.isFinite(item.priceCents) && item.priceCents >= 0) {
    return Math.round(item.priceCents);
  }
  if (item.priceLabel) {
    const parsed = parsePriceLabelToCents(item.priceLabel);
    if (parsed !== null) {
      const asNumber = Number(parsed);
      if (Number.isFinite(asNumber) && asNumber >= 0) return asNumber;
    }
  }
  return null;
}

export function formatItemPrice(item: Pick<BagItem, 'priceCents' | 'priceLabel' | 'currency'>): string | null {
  const cents = resolveItemPriceCents(item);
  if (cents !== null) return formatPriceCents(cents, item.currency || 'COP');
  if (item.priceLabel && item.priceLabel.trim().length > 0) return item.priceLabel.trim();
  return null;
}

export function addItemToBag(items: readonly BagItem[], input: BagItemInput): BagItem[] {
  const normalized = normalizeBagItem({ ...input, quantity: input.quantity ?? 1 });
  if (!normalized) return [...items];
  const existing = items.find((item) => item.slug === normalized.slug);
  if (!existing) return [...items, normalized];
  return items.map((item) =>
    item.slug === normalized.slug
      ? { ...item, quantity: clampQty(item.quantity + normalized.quantity) }
      : item,
  );
}

export function updateBagItemQty(
  items: readonly BagItem[],
  slug: string,
  quantity: number,
): BagItem[] {
  if (quantity <= 0) return items.filter((item) => item.slug !== slug);
  return items.map((item) =>
    item.slug === slug ? { ...item, quantity: clampQty(quantity) } : item,
  );
}

export function removeBagItem(items: readonly BagItem[], slug: string): BagItem[] {
  return items.filter((item) => item.slug !== slug);
}

function formatMoney(cents: number, currency: string): string {
  return formatPriceCents(cents, currency);
}

function productLabel(item: BagItem): string {
  const brand = item.brand?.trim();
  return brand ? `${item.name} (${brand})` : item.name;
}

export type BagWhatsappMessage = {
  href: string;
  message: string;
};

/**
 * Builds a WhatsApp order message for the current bag.
 * Returns null when the number is invalid or the bag is empty.
 * The message contains no PII and no tracking parameters.
 */
export function buildBagWhatsappMessage(
  whatsappNumber: string | null,
  items: readonly BagItem[],
): BagWhatsappMessage | null {
  const number = whatsappNumber?.trim() ?? '';
  if (!WHATSAPP_NUMBER_PATTERN.test(number)) return null;
  if (items.length === 0) return null;

  const lines: string[] = ['Hola, quiero hacer este pedido:', ''];

  for (const item of items) {
    const price = formatItemPrice(item);
    const qtyPrefix = item.quantity > 1 ? `${item.quantity} x ` : '- ';
    const line = price
      ? `${qtyPrefix}${productLabel(item)} — ${price}`
      : `${qtyPrefix}${productLabel(item)}`;
    // When quantity is 1 we already prefixed with "- ", otherwise "N x ..."
    lines.push(item.quantity > 1 ? `- ${line}` : line);
  }

  const subtotal = bagSubtotalCents(items);
  // Only show total when every priced item contributed (all items have a price).
  const allPriced = items.every((item) => resolveItemPriceCents(item) !== null);
  if (subtotal !== null && allPriced) {
    const currency = items[0]?.currency ?? 'COP';
    lines.push('');
    lines.push(`Total: ${formatMoney(subtotal, currency)}`);
  }

  lines.push('');
  lines.push('¿Me confirmas disponibilidad y forma de pago?');

  const message = lines.join('\n');
  return {
    href: `https://wa.me/${number}?text=${encodeURIComponent(message)}`,
    message,
  };
}
