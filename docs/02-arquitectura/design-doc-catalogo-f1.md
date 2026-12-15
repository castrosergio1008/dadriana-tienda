# Design Doc: Catálogo de productos — Fase 1 (datos + admin + volcado)

- **Autor:** `forge-architect` (Staff Engineer, APEX FORGE)
- **Estado:** **Approved** — 15-dic-2026 por `apex-forge` (Comandante). La alimentación cotidiana se hace **por el admin**; el volcado inicial (CSV/seed) queda **diferido y opcional**.
- **Fecha:** 15 de diciembre de 2026
- **Decisor:** `apex-forge` (Comandante)
- **ID:** DD-CAT-01
- **Stack:** Next.js 15 (App Router/RSC) · Prisma 6 + PostgreSQL · React 19 · Tailwind v4 · TypeScript strict
- **Relacionados:** `design-doc-media-admin-r2.md` (DD-MEDIA-01, approved), `plan-f1-media-admin.md` (F1 media, cerrada), `plan-f2-admin-ui.md` (F2 media, cerrada), `lib/home-content.ts`, `lib/media-content.ts`, `lib/prototype-highlights.ts`, `docs/04-datos/formato-productos.md`, `docs/04-datos/productos.csv`
- **Decisiones previas que mandan:** `decisiones-comandante.md` C-07 (prefijos `DD-Qn`), C-12 (precedencia documental). No se contradice ninguna C-01…C-15.

> **Resumen ejecutivo (para el cliente).** Hoy el catálogo no existe como dato: solo hay
> 6 productos "fijos" en código, sin precio ni descripción, y la ficha de producto es un
> cartel de "pendiente". Esta fase convierte esos 6 (y los que vengan) en **productos
> administrables**: una tabla en la base de datos, un panel para editarlos y subirles
> fotos, y un volcado inicial desde la planilla que la clienta llene. **No** incluye la
> página de producto ni el botón de compra por WhatsApp (van en Fase 2) y la Home **sigue
> sin mostrar precios**. El cierre de venta sigue siendo WhatsApp.

---

## 1. Contexto y problema

### 1.1 Qué existe hoy (verificado en el repo)

| Hecho | Evidencia |
|---|---|
| Los 6 productos son una constante estática en `lib/prototype-highlights.ts` (`slug`, `name`, `brand`, `image`). Sin precio, descripción, disponibilidad ni SEO. | `lib/prototype-highlights.ts:5-49` |
| La Home consume `ProductCardData` desde `app_config.selections` (`priceLabel` y `availability` son opcionales) y lo normaliza en `lib/home-content.ts`. | `lib/home-content.ts:5-12, 213-265` |
| `ProductCard` ya soporta `priceLabel` y `availability`, pero el Home nunca los alimenta. | `components/ProductCard.tsx:47-54` |
| `/productos/[slug]` es un stub: "Ficha de producto pendiente de publicar". | `app/productos/[slug]/page.tsx` |
| El admin de imágenes (DD-MEDIA-01) ya provee auth, sesiones, rate-limit, auditoría con cadena de hash, librería `Media`, `MediaAssignment`, `AppConfig`, flags y el patrón de envelope de errores. | `lib/admin-*.ts`, `lib/media-*.ts`, `prisma/schema.prisma` |
| `MediaScope.PRODUCT` está reservado; `MediaSlot` no tiene slot de producto. | `prisma/schema.prisma:26-39` |
| `MediaAssignment` tiene `@@unique([scope, slot, position])` y `@@unique([mediaId, scope, slot])`. | `prisma/schema.prisma:78-82` |
| La tienda cierra la venta por WhatsApp; no hay carrito ni checkout. | `formato-productos.md` §H.4 |

### 1.2 El problema

Sin una entidad `Product` no se puede: editar el catálogo sin tocar código, tener precio y
disponibilidad reales, ampliar el catálogo, poblar la ficha de producto, ni conectar la
búsqueda y los listados. Cada cambio de nombre o foto hoy es un commit.

### 1.3 Historia de usuario

- **Como** administradora de D'Adriana, **quiero** dar de alta y editar productos (nombre,
  marca, descripción, precio, disponibilidad, fotos y SEO) en un panel, **para** que el
  catálogo se mantenga sin depender de un desarrollador.
- **Como** visitante, **quiero** que la Home y el catálogo reflejen los productos
  publicados y vigentes, **para** no encontrarme con fichas vacías o productos agotados.
- **Como** negocio, **quiero** que el catálogo sea la fuente de verdad para la ficha, la
  búsqueda y el botón de WhatsApp (fases 2-3), **para** no duplicar contenido.

### 1.4 Alcance de esta fase (lo que sí)

1. Entidad `Product` (mínima) + migración expand/contract.
2. Galería de producto sobre la librería `Media` existente
   (`MediaAssignment(scope=PRODUCT, slot=PRODUCT_GALLERY, refKey=slug, position)`).
3. Ajuste de la unicidad de `MediaAssignment` para permitir `position=1` por producto.
4. API de admin de productos (lista, detalle, crear, editar, publicar/despublicar,
   eliminar, galería) reutilizando auth/CSRF/rate-limit/auditoría.
5. Pantallas `/admin/products` (lista) y `/admin/products/[id]` (edición).
6. Seed idempotente de los 6 productos desde `docs/04-datos/productos.csv`.
7. Cableado del loader de la Home: `app_config.selections` se resuelve contra `products`
   (slugs huérfanos se omiten con log sin PII). La Home **sigue sin precios**.

---

## 2. No-objetivos

