// DD-MEDIA-01 section 4.6.2: admin UI API contract shared by the client
// components. This module is client-safe: it only declares wire types and the
// fetch helpers. No server-only module is imported here.

import type { MediaSlotValue } from './media-content';

export type MediaAssignmentDto = {
  slot: MediaSlotValue;
  position: number;
  refKey: string | null;
  alt: string | null;
  /** DD-CAT-V2 M6: product gallery anchor; null for Home. */
  productId?: string | null;
};

/** DD-MEDIA-02: compact folder reference embedded in MediaDto. */
export type MediaFolderRef = { id: string; name: string; slug: string };

/** DD-MEDIA-02: admin folder projection (no deletedAt, no storage keys). */
export type MediaFolderDto = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  position: number;
  imageCount: number;
  createdAt: string;
  updatedAt: string;
};

export type MediaFolderListResponse = {
  items: MediaFolderDto[];
  nextCursor: string | null;
};

export type MediaFolderMutationBody = {
  name?: string;
  slug?: string;
  description?: string | null;
  position?: number;
};

export type MediaItem = {
  id: string;
  url: string;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
  checksum: string;
  alt: string | null;
  /** DD-MEDIA-02: organizational folder; null = "Sin carpeta". */
  folder?: MediaFolderRef | null;
  assignment: MediaAssignmentDto | null;
  /** Every assignment (a hero has two: desktop + mobile), sorted by position. */
  assignments: MediaAssignmentDto[];
};

export type HomeAssignment = {
  mediaId: string;
  slot: MediaSlotValue;
  position: number;
  refKey: string | null;
  alt: string | null;
  effectiveAlt: string | null;
  url: string;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
};

export type MediaListResponse = {
  items: MediaItem[];
  nextCursor: string | null;
};

export type HomeAssignmentsResponse = {
  assignments: HomeAssignment[];
};

export type HomeSelectionEntry = { slug: string };

export type HomeSelectionsDto = {
  masVendidos: HomeSelectionEntry[];
  masReferenciados: HomeSelectionEntry[];
};

export type HomeSelectionProductDto = {
  slug: string;
  name: string;
  brandName: string | null;
  published: boolean;
  available: boolean;
};

export type HomeSelectionsResponse = {
  selections: HomeSelectionsDto;
  showPricesInHome: boolean;
  products: HomeSelectionProductDto[];
};

export type HomeContactConfigResponse = {
  whatsappNumber: string | null;
};

// --- DD-CAT-01 product catalog contract -------------------------------------

/** One ordered product gallery image. Never exposes `storageKey`. */
export type GalleryItemDto = {
  mediaId: string;
  url: string;
  position: number;
  alt: string | null;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
};

// --- DD-CAT-02 product sheet fields -----------------------------------------

export type SkinTypeValue = 'NORMAL' | 'DRY' | 'OILY' | 'MIXED' | 'SENSITIVE' | 'MATURE';
export type UsageTypeValue = 'DAILY' | 'NIGHTLY' | 'WEEKLY' | 'AS_NEEDED';

/** Controlled vocabularies shared by the admin form and the server validator. */
export const SKIN_TYPE_VALUES: readonly SkinTypeValue[] = [
  'NORMAL',
  'DRY',
  'OILY',
  'MIXED',
  'SENSITIVE',
  'MATURE',
];

export const USAGE_TYPE_VALUES: readonly UsageTypeValue[] = [
  'DAILY',
  'NIGHTLY',
  'WEEKLY',
  'AS_NEEDED',
];

/** DD-CAT-V2 M3: one resolved facet value of a product. */
export type ProductAttributeValueDto = {
  attributeCode: string;
  valueCode: string;
  label: string;
};

/**
 * DD-CAT-V2 M5: public variant projection. The allowlist is deliberate:
 * `sku`, `barcode`, `costCents`, `deletedAt` and `createdAt` never leave the
 * server.
 */
