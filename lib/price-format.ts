// DD-CAT-V2 M4: pure price helpers shared by the catalog domain and the
// client-safe WhatsApp CTA. No `server-only` import so the PDP/client bundle
// can use them without pulling Prisma.

/** DD-CAT-V2 M4: minor units -> formatted Colombian peso string. */
export function formatPriceCents(cents: bigint | number, currency = 'COP'): string {
  const value = typeof cents === 'bigint' ? cents : BigInt(cents);
  const units = value / 100n;
  const decimals = ((value % 100n) + 100n) % 100n;
  const grouped = units.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const symbol = currency === 'COP' ? '$' : `${currency} `;
  const decimalPart = decimals === 0n ? '' : `,${decimals.toString().padStart(2, '0')}`;
  return `${symbol} ${grouped}${decimalPart}`;
}

export function ensurePesoSign(label: string, currency = 'COP'): string {
  const trimmed = label.trim();
  if (trimmed.length === 0) return trimmed;
  if (currency !== 'COP') return trimmed;
  // Already has a currency marker.
  if (trimmed.startsWith('$') || /^cop\b/i.test(trimmed)) return trimmed;
  return `$ ${trimmed}`;
}

/** DD-CAT-V2 M4: structured price wins; the legacy label is the fallback. */
export function resolveDisplayPrice(
  priceCents: bigint | number | null | undefined,
  priceLabel: string | null,
  currency = 'COP',
): string | null {
  if (priceCents !== null && priceCents !== undefined) {
    return formatPriceCents(priceCents, currency);
  }
  if (priceLabel !== null && priceLabel.trim().length > 0) {
    return ensurePesoSign(priceLabel, currency);
  }
  return null;
}

/**
 * DD-CAT-V2 M4: JS mirror of the SQL parser `catalog_price_label_to_cents`.
 * Total function: malformed or out-of-range labels return `null`, never throw.
 */
const BIGINT_MAX = 9_223_372_036_854_775_807n;
const BIGINT_MIN = -9_223_372_036_854_775_808n;

function isBigIntRange(value: bigint): boolean {
  return value >= BIGINT_MIN && value <= BIGINT_MAX;
}

export function parsePriceLabelToCents(label: string): bigint | null {
  if (typeof label !== 'string') return null;
  const match = /\$\s*([0-9][0-9.,]*)/.exec(label);
  const raw = match?.[1];
  if (raw === undefined || raw.length === 0) return null;
  try {
    let result: bigint;
    if (/,[0-9]{2}$/.test(raw)) {
      const [intPart, decPart] = raw.split(',');
      const units = BigInt(intPart?.replace(/\./g, '') ?? '') * 100n;
      const decimals = BigInt(decPart?.replace(/\./g, '') ?? '');
      result = units + decimals;
    } else {
      result = BigInt(raw.replace(/\./g, '')) * 100n;
    }
    // Mirror the SQL `::BIGINT` casts: out-of-range values are total (null).
    return isBigIntRange(result) ? result : null;
  } catch {
    return null;
  }
}