| # | No se hace en F1 | Por qué | Dónde se reevalúa |
|---|---|---|---|
| N-F1-1 | **Página de producto (PDP)** en `/productos/[slug]`. Sigue el stub. | Requiere decisión de maqueta, SEO, galería y CTA; es F2. | F2 |
| N-F1-2 | **Botón "Comprar por WhatsApp"** con mensaje prefilled. | Requiere `whatsapp_number` por producto/CTR y copy aprobado; es F2. | F2 |
| N-F1-3 | **Precios estructurados** (`priceCents`, IVA, moneda, `compareAtPrice`). | El acuerdo es precio como texto (`priceLabel`). El modelo de centavos (C-02) queda para cuando exista checkout. | F2/F3, si llega checkout |
| N-F1-4 | **Variantes, inventario, lotes, stock por sede**. | Fuera del mínimo; el modelo documental (FEFO) no aplica sin reserva. | F3+ |
| N-F1-5 | **Reseñas, badges, especificaciones, categorías, marcas como entidad**. | No están en el modelo mínimo acordado. | F3 |
| N-F1-6 | **Búsqueda ni listados** (`/buscar`, `/piel`, `/cabello`, `/marcas`). | Son F3. | F3 |
| N-F1-7 | **Métricas/analytics** (`view_item`, `click_whatsapp`). | Son F3. | F3 |
| N-F1-8 | **Subir los 6 `/products/*.jpg` a R2 ni crear `Media` para los highlights.** | El Home ya sirve esas imágenes locales; moverlas es F3 (backfill). | F3 |
| N-F1-9 | **Checkout, carrito, pagos.** | No existen en este MVP. | No aplica |
| N-F1-10 | **Cambiar el copy de la Home** (títulos, compromisos, hero). | Fuera de alcance; HOME-E2E-20 depende del copy actual. | No aplica |

---

## 3. Requerimientos

### 3.1 Funcionales

| ID | Requerimiento |
|---|---|
| RF-CAT-01 | CRUD de productos: crear, listar, ver, editar, publicar/despublicar, eliminar. |
| RF-CAT-02 | Reglas de integridad: `slug` único; `slug` editable **solo si `published=false`**; `DELETE` prohibido si `published=true`. |
| RF-CAT-03 | Galería de producto ordenada (`position` 1..N) sobre `MediaAssignment` de `scope=PRODUCT`, `slot=PRODUCT_GALLERY`, `refKey=slug`. |
| RF-CAT-04 | El admin reutiliza la sesión, CSRF/Origin, rate-limit y auditoría existentes; registra `product.*` en `admin_audit`. |
| RF-CAT-05 | La Home resuelve `app_config.selections` contra `products` publicados; los slugs huérfanos o no publicados se omiten con log estructurado sin PII. |
| RF-CAT-06 | El precio **no** se muestra en la Home en F1. |
| RF-CAT-07 | Seed idempotente de los 6 productos desde `productos.csv`. |
| RF-CAT-08 | El panel solo es accesible con `MEDIA_ADMIN_ENABLED=true` y sesión válida. |

### 3.2 No funcionales

| ID | Requerimiento | Umbral / evidencia |
|---|---|---|
| RNF-CAT-01 | **Rendimiento:** la Home no añade más de una consulta a `products` por request (memoizada por `React.cache`). | `loadHomeContent` hace 1 lectura de `app_config` + 1 de `products`. |
| RNF-CAT-02 | **Accesibilidad:** listas con `ul/li`, botones con nombre accesible, formularios con `<label>`, cambios de estado con `aria-live="polite"`, foco visible 2 px y `prefers-reduced-motion` respetado. | axe 2.2 AA sin críticas/serias; mismo patrón que el admin de medios. |
| RNF-CAT-03 | **Privacidad:** sin PII en logs ni en el envelope; los `mediaId`/`slug` pueden loguearse (no son PII). | Revisión `forge-sentinel`. |
| RNF-CAT-04 | **Seguridad:** validación de entrada, `slug` con patrón estricto, `alt` ≤ 255, máximo 64 imágenes por galería, `Idempotency-Key` en mutaciones destructivas si aplica. | Tests de contrato. |
| RNF-CAT-05 | **Compatibilidad:** no se rompen `HOME-E2E-20` ni los tests existentes; los que se actualizan lo hacen por el cambio de contrato (slugs huérfanos). | Suite en verde. |
| RNF-CAT-06 | **Presupuesto de error:** un fallo de `products` degrada la Home a `selections` vacío, nunca a 500. | Test de degradación. |
| RNF-CAT-07 | **Migración:** expand/contract; nada destructivo en caliente sin respaldo. | `prisma migrate` + `down.sql`. |

---

## 4. Solución propuesta

### 4.1 Arquitectura

```mermaid
flowchart LR
    subgraph Admin["Panel admin (cliente)"]
      UI_LIST["/admin/products<br/>lista + publicar"]
      UI_EDIT["/admin/products/:id<br/>textos + galería"]
    end

    subgraph API["Route Handlers /api/v1/products"]
      LIST["GET lista"]
      CREATE["POST"]
      DETAIL["GET /:id"]
      PATCH["PATCH /:id"]
      DELETE["DELETE /:id"]
      GALLERY["PUT /:id/gallery"]
    end

    subgraph Domain["Dominio (server-only, puro + persistencia)"]
      SVC["lib/product-catalog.ts<br/>validación, mapeo, resolución"]
      MEDIA["lib/media-content.ts<br/>slots y reglas de asignación"]
      HOME["lib/home-content.ts<br/>buildHomeContent + loadHomeContent"]
    end

    subgraph DB["PostgreSQL"]
      P[("products")]
      MA[("media_assignments")]
      M[("media")]
      AC[("app_config")]
      AU[("admin_audit")]
    end

    subgraph Storefront["Storefront (RSC)"]
      HOME_PAGE["/ (Home)"]
      PDP["/productos/:slug<br/>(F2)"]
    end

    UI_LIST --> LIST
    UI_EDIT --> DETAIL
    UI_EDIT --> PATCH
    UI_EDIT --> GALLERY
    UI_LIST --> CREATE
    UI_LIST --> DELETE
    LIST & CREATE & DETAIL & PATCH & DELETE & GALLERY --> SVC
    SVC --> MEDIA
    SVC --> P
    SVC --> MA
    SVC --> AU
    GALLERY --> M
    HOME_PAGE --> HOME
    HOME --> SVC
    HOME --> AC
    HOME --> P
    PDP -. F2 .-> P
```