export type PublicVariantDto = {
  id: string;
  presentation: string | null;
  priceCents: string | null;
  compareAtPriceCents: string | null;
  isDefault: boolean;
  status: string;
};

/** Admin-only variant projection; still never exposes `storageKey`. */
export type AdminVariantDto = {
  id: string;
  presentation: string | null;
  sku: string | null;
  barcode: string | null;
  priceCents: string | null;
  compareAtPriceCents: string | null;
  costCents: string | null;
  status: string;
  isDefault: boolean;
  position: number;
};

// --- DD-PROD-LINE-01 product lines (client-safe contract) -------------------

export type LineBannerDto = {
  url: string;
  alt: string;
  mediaId: string;
  width: number;
  height: number;
};

/** Public allowlist: no deletedAt, storageKey, brandId internals or audit fields. */
export type ProductLinePublicDto = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  banner: LineBannerDto | null;
  mobileBanner: LineBannerDto | null;
  seoTitle: string | null;
  seoDescription: string | null;
};

/** Admin projection adds operational fields. */
export type ProductLineDto = ProductLinePublicDto & {
  brandId: string;
  isActive: boolean;
  position: number;
  productCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ProductLineListResponse = { items: ProductLineDto[]; nextCursor: string | null };

export type ProductLineMutationBody = {
  slug?: string;
  name: string;
  description?: string | null;
  bannerMediaId?: string | null;
  mobileBannerMediaId?: string | null;
  bannerAlt?: string | null;
  isActive?: boolean;
  position?: number;
  seoTitle?: string | null;
  seoDescription?: string | null;
  brandId?: string | null;
};

/** Minimal line reference embedded in product projections. */
export type ProductLineRefDto = Pick<ProductLinePublicDto, 'id' | 'slug' | 'name'>;

export type ProductDto = {
  id: string;
  slug: string;
  name: string;
  /** DD-CAT-V2 M1: resolved brand name (legacy free-text stays for the window). */
  brand: string;
  brandId?: string | null;
  brandName?: string;
  /** DD-PROD-LINE-01 PL-M1: optional line assignment, omitted when not selected. */
  lineId?: string | null;
  line?: ProductLineRefDto | null;
  shortDescription: string | null;
  description: string | null;
  /** Replaces `howToUse` (DD-CAT-02 expand/contract). */
  instructions: string | null;
  precautions: string | null;
  /** Ordered benefit bullets, 0..5, each <= 140 characters. */
  benefits: string[];
  size: string | null;
  skinTypes: SkinTypeValue[];
  usageTypes: UsageTypeValue[];
  ingredients: string | null;
  priceLabel: string | null;
  /** DD-CAT-V2 M4: structured price; `null` means "not parsed yet". */
  priceCents?: string | null;
  currency?: string;
  taxRateBp?: number;
  publishedAt?: string | null;
  /** DD-CAT-V2 M2: category ids attached to the product. */
  categoryIds?: string[];
  /** DD-CAT-V2 M3: resolved facets. */
  attributeValues?: ProductAttributeValueDto[];
  /** DD-CAT-V2 M5: public variant projection. */
  variants?: PublicVariantDto[];
  available: boolean;
  published: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  gallery: GalleryItemDto[];
  createdAt: string; // ISO
  updatedAt: string; // ISO
};

export type ProductListResponse = {
  items: ProductDto[];
  nextCursor: string | null;
};

export type ProductGalleryResponse = {
  gallery: GalleryItemDto[];
};

export type ApiOk<T> = { ok: true; data: T };
export type ApiErr = {
  ok: false;
  error: { code: string; message: string; details?: unknown };
};
export type ApiResponse<T> = ApiOk<T> | ApiErr;

/** Every admin mutation must carry this header plus a same-origin Origin. */
export const ADMIN_REQUEST_HEADER = 'x-admin-request';

export function isApiError(payload: unknown): payload is ApiErr {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { ok?: unknown }).ok === false
  );
}

