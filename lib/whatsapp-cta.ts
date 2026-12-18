// DD-CAT-02 section 4.3.3: deterministic WhatsApp order CTA.
//
// Pure module (no `server-only`, no Node API) so the PDP server component and
// unit tests can share it. The message never carries PII or tracking parameters.

export type WhatsappCta = {
  href: string;
  label: string;
  message: string;
};

import { formatPriceCents } from './price-format';

export type WhatsappCtaInput = {
  /** Already validated `^57\d{10}$`; `null` hides the button. */
  whatsappNumber: string | null;
  name: string;
  brand: string | null;
  priceLabel: string | null;
  /** DD-CAT-V2 M4: structured price wins over the legacy label. */
  priceCents?: bigint | number | null;
  currency?: string;
  available: boolean;
};

const WHATSAPP_NUMBER_PATTERN = /^57\d{10}$/;
const MAX_MESSAGE_LENGTH = 400;
const MAX_NAME_LENGTH = 120;

/**
 * Truncates the product name to the budget without cutting a word in half.
 * The ellipsis is part of the returned length.
 */
function truncateName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= MAX_NAME_LENGTH) return trimmed;
  const slice = trimmed.slice(0, MAX_NAME_LENGTH - 1);
  const lastSpace = slice.lastIndexOf(' ');
  const base = lastSpace > 0 ? slice.slice(0, lastSpace) : slice;
  return `${base.trimEnd()}…`;
}

function buildMessage(
  input: WhatsappCtaInput,
  name: string,
  includePrice: boolean,
): string {
  const brand = input.brand?.trim() ?? '';
  const price =
    input.priceCents !== null && input.priceCents !== undefined
      ? formatPriceCents(input.priceCents, input.currency ?? 'COP')
      : (input.priceLabel?.trim() ?? '');
  const product = brand.length > 0 ? `${name} de ${brand}` : name;

  if (!input.available) {
    return `Hola, ¿tienes disponibilidad de ${product}?`;
  }

  const pricePart = includePrice && price.length > 0 ? ` (${price})` : '';
  return `Hola, quiero comprar ${product}${pricePart}.`;
}

/**
 * Builds the CTA or returns `null` when there is no valid WhatsApp number.
 * The message is deterministic: product name, brand and reference price.
 */
export function buildWhatsappCta(input: WhatsappCtaInput): WhatsappCta | null {
  const number = input.whatsappNumber?.trim() ?? '';
  if (!WHATSAPP_NUMBER_PATTERN.test(number)) return null;

  const name = input.name.trim();
  if (name.length === 0) return null;

  let message = buildMessage(input, name, true);
  if (message.length > MAX_MESSAGE_LENGTH) {
    // Drop the price first; the product identity matters more than the amount.
    message = buildMessage(input, name, false);
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    message = buildMessage(input, truncateName(name), false);
  }

  const label = input.available
    ? 'Comprar por WhatsApp'
    : 'Consulta disponibilidad por WhatsApp';

  return {
    href: `https://wa.me/${number}?text=${encodeURIComponent(message)}`,
    label,
    message,
  };
}