**Principio:** la UI nunca consulta Prisma; los route handlers no contienen reglas de
negocio; las reglas puras viven en `lib/product-catalog.ts` y se prueban sin BD. Es el
mismo patrón de `lib/media-content.ts` + `lib/admin-assignments.ts` de DD-MEDIA-01.

### 4.2 Modelo de datos

#### 4.2.1 `Product` (nueva tabla)

```prisma
model Product {
  id               String   @id @default(uuid()) @db.Uuid
  slug             String   @unique @db.VarChar(180)
  name             String   @db.VarChar(200)
  brand            String   @db.VarChar(120) // texto libre en F1 (no FK a Brand)
  shortDescription String?  @db.VarChar(400)
  description      String?  @db.Text          // beneficios + para quién + textura (prose)
  howToUse         String?  @db.Text
  ingredients      String?  @db.Text
  priceLabel       String?  @db.VarChar(60)  // texto: "$ 89.900"
  available        Boolean  @default(true)
  published        Boolean  @default(false)
  seoTitle         String?  @db.VarChar(200)
  seoDescription   String?  @db.VarChar(400)
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
  deletedAt        DateTime? // borrado lógico (DD-CAT-Q6); el listado filtra null

  @@index([published, available])
  @@map("products")
}
```

Decisiones de campos:

- **`brand` como texto.** No existe `Brand` en el runtime y el MVP no la necesita como
  entidad. Se deja como `VarChar(120)`; si F3 crea `Brand`, la migración es un `UPDATE`
  con `brandId` y `onDelete: Restrict`. Alternativa rechazada: crear `Brand` ahora (más
  tablas, más admin, cero beneficio en F1).
- **`priceLabel` texto, no `priceCents`.** El acuerdo con el cliente es precio legible
  ("$ 89.900"); no hay checkout ni IVA por línea. El modelo de centavos (C-02) queda
  diferido. Alternativa rechazada: `BigInt priceCents` + formateo (inventa una
  obligación de moneda/IVA que hoy no existe).
- **Sin `deletedAt`.** F1 no pide borrado lógico; `DELETE` físico solo en borrador.
  Alternativa rechazada: soft delete (filtro extra en todas las consultas, sin necesidad
  hoy). Si F2/F3 lo pide, se añade.
- **`available` + `published` separados.** `published` controla la ficha pública (F2);
  `available` controla el rótulo "Agotado". Son independientes: un producto puede estar
  publicado y agotado.

#### 4.2.2 Galería: activar `PRODUCT_GALLERY`

```prisma
enum MediaSlot {
  HERO_DESKTOP
  HERO_MOBILE
  LOGO
  OG_IMAGE
  EDITORIAL_BANNER
  HIGHLIGHT
  PRODUCT_GALLERY // nuevo en F1
}
```

`MediaAssignment` existente (sin cambios de columna):

```prisma
model MediaAssignment {
  id        String     @id @default(uuid()) @db.Uuid
  mediaId   String     @db.Uuid
  scope     MediaScope @default(HOME)
  slot      MediaSlot
  refKey    String?    @db.VarChar(200) // slug para PRODUCT_GALLERY
  position  Int        @default(0)
  alt       String?    @db.VarChar(255)
  createdAt DateTime   @default(now())
  updatedAt DateTime   @updatedAt

  media Media @relation(fields: [mediaId], references: [id], onDelete: Cascade)

  // F1: la unicidad pasa a depender de refKey para PRODUCT.
  @@unique([scope, slot, refKey, position])
  @@unique([mediaId, scope, slot])
  @@index([slot, position])
  @@map("media_assignments")
}
```

**Por qué cambia la unicidad.** El `@@unique([scope, slot, position])` global actual
impide que dos productos tengan `position=1` en `PRODUCT_GALLERY` (comparten `scope` y
`slot`). Se sustituye por:

1. `@@unique([scope, slot, refKey, position])` → en PRODUCT, `refKey` es el `slug`, así
   que cada producto tiene sus posiciones 1..N. En HOME, `refKey` es `NULL` en la mayoría
   de los slots y Postgres **no** aplica un unique cuando una columna es `NULL`.
2. Índice único **parcial** para HOME, que conserva la regla actual
   ("una imagen por `slot`+`position`") sin afectar a PRODUCT:
   `CREATE UNIQUE INDEX ... WHERE scope = 'HOME'`.

**`@@unique([mediaId, scope, slot)]` se conserva.** Justificación: una imagen pertenece a
un solo slot dentro de un scope. En PRODUCT eso significa que una foto solo puede estar
en la galería de **un** producto; el contenido es específico. Mantiene intacto el
comportamiento del admin de Home y el mapeo de errores `isSlotUniqueViolation` (que ya
reconoce `mediaId_scope_slot`). Alternativa rechazada: relajar a
`[mediaId, scope, slot, refKey]` para reutilizar una foto en varios productos — permite
reutilización, pero complica la UI (¿dónde "vive" la foto?) y la baja de medios. Si el
cliente la pide, es un cambio de una línea en F2/F3.

> **Nota de implementación:** el índice parcial de HOME no se puede declarar con
> atributos de Prisma; se crea en la migración con SQL y queda documentado aquí. No se
> declara un `@@index([scope, slot, position])` no único para no duplicar el índice
> parcial.