/**
 * Presentation layer for server errors (DD-MEDIA-01 §4.6.2): the API envelope
 * carries an English `message` for logs, but the admin UI is Spanish. The
 * dictionary maps the stable `code` to the user-facing copy; an unknown code or
 * a non-envelope payload falls back to the caller-provided generic message.
 */
export const ADMIN_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  UNAUTHORIZED: 'Debes iniciar sesión para continuar.',
  FORBIDDEN: 'No tienes permiso para realizar esta acción.',
  NOT_FOUND: 'No se encontró el recurso solicitado.',
  IDEMPOTENCY_CONFLICT: 'La petición ya fue procesada con otro contenido.',
  SLOT_CONFLICT: 'La posición ya está ocupada en ese slot.',
  TOO_LARGE: 'El archivo supera el tamaño máximo permitido.',
  UNSUPPORTED_TYPE: 'El tipo de archivo no es compatible.',
  INVALID_FILE: 'El archivo no es una imagen válida.',
  INVALID_DIMENSIONS: 'Las dimensiones de la imagen no son válidas.',
  INVALID_IDEMPOTENCY_KEY: 'La clave de idempotencia no es válida.',
  INVALID_CREDENTIALS: 'Usuario o contraseña incorrectos.',
  INVALID_REQUEST: 'La solicitud no es válida.',
  ADMIN_DISABLED: 'El panel de administración está desactivado.',
  UPLOAD_DISABLED: 'La subida de archivos está desactivada.',
  RATE_LIMITED: 'Demasiados intentos. Inténtalo de nuevo más tarde.',
  TURNSTILE_FAILED: 'No se pudo completar la verificación de seguridad.',
  TURNSTILE_UNAVAILABLE:
    'El servicio de verificación no está disponible. Inténtalo de nuevo.',
  STORAGE_FAILED: 'No se pudo guardar el archivo. Inténtalo de nuevo.',
  STORAGE_NOT_CONFIGURED: 'El almacenamiento de imágenes no está configurado.',
  MEDIA_ASSIGNED: 'El medio está asignado y debe desasignarse primero.',
  MEDIA_HOST_INVALID: 'El host de medios no está configurado correctamente.',
  INVALID_SLOT: 'El slot no es válido.',
  INVALID_REF_KEY: 'La clave de referencia no es válida.',
  INVALID_POSITION: 'La posición no es válida.',
  INVALID_ALT: 'El texto alternativo no es válido.',
  INVALID_MEDIA_ID: 'El identificador del medio no es válido.',
  INVALID_ASSIGNMENTS: 'Las asignaciones no son válidas.',
  INVALID_SELECTIONS: 'La selección de productos no es válida.',
  INVALID_PRODUCT: 'Los datos del producto no son válidos.',
  INVALID_SLUG: 'El slug no es válido.',
  SLUG_CONFLICT: 'Ya existe un producto con ese slug.',
  SLUG_IMMUTABLE: 'El slug de un producto publicado no puede cambiar.',
  PRODUCT_NOT_FOUND: 'No se encontró el producto solicitado.',
  PRODUCT_PUBLISHED: 'Solo se puede eliminar un producto en borrador.',
  BRAND_NOT_FOUND: 'No se encontró la marca indicada.',
  CATEGORY_NOT_FOUND: 'No se encontró la categoría indicada.',
  ATTRIBUTE_NOT_FOUND: 'No se encontró el valor de atributo indicado.',
  VARIANT_NOT_FOUND: 'No se encontró la variante indicada.',
  PRICE_INVALID: 'El precio es inválido.',
  BRAND_IN_USE: 'La marca está en uso y no se puede eliminar.',
  CATEGORY_IN_USE: 'La categoría está en uso y no se puede eliminar.',
  INVALID_GALLERY: 'La galería no es válida.',
  INVALID_REVIEW: 'Los datos de la opinión no son válidos.',
  REVIEW_TOO_LARGE: 'La opinión es demasiado larga.',
  UNSUPPORTED_MEDIA_TYPE: 'El formato de la solicitud no es válido.',
  REVIEW_NOT_FOUND: 'No se encontró la opinión solicitada.',
  INVALID_REVIEW_STATUS: 'El estado de la opinión no es válido.',
  REVIEWS_DISABLED: 'Las opiniones están desactivadas.',
  REVIEWS_UNAVAILABLE: 'No se pudo procesar la opinión. Inténtalo de nuevo.',
  // DD-PROD-LINE-01 §4.5: product-line error codes.
  LINE_NOT_FOUND: 'No se encontró la línea indicada.',
  LINE_IN_USE: 'La línea tiene productos asignados y no se puede eliminar.',
  LINE_BRAND_MISMATCH: 'La línea no pertenece a la marca del producto.',
  LINE_SLUG_CONFLICT: 'Ya existe una línea con ese slug.',
  INVALID_LINE: 'Los datos de la línea no son válidos.',
  MEDIA_NOT_FOUND: 'No se encontró el medio indicado.',
  // DD-MEDIA-02: media folder error codes.
  FOLDER_NOT_FOUND: 'No se encontró la carpeta indicada.',
  FOLDER_IN_USE: 'La carpeta tiene imágenes asignadas y no se puede eliminar.',
  FOLDER_SLUG_CONFLICT: 'Ya existe una carpeta con ese slug.',
  INVALID_FOLDER: 'Los datos de la carpeta no son válidos.',
  INTERNAL: 'Ocurrió un error interno. Inténtalo de nuevo.',
};

