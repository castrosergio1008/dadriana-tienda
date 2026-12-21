import 'server-only';

import { PrismaClient } from '@prisma/client';

import {
  collectSelectableSlugs,
  hasSelectableSlug,
  loadProductGalleries,
  loadPublishedCatalog,
  parseLocalImagePath,
  resolveSelections,
  type GalleryRow,
  type ProductCardBadge,
  type ProductCardData,
} from './product-catalog';

// Re-exported so existing consumers (Home carousels, ProductCard) keep the
// same import path while the type lives in the catalog domain.
export type { ProductCardData };

export type HomeContent = {
  hero: {
    headline: string;
    body?: string;
    primaryCta: { label: string; href: string };
  };
  navigation: { label: string; href: string }[];
  commitments: string[];
  whatsappUrl: string | null;
  socials: { label: 'Instagram' | 'Facebook'; url: string }[];
  storesAvailable: boolean;
  selections: {
    masVendidos: ProductCardData[];
    masReferenciados: ProductCardData[];
  };
  /** DD-CAT-02 S2: `app_config.show_prices_in_home`, absent means false. */
  showPricesInHome: boolean;
  legalLinks: { label: string; href: string }[];
};

type SocialLink = HomeContent['socials'][number];
type SocialLabel = SocialLink['label'];
type ConfigKey =
  | 'whatsapp_number'
  | 'instagram_url'
  | 'facebook_url'
  | 'stores'
  | 'selections'
  | 'show_prices_in_home';
type HomeConfig = Partial<Record<ConfigKey, unknown>>;
type UnknownRecord = { readonly [key: string]: unknown };

const APPROVED_HEADLINE = 'Tu belleza, nuestra inspiración.';
const APPROVED_BODY =
  'Descubre productos para cuidar tu piel y cabello con la calidad que mereces.';

const NAVIGATION = [
  { label: 'Piel', href: '/piel' },
  { label: 'Cabello', href: '/cabello' },
  { label: 'Marcas', href: '/marcas' },
  { label: 'Tiendas', href: '/tiendas' },
] as const;

// Approved functional copy, not marketing claims. The WhatsApp item is
// informational: the CTA itself still requires a valid configured number.
const COMMITMENTS = [
  'Cuidado para la piel y el cabello',
  'Atención por WhatsApp',
  'Tiendas físicas',
  'Compra acordada con el asesor',
] as const;

const CONFIG_KEYS: readonly ConfigKey[] = [
  'whatsapp_number',
  'instagram_url',
  'facebook_url',
  'stores',
  'selections',
  'show_prices_in_home',
];

const CONFIG_KEY_SET: ReadonlySet<string> = new Set(CONFIG_KEYS);

const WHATSAPP_NUMBER_PATTERN = /^57\d{10}$/;
const SAFE_SLUG_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;

const SOCIAL_HOSTS: Readonly<Record<SocialLabel, readonly string[]>> = {
  Instagram: ['instagram.com', 'www.instagram.com'],
  Facebook: ['facebook.com', 'www.facebook.com'],
};

// Real profiles supplied by the client (DD-HOME-30). They are approved
// content, not fixtures: they let the footer and the "Síguenos" section render
// before app_config is seeded, and an explicit app_config value still overrides
// them per environment. An invalid configured value keeps degrading to hidden.
const APPROVED_SOCIALS: Readonly<Record<SocialLabel, string>> = {
  Instagram: 'https://www.instagram.com/d_adriana_tienda',
  Facebook: 'https://www.facebook.com/dadrianatienda',
};

type PrismaHolder = { homeContentPrisma?: PrismaClient };
const globalForPrisma = globalThis as typeof globalThis & PrismaHolder;

function getPrismaClient(): PrismaClient {
  globalForPrisma.homeContentPrisma ??= new PrismaClient();
  return globalForPrisma.homeContentPrisma;
}

function isConfigKey(key: string): key is ConfigKey {
  return CONFIG_KEY_SET.has(key);
}

function safeErrorType(error: unknown): string {
  if (error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name)) {
    return error.name;
  }
  return 'UnknownError';
}

// Structured, PII-free degradation log. Never log error messages (a database
// error may embed a connection string), config values or stack traces.
function logDegradation(
  event:
    | 'database_not_configured'
    | 'config_read_failed'
    | 'catalog_read_failed'
    | 'gallery_read_failed',
  requestId: string,
  errorType?: string,
): void {
  console.warn(
    JSON.stringify({
      component: 'loadHomeContent',
      event,
      requestId,
      ...(errorType === undefined ? {} : { errorType }),
    }),
  );
}

function parseWhatsappUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const number = value.trim();
  if (!WHATSAPP_NUMBER_PATTERN.test(number)) return null;
  return `https://wa.me/${number}`;
}

function parseSocialUrl(value: unknown, label: SocialLabel): SocialLink | null {
  if (typeof value !== 'string') return null;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:') return null;
  if (url.port !== '' || url.username !== '' || url.password !== '') return null;
  if (!SOCIAL_HOSTS[label].includes(url.hostname)) return null;

  // A profile link needs no query string or fragment; dropping them removes
  // tracking parameters pasted from the share sheet (DD-HOME-30).
  url.search = '';
  url.hash = '';

  return { label, url: url.toString() };
}

function isConfiguredSocial(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

function buildSocialLink(value: unknown, label: SocialLabel): SocialLink | null {
  // Approved defaults fill only absent or empty configuration; a present but
  // invalid value hides the link instead of falling back (SEC-MVP-012).
  const candidate = isConfiguredSocial(value) ? value : APPROVED_SOCIALS[label];
  return parseSocialUrl(candidate, label);
}

function buildSocials(config: HomeConfig): SocialLink[] {
  const socials: SocialLink[] = [];
  const instagram = buildSocialLink(config.instagram_url, 'Instagram');
  const facebook = buildSocialLink(config.facebook_url, 'Facebook');
  if (instagram !== null) socials.push(instagram);
  if (facebook !== null) socials.push(facebook);
  return socials;
}

function parseStoresAvailable(value: unknown): boolean {
  if (value === true) return true;
  if (Array.isArray(value)) {
    const stores: readonly unknown[] = value;
    return stores.length > 0;
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as UnknownRecord;
    return record.active === true || record.enabled === true;
  }
  return false;
}

/**
 * DD-CAT-02 S2: strict boolean flag. Absent, malformed or false stays off so
 * `HOME-E2E-20` keeps the DD-CAT-01 behaviour. A stored JSON `"true"` string is
 * accepted for operational convenience.
 */
export function parseShowPricesInHome(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === 'string') return value.trim().toLowerCase() === 'true';
  return false;
}

function readNonEmptyString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0 || text.length > maxLength) return null;
  return text;
}

function parseImage(value: unknown): string | null {
  // The allowlist lives in the catalog module so the Home parser and the
  // selection resolver apply exactly the same rule.
  return parseLocalImagePath(value);
}

const CARD_BADGES: ReadonlySet<string> = new Set(['new', 'sale', 'low_stock', 'out_of_stock']);

function parseCardBadge(value: unknown): ProductCardBadge | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && CARD_BADGES.has(value)) return value as ProductCardBadge;
  return null;
}

function parseCardRatingAverage(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 5) {
    return null;
  }
  return Math.round(value * 10) / 10;
}

function parseCardRatingCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1_000_000) {
    return null;
  }
  return value;
}

/** Accepts only a parseable date string; anything else is dropped. */
function parseCardPublishedAt(value: unknown): string | null {
  const text = readNonEmptyString(value, 40);
  if (text === null) return null;
  return Number.isNaN(new Date(text).getTime()) ? null : text;
}

/** DD-CAT-03: the rating block is only emitted when it is statistically meaningful. */
function visibleCardRating(
  average: number | null,
  count: number | null,
): { ratingAverage?: number; ratingCount?: number } {
  if (count !== null && count > 0 && average !== null && count >= 3 && average >= 4) {
    return { ratingAverage: average, ratingCount: count };
  }
  return count !== null && count > 0 ? { ratingCount: count } : {};
}

function parseProduct(value: unknown): ProductCardData | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as UnknownRecord;
  const slug = readNonEmptyString(record.slug, 200);
  const name = readNonEmptyString(record.name, 200);
  const availability = record.availability;

  if (
    slug === null ||
    !SAFE_SLUG_PATTERN.test(slug) ||
    name === null ||
    (availability !== 'available' && availability !== 'out_of_stock')
  ) {
    return null;
  }

  const product: ProductCardData = { slug, name, availability };
  const brand = readNonEmptyString(record.brand, 200);
  const image = parseImage(record.image);
  const priceLabel = readNonEmptyString(record.priceLabel, 100);
  const benefit = readNonEmptyString(record.benefit, 200);
  const presentationLabel = readNonEmptyString(record.presentationLabel, 200);
  const size = readNonEmptyString(record.size, 200);
  const skinTypeLabel = readNonEmptyString(record.skinTypeLabel, 200);
  const compareAtPrice = readNonEmptyString(record.compareAtPrice, 100);
  const publishedAt = parseCardPublishedAt(record.publishedAt);
  const rating = visibleCardRating(
    parseCardRatingAverage(record.ratingAverage),
    parseCardRatingCount(record.ratingCount),
  );
  const badge = parseCardBadge(record.badge);
  if (brand !== null) product.brand = brand;
  if (image !== null) product.image = image;
  if (priceLabel !== null) product.priceLabel = priceLabel;
  if (benefit !== null) product.benefit = benefit;
  if (presentationLabel !== null) product.presentationLabel = presentationLabel;
  if (size !== null) product.size = size;
  if (skinTypeLabel !== null) product.skinTypeLabel = skinTypeLabel;
  if (compareAtPrice !== null) product.compareAtPrice = compareAtPrice;
  if (publishedAt !== null) product.publishedAt = publishedAt;
  if (badge !== null) product.badge = badge;
  Object.assign(product, rating);
  return product;
}