#### 4.2.3 SQL de migración (expand/contract)

`prisma/migrations/<timestamp>_add_product_catalog/migration.sql`:

```sql
-- 1) Enum: valor nuevo (expand-only; no se puede eliminar un valor en PG).
ALTER TYPE "MediaSlot" ADD VALUE 'PRODUCT_GALLERY';

-- 2) Tabla products (nueva; no toca las existentes).
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(180) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "brand" VARCHAR(120) NOT NULL,
    "shortDescription" VARCHAR(400),
    "description" TEXT,
    "howToUse" TEXT,
    "ingredients" TEXT,
    "priceLabel" VARCHAR(60),
    "available" BOOLEAN NOT NULL DEFAULT true,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "seoTitle" VARCHAR(200),
    "seoDescription" VARCHAR(400),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- 3) Índices de products.
CREATE UNIQUE INDEX "products_slug_key" ON "products"("slug");
CREATE INDEX "products_published_available_idx" ON "products"("published", "available");

-- 4) Unicidad de asignaciones: PRODUCT por (scope, slot, refKey, position).
CREATE UNIQUE INDEX "media_assignments_scope_slot_refKey_position_key"
    ON "media_assignments"("scope", "slot", "refKey", "position");

-- 5) Unicidad de HOME: índice parcial que sustituye al global.
CREATE UNIQUE INDEX "media_assignments_scope_slot_position_home_key"
    ON "media_assignments"("scope", "slot", "position")
    WHERE "scope" = 'HOME';

-- 6) Contracción: se retira el unique global anterior.
DROP INDEX "media_assignments_scope_slot_position_key";
```

`down.sql` (rollback):

```sql
-- Revertir la unicidad: el unique global solo se recrea si no hay duplicados en HOME.
CREATE UNIQUE INDEX "media_assignments_scope_slot_position_key"
    ON "media_assignments"("scope", "slot", "position");
DROP INDEX "media_assignments_scope_slot_position_home_key";
DROP INDEX "media_assignments_scope_slot_refKey_position_key";

-- products se conserva (no se borra datos en un rollback de esquema). El borrado de la
-- tabla sería un paso explícito y aparte, con respaldo.
```

> **Orden importa:** los índices nuevos se crean antes de borrar el viejo, para que no
> exista una ventana sin unicidad. La migración es idempotente en un entorno limpio.

### 4.3 Dominio: `lib/product-catalog.ts` (nuevo, `server-only`)

Módulo pura + persistencia, sin React:

| Export | Tipo | Responsabilidad |
|---|---|---|
| `parseSlug(value)` | `string \| null` | Patrón `^[A-Za-z0-9_-]{1,180}$`; recorta y rechaza vacío. |
| `parseProductPayload(input)` | `ProductPayload \| ProductContentError` | Valida `name`, `brand`, textos, `priceLabel ≤60`, booleanos. |
| `proposeSlug(name)` | `string` | Normaliza a `kebab-case` (sin acentos, `ñ→n`, guion). No garantiza unicidad. |
| `toProductDto(row)` | `ProductDto` | Fila → DTO sin campos internos. |
| `loadPublishedCatalog(prisma)` | `Promise<Map<string, CatalogCard>>` | `SELECT slug,name,brand,available WHERE published=true`. |
| `resolveSelections(raw, catalog)` | `{ masVendidos, masReferenciados }` | Pura: cruza `app_config.selections` con el catálogo; **omite huérfados/no publicados** con log sin PII. No incluye `priceLabel`. |
| `buildGalleryPayload(input)` | `GalleryPayload \| error` | Valida `mediaIds` (UUID), `alt ≤255`, ≤64 ítems, sin duplicados. |

**Regla de resolución de la Home (RF-CAT-05 / RF-CAT-06):**

```
para cada ítem crudo de app_config.selections:
  slug válido y existe en catalog y published=true
    → emite { slug, name: product.name, brand: product.brand,
              availability: product.available ? 'available' : 'out_of_stock' }
         + hereda `image` del ítem crudo si pasa la allowlist local
         + NUNCA emite `priceLabel`
  si no
    → lo omite y registra { component:'loadHomeContent', event:'selection_slug_orphan',
                            requestId, slug }   // sin PII
```

El `name`/`brand` salen de `products` (fuente de verdad), no del JSON de `app_config`: la
curaduría decide **qué** slugs se muestran; el catálogo decide **cómo se llaman**.

### 4.4 Impacto en `lib/home-content.ts` y `ProductCard`

- `buildHomeContent(config)` (pura) **no cambia**; sigue normalizando `selections` con
  `parseSelections`. Los tests unitarios de esa función siguen verdes.
- `loadHomeContent()` (RSC) sí cambia:
  1. Lee `app_config` como hoy.
  2. Si `config.selections` tiene al menos un ítem con `slug`, llama a
     `loadPublishedCatalog()` y a `resolveSelections()`.
  3. Pasa las selecciones ya resueltas a `buildHomeContent`.
  4. Si `products` falla o `DATABASE_URL` falta → `selections` vacío, log
     `catalog_read_failed` / `database_not_configured`, nunca 500.
  5. **No consulta `products` si `selections` está vacío** (una sola query en el caso
     común del Home actual).
- `ProductCard` y `ProductCardData` **no cambian** en F1. En F2 se alimentarán con
  `priceLabel`/`availability` reales desde `products`.

### 4.5 API del admin

Prefijo protegido: se añade `/api/v1/products` a `PROTECTED_API_PREFIXES` y al `matcher`
de `middleware.ts`. Autenticación: `authenticateRead` (GET) / `authenticateMutation`
(POST/PATCH/PUT/DELETE) + `enforceApiRateLimit` + `assertMediaAdminEnabled`.