/** Parses an error envelope into a human-readable Spanish message by code. */
export function apiErrorMessage(payload: unknown, fallback: string): string {
  if (isApiError(payload)) {
    const code = payload.error?.code;
    if (typeof code === 'string') {
      const translated = ADMIN_ERROR_MESSAGES[code];
      if (translated !== undefined) return translated;
    }
  }
  return fallback;
}

export function adminCredentials(init: RequestInit = {}): RequestInit {
  return { ...init, credentials: 'same-origin' };
}

export function jsonAdminRequest(
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body: unknown,
): RequestInit {
  // Omit Content-Type/body when there is no payload (e.g. DELETE with no
  // reassign body) so the server doesn't receive an empty JSON body.
  if (body === undefined) {
    return adminCredentials({
      method,
      headers: { [ADMIN_REQUEST_HEADER]: '1' },
    });
  }
  return adminCredentials({
    method,
    headers: {
      [ADMIN_REQUEST_HEADER]: '1',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

export function multipartAdminRequest(formData: FormData): RequestInit {
  // Do not set Content-Type: the browser adds the multipart boundary.
  return adminCredentials({
    method: 'POST',
    headers: { [ADMIN_REQUEST_HEADER]: '1' },
    body: formData,
  });
}

/**
 * Parses a JSON envelope. A malformed body is not an API error code: it is a
 * transport/contract failure, so it stays out of `ADMIN_ERROR_MESSAGES` and the
 * caller supplies the Spanish fallback. The parser itself is English-only.
 */
export async function parseApiResponse<T>(response: Response): Promise<ApiResponse<T>> {
  try {
    return (await response.json()) as ApiResponse<T>;
  } catch {
    return {
      ok: false,
      error: { code: 'INVALID_RESPONSE', message: 'The response body is not valid JSON.' },
    };
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const mib = bytes / (1024 * 1024);
  if (mib < 1) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${mib.toFixed(2)} MiB`;
}

export function mediaLabel(item: MediaItem): string {
  if (item.alt && item.alt.trim().length > 0) return item.alt;
  const assignment = item.assignments[0] ?? item.assignment;
  if (assignment) {
    const slot = assignment.slot.toLowerCase().replace(/_/g, ' ');
    return `${slot} ${assignment.position}`;
  }
  return `${item.width}×${item.height}`;
}