function parseProducts(value: unknown): ProductCardData[] {
  if (!Array.isArray(value)) return [];
  const items: readonly unknown[] = value;
  const products: ProductCardData[] = [];
  for (const item of items) {
    const product = parseProduct(item);
    if (product !== null) products.push(product);
  }
  return products;
}

function parseSelections(value: unknown): HomeContent['selections'] {
  const empty: HomeContent['selections'] = {
    masVendidos: [],
    masReferenciados: [],
  };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return empty;
  }
  const record = value as UnknownRecord;
  return {
    masVendidos: parseProducts(record.mas_vendidos),
    masReferenciados: parseProducts(record.mas_referenciados),
  };
}

/**
 * Pure, DB-free normalization of app_config values. Exported for unit tests;
 * the RSC entry point below is the only consumer in the app.
 */
export function buildHomeContent(config: HomeConfig): HomeContent {
  return {
    hero: {
      headline: APPROVED_HEADLINE,
      body: APPROVED_BODY,
      primaryCta: { label: 'Explorar catálogo completo', href: '#categories-title' },
    },
    navigation: NAVIGATION.map((item) => ({ label: item.label, href: item.href })),
    commitments: [...COMMITMENTS],
    whatsappUrl: parseWhatsappUrl(config.whatsapp_number),
    socials: buildSocials(config),
    storesAvailable: parseStoresAvailable(config.stores),
    selections: parseSelections(config.selections),
    showPricesInHome: parseShowPricesInHome(config.show_prices_in_home),
    // Hidden until the legal routes exist; this is a go-live blocker, not a
    // reason to invent links.
    legalLinks: [],
  };
}

/**
 * Server-only RSC loader. Missing or unreachable configuration degrades to
 * approved static content: no invented data and no internal error details.
 *
 * Curated selections are resolved against the published catalog when they carry
 * at least one slug (RF-CAT-05): orphan or unpublished slugs are omitted with a
 * PII-free log, and the catalog supplies name/brand/availability. A catalog
 * failure degrades to an empty selection, never to a 500 (RNF-CAT-06).
 */
export async function loadHomeContent(): Promise<HomeContent> {
  const requestId = crypto.randomUUID();

  if (!process.env.DATABASE_URL) {
    logDegradation('database_not_configured', requestId);
    return buildHomeContent({});
  }

  let config: HomeConfig;
  try {
    const rows = await getPrismaClient().appConfig.findMany({
      where: { key: { in: [...CONFIG_KEYS] } },
      select: { key: true, value: true },
    });

    config = {};
    for (const row of rows) {
      if (isConfigKey(row.key)) config[row.key] = row.value;
    }
  } catch (error) {
    logDegradation('config_read_failed', requestId, safeErrorType(error));
    return buildHomeContent({});
  }

  const content = buildHomeContent(config);

  // One extra read, only when there is something to resolve (RNF-CAT-01).
  if (hasSelectableSlug(config.selections)) {
    try {
      const catalog = await loadPublishedCatalog(getPrismaClient());
      // Load gallery covers so selection cards can show product images.
      // The price block stays gated separately by `showPricesInHome`.
      let galleries: ReadonlyMap<string, readonly GalleryRow[]> = new Map();
      try {
        galleries = await loadProductGalleries(
          getPrismaClient(),
          collectSelectableSlugs(config.selections),
        );
      } catch (error) {
        // A failed image read must not discard the resolved selection.
        logDegradation('gallery_read_failed', requestId, safeErrorType(error));
      }
      content.selections = resolveSelections(config.selections, catalog, {
        requestId,
        includePrice: content.showPricesInHome,
        galleries,
      });
    } catch (error) {
      logDegradation('catalog_read_failed', requestId, safeErrorType(error));
      content.selections = { masVendidos: [], masReferenciados: [] };
    }
  }

  return content;
}