| Método y ruta | Body | Respuesta | Códigos |
|---|---|---|---|
| `GET /api/v1/products` | query: `limit` (≤100), `cursor`, `status=all\|published\|draft\|unavailable`, `q` (nombre/marca/slug) | `{ items: ProductDto[], nextCursor }` | 401/403/423/429 |
| `POST /api/v1/products` | `{ slug?, name*, brand*, shortDescription?, description?, howToUse?, ingredients?, priceLabel?, available?, published? }` | `201 ProductDto` | 422 `INVALID_PRODUCT`/`INVALID_SLUG`, 409 `SLUG_CONFLICT` |
| `GET /api/v1/products/[id]` | — | `ProductDto` (con `gallery`) | 404 `PRODUCT_NOT_FOUND` |
| `PATCH /api/v1/products/[id]` | subconjunto de los campos de creación; `slug` opcional | `ProductDto` | 409 `SLUG_IMMUTABLE`/`SLUG_CONFLICT`, 404 |
| `DELETE /api/v1/products/[id]` | — | `204` | 409 `PRODUCT_PUBLISHED`, 404 |
| `PUT /api/v1/products/[id]/gallery` | `{ items: [{ mediaId, alt? }] }` (orden = `position`) | `{ gallery: GalleryItemDto[] }` | 422 `INVALID_GALLERY`/`INVALID_MEDIA_ID`, 404 |

Contratos:

```ts
type GalleryItemDto = {
  mediaId: string;
  url: string;          // nunca storageKey
  position: number;     // 1..N
  alt: string | null;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
};

type ProductDto = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  shortDescription: string | null;
  description: string | null;
  howToUse: string | null;
  ingredients: string | null;
  priceLabel: string | null;
  available: boolean;
  published: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  gallery: GalleryItemDto[];
  createdAt: string;    // ISO
  updatedAt: string;    // ISO
};
```

Reglas de mutación:

- **`PATCH` con `slug`:** si el producto está `published=true` y el slug difiere →
  `409 SLUG_IMMUTABLE`. Si no está publicado, se puede cambiar; la transacción actualiza
  `mediaAssignment.refKey` de `PRODUCT_GALLERY` del slug viejo al nuevo (si existía).
- **`DELETE`:** solo si `published=false`; en la misma transacción se borran las
  `MediaAssignment` de `PRODUCT_GALLERY` con `refKey=slug`. No se borra `Media` (librería
  compartida).
- **`PUT gallery`:** reemplazo completo atómico (`deleteMany` por `refKey` + `create` con
  `position=index+1`). Auditoría `product.gallery.save` con `before`/`after`.
- **Auditoría:** `product.create`, `product.update`, `product.publish`,
  `product.unpublish`, `product.delete`, `product.gallery.save` (actor, `entityType:
  'product'`, `entityId: slug`, `ipHash`, `userAgent`).
- **Códigos nuevos** en `ApiErrorCode` y `ADMIN_ERROR_MESSAGES`:
  `INVALID_PRODUCT`, `INVALID_SLUG`, `SLUG_CONFLICT`, `SLUG_IMMUTABLE`,
  `PRODUCT_NOT_FOUND`, `PRODUCT_PUBLISHED`, `INVALID_GALLERY`.

### 4.6 Pantallas del admin

**`/admin/products` (lista).** Tabla responsiva: nombre, marca, slug, `priceLabel`
(moneda de administración, no pública), estado (`Publicado` / `Borrador`),
disponibilidad (`Disponible` / `Agotado`), nº de imágenes, acciones. Buscador y filtro
por estado. Botones: `Nuevo producto`, `Publicar`/`Despublicar`, `Editar`, `Eliminar`
(con confirmación y deshabilitado si `published`). Paginación "Cargar más" por cursor.

**`/admin/products/[id]` (edición).** Formulario con `label`:
`Nombre*`, `Marca*`, `Slug` (deshabilitado y avisado si `published`), `Descripción corta`,
`Descripción`, `Modo de uso`, `Ingredientes`, `Precio (texto)`, `Disponible`,
`Publicado`, `SEO título`, `SEO descripción`; y el bloque **Galería**: seleccionar medios
de la librería, reordenar con `Subir`/`Bajar`, `alt` por ítem, quitar. `aria-live` para
"Guardado", errores con `role="alert"`, foco visible y sin animaciones que violen
`prefers-reduced-motion`. Se reutiliza `jsonAdminRequest` / `parseApiResponse` /
`apiErrorMessage` de `lib/admin-api.ts`.

`AdminShell` añade el item `Productos` (`/admin/products`).

### 4.7 Seed idempotente

**Fuente única:** `docs/04-datos/productos.csv` (ya existe, hoy vacío). El
`formato-productos.md` queda como **plantilla de captura** para el cliente; el `.csv` es
la fuente operativa porque es parseable, determinista y validable por fila. El volcado se
hará cuando el cliente llene el formato; el plan incluye el mapeo.

Script `prisma/seed-products.mjs` + `npm run products:seed [-- --dry-run|--force]`:

1. Lee y valida el CSV (encabezados exactos, `nombre` y `marca` obligatorios, `slug`
   propuesto si falta, `disponibilidad ∈ {Disponible, Últimas, Agotado, Bajo pedido,
   vacío}`, `precio` ≤ 60).
2. Mapea columnas → `Product`:
   - `nombre → name`, `marca → brand`, `precio → priceLabel`,
     `descripcion_corta → shortDescription`, `modo_de_uso → howToUse`,
     `ingredientes → ingredients`, `seo_title/seo_description → seoTitle/seoDescription`,
     `slug → slug`.
   - `beneficios` + `para_quien` + `textura fragancia` → `description` (texto corrido con
     encabezados, separado por líneas).
   - `disponibilidad` → `available` (`Agotado`/`Bajo pedido` ⇒ `false`; resto ⇒ `true`).
   - `publicado` = `true` (son los 6 del prototipo ya aprobados).
   - **Fuera de F1:** `precio_anterior`, `variantes`, `resenas`, `badge`, `envio`,
     `retracto`, `notas`, `imagenes_adicionales`. Quedan documentados como no-objetivos.
3. **Idempotencia:** por `slug`, `create` si no existe; si existe, **no lo toca** (el admin
   manda). `--force` sobrescribe con auditoría `product.seed` (actor `SYSTEM`). Cada
   ejecución registra en `admin_audit` (`product.seed`, `entityType: 'product'`,
   `entityId: slug`, `before`/`after`).
4. **Guard:** usa `assertLocalDatabaseUrl` salvo `PRODUCT_SEED_ENV=staging|production` con
   `--yes` (opt-in explícito para que `forge-infra` lo ejecute con la URL real). Nunca
   imprime la URL ni secretos; solo tipos de error.
5. Reporte por consola: `creados`, `omitidos`, `fallidos`, `dryRun`.

### 4.8 Alternativas de carga de imágenes del catálogo (resumen)

Se evalúan en §5.3. En F1 la galería se pobla desde el admin; los `/products/*.jpg`
actuales siguen sirviendo el Home local.

---

## 5. Alternativas evaluadas

### 5.1 Alojamiento del catálogo: tabla `products` nueva vs extender `AppConfig`

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. Tabla `products` (elegida)** | Consultable, indexable, con tipos y constraints; escalable a búsqueda/PDP; no mezcla contenido con configuración. | Una tabla y una migración más. | **Gana**: es la fuente de verdad y la que piden F2/F3. |
| B. Guardar productos como JSON en `app_config` | Cero migración; reutiliza `AppConfig`. | Sin constraints, sin índices, sin atomicidad por producto; el admin tendría que sobrescribir el JSON completo ( race); no hay `updatedAt` por producto. | Rechazada: no escala y complica el admin. |
| C. Colección en MongoDB | Flexible. | El stack de este MVP es Prisma/PostgreSQL; introducir Mongo es una desviación injustificada. | Rechazada. |

### 5.2 Galería: `MediaAssignment` compartido vs tabla `ProductMedia` nueva

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. Reutilizar `MediaAssignment` con `scope=PRODUCT` (elegida)** | No crea tabla; reutiliza `Media`, la auditoría y el delete en cascada; `MediaScope.PRODUCT` ya estaba reservado. | Hay que ajustar la unicidad y el `MediaSlot`. | **Gana**: mínimo viable y coherente con DD-MEDIA-01. |
| B. Crear `ProductMedia(productId, mediaId, position)` | FK fuerte a `products`, sin `refKey` string. | Tabla nueva, segunda fuente de asignaciones, más código y más tests; no reutiliza el admin de medios. | Rechazada en F1; se reevalúa si F3 necesita `variantId`/`role`. |
| C. `imageUrl` directo en `products` | Simple. | No reutiliza la librería ni el admin de medios; impide reutilizar y ordenar galería. | Rechazada. |

### 5.3 Fuente del seed: CSV vs markdown vs manual

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. `productos.csv` (elegida)** | Parseable, determinista, validable por fila, ya existe. | Requiere que el cliente llene CSV (o que lo generemos desde el formato). | **Gana**. |
| B. Parsear `formato-productos.md` | El cliente ya conoce ese formato. | Markdown de tablas + texto libre: parseo frágil, difícil de versionar. | Rechazada como fuente operativa; se conserva como plantilla de captura. |
| C. Alta manual en el admin, sin seed | Sin script. | Los 6 se cargan a mano; no es repetible en staging/producción. | Rechazada: no hay idempotencia. |

### 5.4 Unicidad de `MediaAssignment`

| Opción | Pros | Contras |
|---|---|---|
| **A. `@@unique([scope, slot, refKey, position])` + índice parcial HOME (elegida)** | Permite N productos con posiciones 1..N; conserva la regla de Home. | Migración que toca un índice; `isSlotUniqueViolation` debe reconocer el nuevo target. |
| B. Eliminar el unique y validar solo en dominio | Migración trivial. | Sin red de seguridad en BD; dos peticiones concurrentes podrían duplicar. |
| C. `@@unique([scope, slot, position])` con `refKey` siempre no nulo | Una sola restricción. | Rompería HOME (refKey nulo en héroes/logo/OG). |

---

## 6. Riesgos y mitigaciones

| ID | Riesgo | Impacto | Mitigación |
|---|---|---|---|
| DD-CAT-R1 | La nueva consulta a `products` degrada o ralentiza la Home. | Home vacía o lenta. | Solo se consulta si `selections` no está vacío; degradación a `selections` vacío con log; `cache` por request; test de degradación. |
| DD-CAT-R2 | La migración de unicidad falla por duplicados preexistentes en HOME. | Migración rota. | No hay duplicados hoy (el unique global lo impedía); `down.sql`; revisión previa con `SELECT` de duplicados. |
| DD-CAT-R3 | `isSlotUniqueViolation` no reconoce el nuevo target `mediaId_scope_slot` (sin cambios) y sí `scope_slot_refKey_position`. | Errores 500 en lugar de 409. | Actualizar `uniqueTargetFields` en `media-route-utils.ts` y tests. |
| DD-CAT-R4 | Añadir `PRODUCT_GALLERY` a `MEDIA_SLOTS` filtra slots de producto en el admin de Home. | UI confusa / slots mezclados. | Separar `HOME_SLOTS` de `PRODUCT_SLOTS`; `parseSlot` acepta la unión; el filtro del admin de medios usa `HOME_SLOTS`. |
| DD-CAT-R5 | El slug cambia estando publicado y rompe URLs/SEO. | Fichas 404. | `SLUG_IMMUTABLE` (409); el admin deshabilita el campo; test. |
| DD-CAT-R6 | El seed pisa ediciones del admin. | Pérdida de contenido. | `create-if-missing` por defecto; `--force` auditado; reporte. |
| DD-CAT-R7 | El seed escribiría en producción por error. | Datos corruptos. | `assertLocalDatabaseUrl` salvo `PRODUCT_SEED_ENV` + `--yes`; sin secretos en logs. |
| DD-CAT-R8 | El catálogo filtra las selecciones de la Home y rompe E2E dinámicos. | Tests en rojo. | Actualizar `home-dynamic.spec.ts` y el test de integración para sembrar `products` fixture; documentado en el plan F1. |
| DD-CAT-R9 | Imágenes de galería sin `alt`. | A11y. | `alt` obligatorio en la galería (o heredado de `Media.alt`) y avisado en la UI. |
| DD-CAT-R10 | Cambiar `refKey` (slug) deja huérfanas asignaciones. | Galería vacía. | La transacción de `PATCH` reescribe `refKey` de `PRODUCT_GALLERY`. |
| DD-CAT-R11 | El admin de productos queda sin flag propio. | Confusión de alcance. | Se documenta que reutiliza `MEDIA_ADMIN_ENABLED`; si el cliente lo pide, F2 añade `PRODUCT_ADMIN_ENABLED`. |
| DD-CAT-R12 | Precio como texto invalida futura lógica de ordenación/promo. | Deuda. | Documentado: el precio estructurado es F2/F3; la F1 no ordena por precio. |

---

## 7. Estrategia de testing

`forge-qualis` define y valida; el que construye escribe. Umbrales del DoD: cobertur global ≥70 % y `lib/**` ≥70 %; los módulos nuevos (`lib/product-catalog.ts`) ≥90 % de líneas y ramas críticas.

| Capa | Qué se prueba | Quién lo valida |
|---|---|---|
| **Unitaria** | `parseSlug`, `proposeSlug`, `parseProductPayload`, `resolveSelections` (huérfano, no publicado, herencia de `image`, ausencia de `priceLabel`), `buildGalleryPayload`, mapeo CSV→`Product`, `MEDIA_SLOTS`/`HOME_SLOTS`/`PRODUCT_SLOTS`, `uniqueTargetFields` con el nuevo constraint. | `forge-reviewer` |
| **Integración (PG efímero)** | CRUD `products`; unicidad de slug; `SLUG_IMMUTABLE`; `DELETE` de publicado → 409; galería (create/replace/orden/ borrado en cascada); actualización de `refKey` al cambiar slug; seed idempotente (create-if-missing, `--force`, dry-run); `loadHomeContent` resuelve y degrada; constraint de `media_assignments` (dos productos con `position=1`; HOME con duplicado → error). | `forge-reviewer` + `forge-qualis` |
| **E2E admin (Playwright)** | Login → lista → crear → editar textos → publicar → intentar editar slug (bloqueado) → galería (añadir, reordenar, quitar) → despublicar → eliminar. axe 2.2 AA. | `forge-qualis` |
| **E2E storefront** | `HOME-E2E-20` **intacto**; nuevo: una selección con slug huérfano se omite y el carrusel no se renderiza; una selección con producto publicado se renderiza sin precio. | `forge-qualis` |
| **Contrato** | Envelope `{ok,data}` / `{ok:false,error:{code,message}}`, `requestId`, `Cache-Control: private, no-store`, sin `storageKey` ni stacks. | `forge-sentinel` |
| **Seguridad** | Sin PII en logs; `alt` ≤255; `slug` patrón estricto; mutaciones sin cabecera → 403; sin sesión → 401. | `forge-sentinel` |

> **Regresión obligatoria:** `npm run typecheck`, `npm run lint`, `npm test`,
> `npm run test:integration`, `npm run build`, `npm run check:bundle`. Los tests que se
> actualizan por el cambio de contrato (`home-content.test.ts`,
> `home-content.integration.test.ts`, `home-dynamic.spec.ts`, `media-content.test.ts`,
> `media-route-utils.test.ts`, `admin-guard.test.ts`, `middleware.integration.test.ts`)
> deben reflejar el nuevo comportamiento, no debilitarse.

---

## 8. Rollout y rollback

### 8.1 Rollout (con respeto y monitoreo)

1. **Migración** en staging: `prisma migrate deploy` (crea `products`, añade
   `PRODUCT_GALLERY`, cambia la unicidad). Verificar con un `SELECT` que no hay
   duplicados en HOME antes del `DROP`.
2. **Seed** en staging: `npm run products:seed -- --dry-run` → revisión →
   `npm run products:seed` (con `PRODUCT_SEED_ENV=staging`). Verificar 6 productos.
3. **Admin:** con `MEDIA_ADMIN_ENABLED=true`, smoke E2E admin en staging.
4. **Home:** `PRODUCT_CATALOG` no requiere flag; el loader degrada si `products` falla.
   Verificar `HOME-E2E-20` y el E2E dinámico en staging.
5. **Producción:** migración + seed + verificación; sin bustos: no se activa la PDP ni el
   CTA (F2). La Home sigue igual para el visitante salvo que `app_config.selections`
   tenga slugs que ahora se validan.

No aplica canary de tráfico (no hay cambio de comportamiento público visible en F1 salvo
la curaduría). Aplica **feature flag operativo** (`MEDIA_ADMIN_ENABLED`) para el panel.

### 8.2 Rollback

| Paso | Acción | Tiempo |
|---|---|---|
| 1 | Desactivar el panel: `MEDIA_ADMIN_ENABLED=false` (los endpoints responden 423). | < 1 min |
| 2 | Revertir el seed: `DELETE FROM products WHERE slug IN (...)` con la lista del reporte (o despublicar). | < 1 min |
| 3 | Revertir la migración: `prisma migrate deploy` con la versión anterior (`down.sql`); recrea el unique global y borra los índices nuevos. | < 2 min |
| 4 | `PRODUCT_GALLERY` queda como valor de enum sin uso (PG no permite borrarlo; es inofensivo). | — |
| 5 | La Home vuelve a `buildHomeContent(config)` sin resolución si `products` no existe (degrada con log). | — |

El rollback no toca `media_assignments` de HOME ni `app_config`: no hay pérdida de
contenido del Home.

---

## 9. Métricas de éxito

| Métrica | Fuente | Meta |
|---|---|---|
| Productos publicados con datos completos (nombre, marca, descripción, precio, disponibilidad, SEO). | `products` + reporte del seed. | 6/6 (100 %) al cierre de F1. |
| Galerías pobladas (≥1 imagen) en los productos publicados. | `media_assignments` `scope=PRODUCT`. | ≥ 80 % en F1; 100 % antes de F2. |
| `HOME-E2E-20` y suite storefront. | CI. | Verde; 0 regresiones. |
| Slugs huérfanos en `app_config.selections`. | log `selection_slug_orphan` + contador. | 0 tras el volcado (o justificados). |
| Errores 5xx en `/api/v1/products`. | Logs estructurados `request_failed`. | 0 en staging. |
| Cobertura de `lib/product-catalog.ts`. | Vitest coverage. | ≥ 90 %. |
| Tiempo del admin de productos (lista < 1 s en staging). | RUM / cronómetro en E2E. | Sin regresión > 10 %. |
| Auditoría: 100 % de mutaciones de producto con `admin_audit`. | `admin_audit` `entityType='product'`. | 100 %. |

---

## 10. Preguntas abiertas — **resueltas (15-dic-2026)**

| ID | Decisión |
|---|---|
| DD-CAT-Q1 | La clienta llena el formato, pero la **alimentación se hace por el admin**; el seed/CSV queda **diferido y opcional** (no bloquea F1). |
| DD-CAT-Q2 | El precio **no** se muestra en la Home (`HOME-E2E-20` intacto); solo en la ficha (F2). |
| DD-CAT-Q3 | La galería usa **solo la librería `Media` (R2)**. |
| DD-CAT-Q4 | `brand` como texto; se evalúa como entidad en F3. |
| DD-CAT-Q5 | **No** se reutiliza una imagen en varios productos (`@@unique([mediaId, scope, slot])` se conserva). |
| DD-CAT-Q6 | **Borrado lógico** (`deletedAt`), no físico. |
| DD-CAT-Q7 | Slug **propuesto automático**, editable solo en borrador. |
| DD-CAT-Q8 | Rótulo «Consulta disponibilidad por WhatsApp». |
| DD-CAT-Q9 | Flag compartido `MEDIA_ADMIN_ENABLED`; deuda documentada. |

---

## 11. Traza de decisiones (D-F1)

| ID | Decisión |
|---|---|
| DD-CAT-D1 | F1 = datos + admin + seed; PDP y CTA de WhatsApp quedan fuera. |
| DD-CAT-D2 | `Product` mínimo: sin variantes, precios estructurados, inventario, reseñas ni checkout. |
| DD-CAT-D3 | `brand` texto, `priceLabel` texto, `available`/`published` booleanos. |
| DD-CAT-D4 | Galería = `MediaAssignment(scope=PRODUCT, slot=PRODUCT_GALLERY, refKey=slug, position)`. |
| DD-CAT-D5 | Unicidad: `@@unique([scope, slot, refKey, position])` + índice parcial HOME; se conserva `@@unique([mediaId, scope, slot])`. |
| DD-CAT-D6 | `slug` editable solo si `published=false`; `DELETE` prohibido si `published=true`. |
| DD-CAT-D7 | La Home resuelve `selections` contra `products`; huérfanos se omiten con log sin PII; sin precios. |
| DD-CAT-D8 | Seed idempotente `create-if-missing` desde `productos.csv`; `--force` auditado. |
| DD-CAT-D9 | Reutiliza auth/CSRF/rate-limit/auditoría y `MEDIA_ADMIN_ENABLED`; sin flag nuevo. |
| DD-CAT-D10 | Documentación en español (el cliente la lee); código y identificadores en inglés. |

---

## 12. Deuda de F1 (hallazgos del review, 15-dic-2026)

Evidencia de la construcción: `typecheck` y `lint` limpios · **503** unit · **103** integración (PostgreSQL local, con las migraciones aplicadas) · E2E storefront 92 · admin 22 · dynamic 5.

- **D-F1-1 (media):** el slug de un producto **borrado lógico** no se puede reutilizar (la fila conserva `products_slug_key`). **Decisión:** se documenta como restricción; si el cliente lo pide, se libera/renombra el slug al borrar.
- **D-F1-2 (media, accesibilidad):** el `alt` de galería es opcional y no se hereda de `Media.alt`. Pendiente exponer `effectiveAlt = alt ?? media.alt` en el DTO de galería.
- **D-F1-3 (low):** `DELETE` no captura `P2025` (carrera → 500 en vez de 404); el `PUT` de galería no revalida `deletedAt` dentro de la transacción; `routeErrorResponse` sin rama para `ProductContentError`; `readJsonBody` sin tope de cuerpo; `ADMIN_IP_HASH_SALT` sin fail-closed en producción; `PATCH {}` audita un no-op; `down.sql` sin prueba automática.
- **D-F1-4 (nits):** comodines `%`/`_` en `q`; `try/catch` muerto en `product-pagination.ts`; slugs inválidos no se loguean como huérfanos.

La deuda no bloquea F1; se resuelve antes de F2 (ficha) o cuando el cliente lo pida.
