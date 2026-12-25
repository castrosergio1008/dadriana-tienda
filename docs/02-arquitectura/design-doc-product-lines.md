# Design Doc: Líneas de producto (`ProductLine`) y conexión con el catálogo

| Campo | Valor |
|---|---|
| **Autor** | `forge-architect` (Staff Engineer, APEX FORGE) |
| **Estado** | **Approved** — aprobado por el Comandante en la fase de diseño; el código posterior pasa por las fases 3–8 del pipeline (`forge-reviewer`, `forge-sentinel`, `forge-qualis`, `forge-infra`) |
| **Fecha** | 23 de diciembre de 2026 |
| **Decisor** | `apex-forge` (Comandante) |
| **ID** | DD-PROD-LINE-01 |
| **Stack** | Next.js 15 (App Router/RSC) · Prisma 6 + PostgreSQL · React 19 · Tailwind v4 · TypeScript strict |
| **Relacionados** | `design-doc-catalogo-v2.md` (DD-CAT-03, **manda en todo lo no contradicho aquí**), `decisiones-comandante.md` C-01…C-15, `design-doc-catalogo-f1.md` (DD-CAT-01), `design-doc-catalogo-f2.md` (DD-CAT-02) |
| **Precedencia** | `decisiones-comandante.md` > DD-CAT-03 > este DD > artefactos de dominio. Este DD **no modifica** `Category`, `Brand`, `MediaAssignment`, precios (`priceCents`, C-02) ni el flujo de WhatsApp |
| **Regla de oro** | Ninguna línea de código de producción ni migración se escribe antes de este documento en **Approved**. El SQL de §4.4 es **de referencia**: cada carpeta de migración es el diff del schema Prisma **más** SQL manual adjunto, y **§4.4 manda en la parte manual** |

---

## Resumen ejecutivo (español, para el cliente)

BellSkin vende hoy un catálogo plano. El cliente quiere agrupar productos en **líneas comerciales**
(«Cremas», «Mascarillas naturales», etc.) sin mezclarlas con el árbol de categorías taxonómico que ya
existe (`Category`). Cada producto pertenece a **una sola línea**, cada línea pertenece a **una sola
marca**, y cada línea tendrá su propio banner y descripción para una futura landing `/lineas/[slug]`.

La decisión central es **no reutilizar `Category`, no crear una tabla puente N:M y no inventar las 33
líneas en la migración**. Se crea `product_lines` con FK obligatoria a `brands`, se añade
`products.lineId` **nullable** con una FK compuesta `(lineId, brandId)` que garantiza en la propia
base de datos que un producto jamás pueda asignarse a una línea de otra marca, y se entrega un
mecanismo de carga **incremental línea por línea** (tabla de preparación + función SQL por lotes,
re-executable sin duplicar nada). Así el cliente puede crear «Cremas», asignar sus productos y verlos
filtrables de inmediato `?line=cremas`, sin esperar a que estén las 33 líneas.

El alcance de este documento prioriza **base de datos + contratos de dominio/API que habilitan el
resto**, más el filtro `?line=` y el selector de línea en admin. **La landing `/lineas/[slug]` y la
PLP completa con todos los filtros (uso, tipo de piel, precio y disponibilidad en la tienda) son
Fase 2**, con sus contratos ya definidos aquí para que no haya que rehacer el modelo. `lineId` no
pasa a `NOT NULL` en base de datos mientras exista carga parcial; la obligatoriedad a nivel de
aplicación y su contracción se deciden por separado tras el 100 % de la carga.

---

## 1. Contexto y problema

### 1.1 Qué existe hoy (verificado en el repo)

| Hecho | Evidencia |
|---|---|
| PostgreSQL + Prisma; `Brand`, `Category` (árbol prof. máx. 5), `ProductCategory`, `Attribute`/`AttributeValue`/`ProductAttributeValue`, `ProductVariant`, `Media`, `MediaAssignment`, `Product`, `Review`, `AppConfig`, `AdminAudit` (hash chain), `AdminSession`, `RateLimitEvent`. | `prisma/schema.prisma` |
| `Brand` y `Category` usan **unicidad parcial de slug en SQL** (`WHERE deleted_at IS NULL`): borrar lógico libera el slug (DD-CAT-03 D-V2-12). | `prisma/migrations/20261218000000_add_brands/migration.sql:21`, `..._add_categories/migration.sql:24` |
| `Product` tiene `brandId` (FK `Restrict`, nullable hasta contracción), `brand` legacy, `skinTypes`, `usageTypes` (GIN), `priceCents BIGINT` (COP, IVA incluido 1900 bp), `available`, `published`, `publishedAt`, `deletedAt`, `ratingAverage`, `ratingCount`, `compareAtPrice`, `stockCount`. **No tiene `lineId`.** | `prisma/schema.prisma:306-367` |
| `Media` es la biblioteca canónica: `url` es materialización de `https://${host}/${storageKey}`, con `alt`, `mimeType`, dimensiones y `checksum`. `MediaAssignment` liga medios a slots de Home y a galerías de producto (`PRODUCT_GALLERY`). | `prisma/schema.prisma:26-94` |
| `lib/product-catalog.ts` (`server-only`) concentra `PRODUCT_RULES`, `ProductPayload`, `ProductPatchPayload`, `ProductRow`, `ProductDto`, `parseProductPayload`, `parseProductPatchPayload`, `toProductDto`, `loadPublishedCatalog`, `buildProductCardData`, `ProductPageProduct`, `toProductPageProduct`, `loadPublishedProductBySlug`, `buildCrossSell`. | `lib/product-catalog.ts` |
| `lib/product-form.ts` (client-safe) y `lib/admin-api.ts` definen `ProductFormState`, `ProductPatchBody` y los DTOs del admin. | `lib/product-form.ts`, `lib/admin-api.ts` |
| Admin de productos: `GET/POST /api/v1/products`, `GET/PATCH/DELETE /api/v1/products/[id]`, `PUT /api/v1/products/[id]/gallery`; listado con cursor `(createdAt, id)` y `?status=&q=`. | `app/api/v1/products/route.ts`, `app/api/v1/products/[id]/route.ts`, `lib/product-pagination.ts` |
| `/buscar` y `/marcas` son páginas placeholder («Catálogo pendiente de publicar»). No hay PLP ni `/lineas/[slug]`. | `app/(storefront)/buscar/page.tsx`, `app/(storefront)/marcas/page.tsx` |
| `DELETE /api/v1/media/[id]` borra **primero el objeto de almacenamiento** y luego la fila, con pre-check de `assignments` y fallback `MEDIA_ASSIGNED` ante violación de FK. | `app/api/v1/media/[id]/route.ts:147-228` |
| Harness de integración aplica migraciones con `splitSqlStatements` (dollar-quoting aware, `DO $$` soportado) y lista explícita de migraciones + `DROP` en orden de FK. | `tests/integration/helpers/media-admin-harness.ts`, `tests/integration/helpers/sql-splitter.ts` |
| Convención de migraciones: `YYYYMMDDHHMMSS_nombre/migration.sql` + `down.sql`; índices parciales y CHECKs en SQL manual; expand/contract con backfill por lotes, guardián de estancamiento y aserción final. | `prisma/migrations/2026121800000{0..5}_*`, `design-doc-catalogo-v2.md` §4.4 |

### 1.2 El problema y las historias de usuario

1. **Agrupación comercial sin taxonómía**: las categorías (`/piel`, `/cabello`) responden a «qué es /
   para qué parte del cuerpo», mientras que una línea («Cremas», «Mascarillas naturales») responde a
   «colección comercial de la marca». Forzar líneas dentro de `Category` mezcla dos conceptos y
   contamina `path`/`depth` y `ProductCategory`.
2. **Carga incremental real**: son **33 líneas y 103 productos**, y el cliente carga línea por línea.
   Un backfill "big bang" o un `NOT NULL` inmediato bloquearía la operación hasta completar las 33.
3. **Comunicación con el catálogo**: la línea debe ser un filtro del catálogo general junto a uso,
   tipo de piel, precio y disponibilidad, y debe alimentar la futura landing con banner y descripción.
4. **Integridad marca ↔ línea ↔ producto**: con múltiples marcas soportadas (`Brand`), un producto
   BellSkin no puede quedar enlazado a una línea de otra marca, ni por admin ni por un script de carga.

- **Como operadora**, quiero crear una línea con su banner y descripción, asignarle sus productos y
  filtrarlos de inmediato, **para** publicar avances parciales sin esperar a las 33 líneas.
- **Como clienta**, quiero filtrar el catálogo general por línea y combinarlo con uso, tipo de piel,
  precio y disponibilidad, **para** encontrar el producto en ≤3 interacciones (CAT-02).
- **Como arquitecto/operador**, quiero que la BD impida asignar una línea de otra marca, **para** no
  depender de la disciplina de scripts o formularios.

---

## 2. No-objetivos

| # | No se hace en este DD | Por qué | Dónde se reevalúa |
|---|---|---|---|
| N-PL-1 | **Landing `/lineas/[slug]` (UI, banner render, SEO de página)**. | Este DD entrega el **dato** (banner, descripción, SEO, slug) y el contrato de consulta; la UI es Fase 2. | Fase 2 (DD de storefront de líneas) |
| N-PL-2 | **PLP completa de catálogo general con la UI de todos los filtros** (uso, tipo de piel, precio, disponibilidad). | Este DD prioriza BD + contratos; el parseo y la consulta `?line=` + facetas se especifican aquí y se construyen en Fase 2. | Fase 2 |
| N-PL-3 | **`products.lineId NOT NULL` en base de datos ni obligatoriedad a nivel de aplicación en el Release 1**. | Carga parcial: forzar `NOT NULL` impediría crear/asignar línea por línea. | Release 2, tras 100 % de carga + decisión del Comandante (§4.4) |
| N-PL-4 | **Reemplazar o migrar `Category`, `ProductCategory`, `Attribute` o `skinTypes`/`usageTypes`**. | La línea es colección comercial, no categoría ni faceta; DD-CAT-03 D-V2-05 mantiene la convivencia. | — |
| N-PL-5 | **Tabla puente `product_lines_products` (N:M) ni jerarquía de líneas**. | Cardinalidad confirmada 1:N (un producto, una sola línea). | Solo si el cliente cambia la regla de negocio |
| N-PL-6 | **Cambiar precios, moneda, IVA, CTA de WhatsApp, reseñas ni Home**. | RNF-F2-01 y E2E actuales deben quedarse en verde; C-02 manda. | — |
| N-PL-7 | **Edición visual del banner dentro del admin de líneas ni nuevos `MediaSlot`**. | Se reutiliza `Media` por FK directa y el picker existente; ver §4.3 D-PL-04 y §5. | Fase 2 si se requiere recorte/roles de imagen |
| N-PL-8 | **Automatizar la carga de los 33 nombres / 103 asignaciones desde un archivo externo aún no entregado**. | El cliente aportará el listado línea por línea; la migración **no inventa** datos (§4.4). | Operación incremental con `product_line_import` |
| N-PL-9 | **Cambiar `prototipo/`**. | Referencia histórica fuera de alcance (DD-CAT-03 N-V2-12). | — |

---

## 3. Requerimientos

### 3.1 Funcionales

| ID | Requerimiento |
|---|---|
| RF-PL-01 | Nueva entidad `ProductLine` → tabla `product_lines`: `id`, `brandId` obligatorio, `slug`, `name`, `description`, `bannerMediaId`, `bannerAlt`, `isActive`, `position`, `seoTitle`, `seoDescription`, `createdAt`, `updatedAt`, `deletedAt`. |
| RF-PL-02 | `products.lineId` nullable con FK a `product_lines`. Un producto pertenece a **a lo sumo una** línea; una línea pertenece a **una** marca. |
| RF-PL-03 | Integridad marca-línea-producto: `lineId` no nulo exige `products.brandId` no nulo e igual a `product_lines.brandId`, **garantizada en BD** (CHECK + FK compuesta) y **validada en API** (`409 LINE_BRAND_MISMATCH`). |
| RF-PL-04 | `slug` de línea único **parcial** `WHERE deleted_at IS NULL` (misma convención que `brands`/`categories`). Borrar lógico libera el slug; borrar una línea con productos activos se rechaza con `409 LINE_IN_USE`. |
| RF-PL-05 | Carga incremental línea por línea sin "big bang": la migración no inserta líneas ni asignaciones inventadas; expone tabla de preparación + función por lotes idempotente y re-executable, más CRUD admin. |
| RF-PL-06 | Contratos de dominio/API: `lineId` en `ProductPayload`, `ProductPatchPayload`, `ProductRow`, `ProductDto`, `ProductFormState`, `ProductPatchBody`; `ProductLineDto` con allowlist; alta/edición/baja/listado de líneas. |
| RF-PL-07 | Filtro `?line=` en el listado admin de productos y en el contrato de consulta del catálogo público, combinable con uso, tipo de piel, precio y disponibilidad. |
| RF-PL-08 | Toda mutación de línea y todo cambio de `products.lineId` escribe `AdminAudit` con `before`/`after`, conservando la hash chain (SEC-017). |
| RF-PL-09 | Un medio usado como banner de línea no puede borrarse mientras esté referenciado (`MEDIA_ASSIGNED`, OB-8), antes de borrar el objeto de almacenamiento. |
| RF-PL-10 | Cero PII nueva; el DTO público de línea no expone `storageKey`, `deletedAt` ni campos internos. |

### 3.2 No funcionales

| ID | Requerimiento | Umbral / evidencia |
|---|---|---|
| RNF-PL-01 | **Expand/contract puro** con `migration.sql` + `down.sql`; nunca `db push`; sin `NOT NULL` destructivo en el Release 1. | Revisión `forge-reviewer` + `forge-infra` |
| RNF-PL-02 | **Backfill por lotes** (≤200 filas por lote por defecto, ≤1000), idempotente, con `FOR UPDATE SKIP LOCKED`, guardián de estancamiento y errores por fila sin abortar el lote. | `catalog_promote_product_lines()` + tests de migración |
| RNF-PL-03 | **Compatibilidad de tests**: todo campo nuevo en `ProductRow`/`ProductDto`/`ProductFormState`/`ProductPatchBody` es **opcional**; si la fila no lo selecciona, el DTO **omite la clave** para no romper `toEqual` existentes. | `npm test` en verde sin reescribir contratos previos |
| RNF-PL-04 | **Fechas nuevas `TIMESTAMP(3)` + `DateTime`**; `product_lines` usa snake_case con `@map` (convención DD-CAT-03), `products.lineId` usa camelCase (columna existente). Gate `prisma migrate diff`. | CI |
| RNF-PL-05 | **Rendimiento**: ≤800 SKUs y 33 líneas; el filtro `?line=` usa `product_lines_slug_key` + `products_lineId_idx`; el PDP no sube de 5 consultas. | `EXPLAIN` + test de conteo de queries |
| RNF-PL-06 | **Accesibilidad WCAG 2.2 AA**: `<label>` en selector de línea y campos de línea, foco visible, `aria-live` para estados; `prefers-reduced-motion`; animaciones CSS-first. | axe sin violaciones críticas (`forge-qualis`) |
| RNF-PL-07 | **Reversibilidad** por release: rollback de código (Vercel) y `down.sql` con aprobación del Comandante si hay datos de negocio creados. | §8 |
| RNF-PL-08 | **Idioma**: código y comentarios en inglés; copy y documento en español. | Revisión `forge-reviewer` |
| RNF-PL-09 | **Harness**: añadir la nueva migración a `applyMediaSchema` y `product_lines` al `DROP` en orden de FK, sin romper `splitSqlStatements`. | `forge-qualis` |

### 3.3 Restricciones heredadas

- **C-02**: `priceCents BIGINT` en centavos, `currency='COP'`, `taxRateBp=1900`, precio de catálogo
  **con IVA incluido**. El filtro de precio opera sobre `priceCents`, nunca sobre `priceLabel`.
- **DD-CAT-03 D-V2-12**: borrado lógico en entidades de catálogo; slug parcial; `AdminAudit` con hash chain.
- **DD-CAT-03 D-V2-05**: `skinTypes`/`usageTypes` siguen siendo la fuente de facetas en este release;
  cuando se contraten a `product_attribute_values`, el filtro de catálogo se reapunta sin cambiar la query string.
- **RNF-F2-01**: PDP ≤5 queries y `force-dynamic`.

---

## 4. Solución propuesta

### 4.1 Modelo resultante (mermaid, alineado con el SQL de §4.4)

```mermaid
erDiagram
    BRAND {
        UUID id PK
        String slug UK "parcial WHERE deleted_at IS NULL"
        String name
    }
    PRODUCT_LINES {
        UUID id PK
        UUID brand_id FK "NOT NULL, RESTRICT"
        String slug UK "parcial WHERE deleted_at IS NULL"
        String name
        Text description
        UUID bannerMediaId FK "nullable, RESTRICT"
        String bannerAlt
        Boolean is_active
        Int position
        String seo_title
        String seo_description
        TIMESTAMP(3) created_at
        TIMESTAMP(3) updated_at
        TIMESTAMP(3) deleted_at
    }
    MEDIA {
        UUID id PK
        String storageKey UK
        String url
    }
    PRODUCT {
        UUID id PK
        UUID brandId FK "nullable en expand"
        UUID lineId FK "nullable; FK compuesta (lineId, brandId)"
        String slug
        BigInt priceCents
        SkinType skinTypes "array legacy + GIN"
        UsageType usageTypes "array legacy + GIN"
        Boolean available
        Boolean published
        TIMESTAMP(3) deletedAt
    }
    PRODUCT_LINE_IMPORT {
        UUID id PK "staging operativo, temporal"
        String brandSlug
        String lineSlug
        String lineName
        Text description
        Int position
        String productSlug
        TIMESTAMP(3) processedAt
        String error
    }

    BRAND ||--o{ PRODUCT_LINES : "posee (1:N)"
    BRAND ||--o{ PRODUCT : "posee"
    MEDIA ||--o{ PRODUCT_LINES : "banner de"
    PRODUCT_LINES ||--o{ PRODUCT : "agrupa (1:N, misma marca)"
```

> Las relaciones `PRODUCT_LINES → BRAND` y `PRODUCT_LINES → MEDIA` son `ON DELETE RESTRICT`;
> `PRODUCT → PRODUCT_LINES` se materializa como **FK compuesta** `("lineId", "brandId") →
> ("id", "brandId")` con `ON DELETE RESTRICT ON UPDATE RESTRICT`, más el CHECK
> `("lineId" IS NULL OR "brandId" IS NOT NULL)`. Así `lineId` no nulo **siempre** implica
> `brandId` no nulo y coincidente con el de la línea. `product_lines` no tiene `path`/`depth` ni tabla
> de unión: no es un árbol ni una relación N:M.

### 4.2 Modelo de datos exacto

#### `product_lines` (SQL → Prisma, contract)

| Columna SQL | Tipo SQL | Prisma | Null | Default | Notas |
|---|---|---|---|---|---|
| `id` | `UUID` | `id String @id @default(uuid()) @db.Uuid` | NO | `gen_random_uuid()` (Prisma client) | PK |
| `brandId` | `UUID` | `brandId String @db.Uuid` | NO | — | FK `brands(id)` `ON DELETE RESTRICT ON UPDATE CASCADE` |
| `slug` | `VARCHAR(140)` | `slug String @db.VarChar(140)` | NO | — | **Sin `@unique`**: índice parcial SQL `WHERE deleted_at IS NULL` |
| `name` | `VARCHAR(140)` | `name String @db.VarChar(140)` | NO | — | Nombre comercial («Cremas») |
| `description` | `TEXT` | `description String? @db.Text` | SÍ | — | Copy de la landing `/lineas/[slug]`; límite API 20 000 chars |
| `bannerMediaId` | `UUID` | `bannerMediaId String? @db.Uuid` | SÍ | — | FK `media(id)` `ON DELETE RESTRICT ON UPDATE CASCADE` |
| `bannerAlt` | `VARCHAR(255)` | `bannerAlt String? @map("bannerAlt") @db.VarChar(255)` | SÍ | — | Texto alternativo; la UI cae a `name` si está vacío |
| `is_active` | `BOOLEAN` | `isActive Boolean @default(true) @map("is_active")` | NO | `true` | Solo líneas activas aparecen en filtros/landing públicos |
| `position` | `INTEGER` | `position Int @default(0)` | NO | `0` | Orden dentro de la marca |
| `seo_title` | `VARCHAR(200)` | `seoTitle String? @map("seo_title") @db.VarChar(200)` | SÍ | — | Landing de línea (Fase 2) |
| `seo_description` | `VARCHAR(400)` | `seoDescription String? @map("seo_description") @db.VarChar(400)` | SÍ | — | Landing de línea (Fase 2) |
| `created_at` | `TIMESTAMP(3)` | `createdAt DateTime @default(now()) @map("created_at")` | NO | `CURRENT_TIMESTAMP` | |
| `updated_at` | `TIMESTAMP(3)` | `updatedAt DateTime @updatedAt @map("updated_at")` | NO | — | |
| `deleted_at` | `TIMESTAMP(3)` | `deletedAt DateTime? @map("deleted_at")` | SÍ | — | Borrado lógico (DD-CAT-03 D-V2-12) |

**Índices y constraints de `product_lines`:**

| Nombre | Definición | Motivo |
|---|---|---|
| `product_lines_pkey` | `PRIMARY KEY (id)` | — |
| `product_lines_slug_key` | `UNIQUE (slug) WHERE deleted_at IS NULL` | Slug libre tras borrado lógico, igual que `brands`/`categories` |
| `product_lines_id_brandId_key` | `UNIQUE (id, brandId)` | Requerido por PostgreSQL para la FK compuesta desde `products` |
| `product_lines_brandId_is_active_position_idx` | `INDEX (brandId, is_active, position)` | Listado admin y selector por marca |
| `product_lines_bannerMediaId_idx` | `INDEX (bannerMediaId)` | Pre-check de borrado de medios |

**Cambios en `products`:**

| Nombre | Definición | Motivo |
|---|---|---|
| `lineId` | `UUID NULL` (`lineId String? @db.Uuid`) | Expand: admite carga parcial |
| `products_lineId_idx` | `INDEX (lineId)` | Filtro `?line=`, `EXPLAIN` sobre 800 SKUs |
| `products_line_brand_check` | `CHECK (lineId IS NULL OR brandId IS NOT NULL)` | No permite línea sin marca en el producto |
| `products_lineId_brandId_fkey` | `FOREIGN KEY (lineId, brandId) REFERENCES product_lines(id, brandId) ON DELETE RESTRICT ON UPDATE RESTRICT` | Integridad de marca y de existencia de línea; impide borrar una línea en uso **incluso por SQL directo** |

> **Nota sobre convenciones mezcladas:** `products` usa camelCase (`"deletedAt"`, `"brandId"`, ahora
> `"lineId"`) por herencia de F1; `product_lines` usa snake_case con `@map` como `brands`, `categories`
> y `product_variants` (DD-CAT-03). Prisma `@map` absorbe la diferencia; el SQL de §4.4 respeta los
> nombres reales de cada tabla.

**Contrato Prisma (documentación, NO aplicado en este entregable):**

```prisma
model ProductLine {
  id             String    @id @default(uuid()) @db.Uuid
  brandId        String    @db.Uuid
  slug           String    @db.VarChar(140)
  name           String    @db.VarChar(140)
  description    String?   @db.Text
  bannerMediaId  String?   @db.Uuid
  bannerAlt      String?   @db.VarChar(255)
  isActive       Boolean   @default(true) @map("is_active")
  position       Int       @default(0)
  seoTitle       String?   @map("seo_title") @db.VarChar(200)
  seoDescription String?   @map("seo_description") @db.VarChar(400)
  createdAt      DateTime  @default(now()) @map("created_at")
  updatedAt      DateTime  @updatedAt @map("updated_at")
  deletedAt      DateTime? @map("deleted_at")

  brand    Brand     @relation(fields: [brandId], references: [id], onDelete: Restrict, onUpdate: Cascade)
  banner   Media?    @relation(fields: [bannerMediaId], references: [id], onDelete: Restrict, onUpdate: Cascade)
  products Product[] @relation("ProductLineProducts")

  @@unique([id, brandId], map: "product_lines_id_brandId_key")
  @@index([brandId, isActive, position], map: "product_lines_brandId_is_active_position_idx")
  @@index([bannerMediaId], map: "product_lines_bannerMediaId_idx")
  @@map("product_lines")
}

// En Product:
//   lineId String?      @db.Uuid
//   line   ProductLine? @relation("ProductLineProducts", fields: [lineId, brandId],
//                                 references: [id, brandId], onDelete: Restrict, onUpdate: Restrict)
// En Brand: lines ProductLine[]
// En Media: lineBanners ProductLine[]
```

### 4.3 Decisiones de diseño (y por qué ganan)

| # | Decisión | Por qué gana |
|---|---|---|
| D-PL-01 | **Entidad propia `product_lines`, no `Category`**. | La línea es colección comercial de una marca; `Category` es un árbol taxonómico con `path`/`depth` y N:M vía `ProductCategory`. Reusarla deformaría ambos conceptos y bloquearía futuras landing por línea. |
| D-PL-02 | **`Product.lineId` 1:N nullable + FK compuesta `(lineId, brandId)` + CHECK**. | Corrección primero: imposibilita en BD una línea de otra marca o un producto sin `brandId` con línea. Reversible: `lineId` se añade sin `NOT NULL` y se elimina en `down.sql`. |
| D-PL-03 | **`slug` único parcial `WHERE deleted_at IS NULL`**, igual que `Brand`/`Category`. | Un borrado lógico libera el slug para reutilización (D-V2-12), consistente con el resto del catálogo. Se complementa con `409 LINE_IN_USE` para evitar borrar líneas con productos. |
| D-PL-04 | **`bannerMediaId` FK a `Media` + `bannerAlt`, NO `bannerUrl` ni nuevo `MediaSlot`**. | `Media` ya resuelve el host sin reescribir filas (`scripts/refresh-media-urls.mjs`), guarda dimensiones/alt/checksum y permite que **dos líneas compartan la misma imagen** (un `MediaAssignment` con `@@unique([mediaId, scope, slot])` lo prohibiría). Un FK directo da 1 banner por línea, integridad referencial y `ON DELETE RESTRICT`; solo requiere ampliar el pre-check de `DELETE /api/v1/media/[id]` (RF-PL-09). |
| D-PL-05 | **Carga incremental vía `product_line_import` + `catalog_promote_product_lines(batch)`**, sin INSERTs de las 33 líneas en la migración. | Cero datos inventados; el operador carga una línea, ejecuta la función y ve resultados de inmediato; idempotente y re-ejecutable; un renglón con error se marca y **no aborta** los demás. |
| D-PL-06 | **`lineId` y `line` opcionales en todos los DTOs/types; omitir la clave si la fila no la selecciona**. | Expansión sin romper los `toEqual` ni los literales de `ProductRow` de los tests existentes (RNF-PL-03). |
| D-PL-07 | **Filtro público `?line=` por slug (resuelto a `lineId`) + contrato unificado de filtros**; Fase 2 construye la UI. | El contrato se congela ahora para no migrar URLs después; el catálogo general sigue siendo la navegación inicial acordada con el cliente. |
| D-PL-08 | **`lineId NOT NULL` diferido a Release 2 condicionado a 100 % de carga y firma del Comandante**. | Decisiones reversibles (Jeff Dean): hoy la carga parcial es obligatoria; mañana la obligatoriedad es una decisión de negocio explícita, no un accidente de migración. |

### 4.4 Estrategia de migración expand/contract y SQL concreto

> **Convención:** cada carpeta lleva `migration.sql` y `down.sql`. El DDL **no es idempotente**
> (`migrate deploy` aplica cada carpeta una sola vez; reintento = *forward fix* o restauración).
> **La función y el backfill sí son idempotentes** y pueden ejecutarse tantas veces como líneas se carguen.

| # | Carpeta | Tipo | Apertura | Backfill | Cierre | Release |
|---|---|---|---|---|---|---|
| **PL-M1** | `20261223000001_add_product_lines` | expand | `product_lines` + `products.lineId` + FK compuesta + CHECK + índices + `product_line_import` + `catalog_promote_product_lines()` | Incremental, por lotes, sin inventar datos (llamada inicial con 0 filas = no-op) | ninguno (**`lineId` sigue nullable**) | 1 (este DD) |
| **PL-M2** | `20261223000002_contract_product_lines` *(futuro, NO incluido en este entregable)* | contract | — | — | `PRODUCT_LINE_REQUIRED=true` en app → verificar 0 `lineId IS NULL` → `ALTER TABLE products ALTER COLUMN "lineId" SET NOT NULL`; `DROP FUNCTION`, `DROP TABLE product_line_import` | 2, solo si el Comandante/cliente confirma obligatoriedad total |

**Secuencia de carga línea por línea (sin "big bang"):**

1. El operador da de alta la línea con su banner/descripción/SEO en `/admin/lines` (o inserta sus
   filas en `product_line_import` si carga desde el listado del cliente).
2. Asigna los productos de esa línea (selector en el formulario de producto, acción masiva en el
   listado, o filas `productSlug` en `product_line_import`).
3. Si usó staging: `SELECT "catalog_promote_product_lines"();` promueve **solo** el lote pendiente,
   hasta 200 filas por llamada (repetir hasta 0 pendientes).
4. Verificación inmediata: `GET /api/v1/products?line=<slug>` (admin) y
   `GET /api/v1/catalog?line=<slug>` (contrato público) devuelven ya los productos asignados, sin
   rebuild ni esperar a las otras 32 líneas.

#### `20261223000001_add_product_lines/migration.sql`

```sql
-- DD-PROD-LINE-01 PL-M1: product_lines + products.lineId (expand phase).
-- No commercial lines or product assignments are invented here. The 33 lines
-- and 103 products are promoted incrementally through product_line_import and
-- catalog_promote_product_lines(), which is idempotent and re-callable.

-- Apertura
CREATE TABLE "product_lines" (
    "id" UUID NOT NULL,
    "brandId" UUID NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "name" VARCHAR(140) NOT NULL,
    "description" TEXT,
    "bannerMediaId" UUID,
    "bannerAlt" VARCHAR(255),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "seo_title" VARCHAR(200),
    "seo_description" VARCHAR(400),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "product_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_lines_brandId_fkey"
        FOREIGN KEY ("brandId") REFERENCES "brands"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "product_lines_bannerMediaId_fkey"
        FOREIGN KEY ("bannerMediaId") REFERENCES "media"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);
-- Partial slug uniqueness: a logically deleted line frees its slug.
CREATE UNIQUE INDEX "product_lines_slug_key"
    ON "product_lines"("slug") WHERE "deleted_at" IS NULL;
-- Required by the composite FK from products(lineId, brandId).
CREATE UNIQUE INDEX "product_lines_id_brandId_key"
    ON "product_lines"("id", "brandId");
CREATE INDEX "product_lines_brandId_is_active_position_idx"
    ON "product_lines"("brandId", "is_active", "position");
CREATE INDEX "product_lines_bannerMediaId_idx"
    ON "product_lines"("bannerMediaId");

ALTER TABLE "products" ADD COLUMN "lineId" UUID;
CREATE INDEX "products_lineId_idx" ON "products"("lineId");
-- A line on a product requires a non-null brand on that product.
ALTER TABLE "products" ADD CONSTRAINT "products_line_brand_check"
    CHECK ("lineId" IS NULL OR "brandId" IS NOT NULL);
-- MATCH SIMPLE + the CHECK above guarantee full composite enforcement.
ALTER TABLE "products" ADD CONSTRAINT "products_lineId_brandId_fkey"
    FOREIGN KEY ("lineId", "brandId")
    REFERENCES "product_lines"("id", "brandId")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Operational staging for the 33-line / 103-product incremental backfill.
-- One row per (line, optional productSlug); a row with productSlug NULL only
-- declares the line. Errors are recorded per row without aborting the batch.
CREATE TABLE "product_line_import" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "brandSlug" VARCHAR(120),
    "lineSlug" VARCHAR(140) NOT NULL,
    "lineName" VARCHAR(140) NOT NULL,
    "description" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "productSlug" VARCHAR(180),
    "processedAt" TIMESTAMP(3),
    "error" VARCHAR(255),
    CONSTRAINT "product_line_import_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "product_line_import_pending_idx"
    ON "product_line_import"("lineSlug") WHERE "processedAt" IS NULL;

-- Batched, idempotent promoter. Call after loading each line's staged rows:
--   SELECT "catalog_promote_product_lines"();
CREATE OR REPLACE FUNCTION "catalog_promote_product_lines"(batch integer DEFAULT 200)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    batch_size constant integer := coalesce(batch, 200);
    picked integer := 0;
    promoted_lines integer := 0;
    assigned integer := 0;
    done_rows integer := 0;
    rejected integer := 0;
    remaining integer := 1;
    stall integer := 0;
    iteration integer := 0;
BEGIN
    IF batch_size < 1 OR batch_size > 1000 THEN
        RAISE EXCEPTION 'catalog_promote_product_lines: batch must be 1..1000';
    END IF;

    CREATE TEMPORARY TABLE IF NOT EXISTS "catalog_pl_batch" (
        "id" UUID PRIMARY KEY,
        "lineSlug" VARCHAR(140) NOT NULL,
        "lineName" VARCHAR(140) NOT NULL,
        "description" TEXT,
        "position" INTEGER NOT NULL,
        "brandSlug" VARCHAR(120),
        "productSlug" VARCHAR(180)
    ) ON COMMIT DROP;

    LOOP
        iteration := iteration + 1;
        EXIT WHEN iteration > 1000;

        TRUNCATE "catalog_pl_batch";
        INSERT INTO "catalog_pl_batch"
            ("id", "lineSlug", "lineName", "description", "position", "brandSlug", "productSlug")
        SELECT imp."id", imp."lineSlug", imp."lineName", imp.description,
               imp."position", imp."brandSlug", imp."productSlug"
          FROM "product_line_import" imp
         WHERE imp."processedAt" IS NULL AND imp."error" IS NULL
         ORDER BY imp."id"
         LIMIT batch_size
           FOR UPDATE SKIP LOCKED;
        GET DIAGNOSTICS picked = ROW_COUNT;
        EXIT WHEN picked = 0;

        -- 1) Materialize one canonical line per (brand, slug) in this batch.
        --    With brandSlug NULL, the single live brand is used; never guess
        --    when zero or multiple live brands exist.
        INSERT INTO "product_lines"
            ("id", "brandId", slug, name, description, position, "updated_at")
        SELECT gen_random_uuid(), rb."brandId", rb."lineSlug",
               min(rb."lineName"), min(rb.description), min(rb."position"), now()
          FROM (
                SELECT pk."lineSlug", pk."lineName", pk.description, pk."position",
                       b.id AS "brandId"
                  FROM "catalog_pl_batch" pk
                  JOIN "brands" b
                    ON b.slug = coalesce(
                         pk."brandSlug",
                         (SELECT min(x.slug) FROM "brands" x
                           WHERE x."deleted_at" IS NULL HAVING count(*) = 1))
                   AND b."deleted_at" IS NULL
               ) rb
         GROUP BY rb."brandId", rb."lineSlug"
        ON CONFLICT (slug) WHERE "deleted_at" IS NULL DO NOTHING;
        GET DIAGNOSTICS promoted_lines = ROW_COUNT;

        -- 2) Assign staged products only when brand matches, line exists and
        --    the product has no line yet (never overwrite an assignment).
        WITH updated AS (
            UPDATE "products" p
               SET "lineId" = pl.id
              FROM "catalog_pl_batch" pk
              JOIN "product_lines" pl
                ON pl.slug = pk."lineSlug" AND pl."deleted_at" IS NULL
             WHERE pk."productSlug" IS NOT NULL
               AND p.slug = pk."productSlug"
               AND p."deletedAt" IS NULL
               AND p."brandId" = pl."brandId"
               AND p."lineId" IS NULL
            RETURNING p.slug
        )
        SELECT count(*) INTO assigned FROM updated;

        -- 3) Mark valid staged rows processed (line-only rows and assigned rows).
        UPDATE "product_line_import" imp
           SET "processedAt" = now()
          FROM "catalog_pl_batch" pk
          JOIN "product_lines" pl
            ON pl.slug = pk."lineSlug" AND pl."deleted_at" IS NULL
         WHERE imp."id" = pk."id"
           AND (
                pk."productSlug" IS NULL
                OR EXISTS (
                    SELECT 1 FROM "products" p
                     WHERE p.slug = pk."productSlug"
                       AND p."deletedAt" IS NULL
                       AND p."brandId" = pl."brandId"
                       AND p."lineId" = pl.id
                )
           );
        GET DIAGNOSTICS done_rows = ROW_COUNT;

        -- 4) Record a stable error on the remaining rows of this batch.
        WITH resolved AS (
            SELECT pk."id", pk."productSlug",
                   b.id AS "brandId", pl.id AS "lineId",
                   p.id AS "productId", p."lineId" AS "productLineId"
              FROM "catalog_pl_batch" pk
              LEFT JOIN "brands" b
                ON b.slug = coalesce(
                     pk."brandSlug",
                     (SELECT min(x.slug) FROM "brands" x
                       WHERE x."deleted_at" IS NULL HAVING count(*) = 1))
               AND b."deleted_at" IS NULL
              LEFT JOIN "product_lines" pl
                ON pl.slug = pk."lineSlug" AND pl."deleted_at" IS NULL
              LEFT JOIN "products" p
                ON p.slug = pk."productSlug" AND p."deletedAt" IS NULL
        )
        UPDATE "product_line_import" imp
           SET "error" = CASE
                 WHEN r."brandId" IS NULL THEN 'BRAND_NOT_FOUND'
                 WHEN r."lineId" IS NULL THEN 'LINE_NOT_FOUND'
                 WHEN r."productSlug" IS NOT NULL AND r."productId" IS NULL THEN 'PRODUCT_NOT_FOUND'
                 WHEN r."productSlug" IS NOT NULL AND r."productLineId" IS NOT NULL
                      THEN 'PRODUCT_LINE_CONFLICT'
                 ELSE 'PRODUCT_BRAND_MISMATCH'
               END
          FROM resolved r
         WHERE imp."id" = r."id"
           AND imp."processedAt" IS NULL
           AND imp."error" IS NULL;
        GET DIAGNOSTICS rejected = ROW_COUNT;

        SELECT count(*) INTO remaining
          FROM "product_line_import"
         WHERE "processedAt" IS NULL AND "error" IS NULL;

        IF done_rows + rejected = 0 THEN stall := stall + 1; ELSE stall := 0; END IF;
        RAISE NOTICE 'product_lines iter %: picked=% lines=% assigned=% done=% rejected=% remaining=%',
            iteration, picked, promoted_lines, assigned, done_rows, rejected, remaining;
        EXIT WHEN remaining = 0;
        IF stall >= 3 THEN
            RAISE EXCEPTION 'catalog_promote_product_lines stalled after % iterations (remaining=%)',
                3, remaining;
        END IF;
        PERFORM pg_sleep(0.05);
    END LOOP;
END $$;

-- Initial pass: no-op on a fresh database; idempotent if staging was preloaded.
SELECT "catalog_promote_product_lines"();

-- Cierre: none. products."lineId" stays nullable for the incremental load.
```

#### `20261223000001_add_product_lines/down.sql`

```sql
-- DD-PROD-LINE-01 PL-M1 rollback (FK-safe order: child constraints/columns first).
DROP FUNCTION IF EXISTS "catalog_promote_product_lines"(integer);
DROP TABLE IF EXISTS "product_line_import";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_lineId_brandId_fkey";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_line_brand_check";
DROP INDEX IF EXISTS "products_lineId_idx";
ALTER TABLE "products" DROP COLUMN IF EXISTS "lineId";
DROP INDEX IF EXISTS "product_lines_bannerMediaId_idx";
DROP INDEX IF EXISTS "product_lines_brandId_is_active_position_idx";
DROP INDEX IF EXISTS "product_lines_id_brandId_key";
DROP INDEX IF EXISTS "product_lines_slug_key";
DROP TABLE IF EXISTS "product_lines";
```

#### Ejemplo operativo: cargar una línea («Cremas») sin big bang

```sql
-- 1) Stage one line and its products (brandSlug omitted -> single live brand).
INSERT INTO "product_line_import" ("lineSlug", "lineName", "description", "position", "productSlug")
VALUES
    ('cremas', 'Cremas', 'Cremas hidratantes y de tratamiento BellSkin.', 0, NULL),
    ('cremas', 'Cremas', 'Cremas hidratantes y de tratamiento BellSkin.', 0, 'crema-facial'),
    ('cremas', 'Cremas', 'Cremas hidratantes y de tratamiento BellSkin.', 0, 'crema-corporal');

-- 2) Promote (repeat until 0 pending; 200 rows per call by default).
SELECT "catalog_promote_product_lines"();

-- 3) Verify this line and the remaining global coverage.
SELECT "error", count(*) FROM "product_line_import"
 WHERE "processedAt" IS NULL OR "error" IS NOT NULL GROUP BY "error";
SELECT count(*) AS unassigned_products
  FROM "products" WHERE "lineId" IS NULL AND "deletedAt" IS NULL;
```

> **Honestidad:** el dataset de 33 líneas / 103 productos no está en el repo; la migración **no**
> puede backfillear nombres que no conoce. La carga se realiza con el listado real del cliente, línea
> por línea, mediante el CRUD admin o mediante `product_line_import`. Los renglones con error se
> corrigen y se re-ejecuta la función: los ya procesados nunca se duplican.

### 4.5 Contratos de API y dominio

#### Tipos (`lib/admin-api.ts`, client-safe)

```ts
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
  bannerAlt?: string | null;
  isActive?: boolean;
  position?: number;
  seoTitle?: string | null;
  seoDescription?: string | null;
  brandId?: string | null;
};
```

**Expansión de contratos existentes (todas las claves nuevas opcionales, RNF-PL-03):**

| Módulo | Cambio |
|---|---|
| `lib/admin-api.ts` `ProductDto` | `lineId?: string \| null`, `line?: Pick<ProductLinePublicDto, 'id' \| 'slug' \| 'name'> \| null` |
| `lib/product-catalog.ts` `PRODUCT_RULES` | `maxLineSlugLength: 140`, `maxLineNameLength: 140`, `maxLineBannerAltLength: 255` |
| `lib/product-catalog.ts` `ProductPayload` / `ProductPatchPayload` | `lineId?: string \| null` (UUID validado; `null` = desasignar) |
| `lib/product-catalog.ts` `ProductRow` | `lineId?: string \| null`, `line?: { id, slug, name } \| null` |
| `lib/product-catalog.ts` `toProductDto`, `toProductPageProduct`, `ProductPageProduct` | Emite `lineId`/`line` **solo si la clave existe en `row`**; no inventa `null` en tests antiguos |
| `lib/product-form.ts` `ProductFormState` / `ProductPatchBody` | `lineId?: string \| null`; `productFormStateFromDto` y `buildProductPatchBody` propagan solo si está definido |
| `lib/admin-api.ts` `ADMIN_ERROR_MESSAGES` | `LINE_NOT_FOUND`, `LINE_IN_USE`, `LINE_BRAND_MISMATCH`, `LINE_SLUG_CONFLICT`, `INVALID_LINE`, `MEDIA_NOT_FOUND` |

#### Endpoints de líneas (admin, mismas garantías que productos: `x-admin-request`, Origin, sesión, rate limit, `AdminAudit` hash chain)

| Método y ruta | Contrato | Errores |
|---|---|---|
| `GET /api/v1/lines?limit=&cursor=&status=&q=` | Cursor `(created_at, id)` como `product-pagination.ts`; `status ∈ all\|active\|inactive`; `q` sobre `name`/`slug`; `productCount` en una sola agregación (sin N+1). | `400 INVALID_REQUEST` |
| `GET /api/v1/lines/[id]` | `ProductLineDto` con banner resuelto desde `Media` | `404 LINE_NOT_FOUND`, `422 INVALID_LINE` |
| `POST /api/v1/lines` | `ProductLineMutationBody`; `slug` = `proposeSlug(name)` si se omite; `brandId` omitido → única marca viva (hoy BellSkin), si hay >1 viva exige `brandId`; `bannerMediaId` validado contra `media` viva. | `409 LINE_SLUG_CONFLICT`, `404 BRAND_NOT_FOUND`, `404 MEDIA_NOT_FOUND`, `422 INVALID_LINE` |
| `PATCH /api/v1/lines/[id]` | Igual que alta, solo campos presentes; `slug` inmutable si la línea tiene productos publicados (misma regla que `SLUG_IMMUTABLE`). | ídem + `409 SLUG_IMMUTABLE` |
| `DELETE /api/v1/lines/[id]` | Borrado lógico (`deleted_at = now()`); **rechaza** si existe algún `product` vivo con `lineId = id` → `409 LINE_IN_USE`; libera el slug. | `404 LINE_NOT_FOUND`, `409 LINE_IN_USE` |

#### Productos: `lineId` y validación marca-línea

- `parseProductPayload` / `parseProductPatchPayload`: `readOptionalLineId` acepta `undefined`, `null` o
  UUID; cualquier otro valor → `422 INVALID_PRODUCT` (`field: 'lineId'`).
- `POST /api/v1/products` y `PATCH /api/v1/products/[id]`, **dentro del mismo `$transaction`** que
  `resolveBrand`:
  1. Si `payload.lineId` es UUID: `tx.productLine.findFirst({ where: { id, deletedAt: null, isActive: true, brandId: brand.id } })`.
     Si no existe → `404 LINE_NOT_FOUND` (o `409 LINE_BRAND_MISMATCH` si existe pero con otro
     `brandId`, para que el mensaje distinga ambigüedad de marca).
  2. `updateData.lineId = payload.lineId` / `data.lineId = payload.lineId` (incluido `null` para
     desasignar mientras `PRODUCT_LINE_REQUIRED !== true`).
  3. `auditSnapshot` incluye `lineId` en `before`/`after` sin romper la hash chain.
- **Defensa en profundidad**: la FK compuesta `(lineId, brandId)` rechaza cualquier desincronización
  incluso si un script omite la validación de aplicación.

#### Filtros de catálogo (contrato compartido, implementación en Fase 2)

`lib/catalog-filters.ts` (`server-only`) define `parseCatalogFilters(searchParams): CatalogFilterQuery`:

| Parámetro | Tipo / validación | Traducción a `where` (Prisma, Release 1) |
|---|---|---|
| `line` | slug `^[a-z0-9-]{1,140}$`; se resuelve a `line.id` (línea viva y `isActive: true`) | `lineId: line.id` (usa `products_lineId_idx`) |
| `usage` | `UsageTypeValue` único o `usage` repetido (`DAILY`, `NIGHTLY`, `WEEKLY`, `AS_NEEDED`) | `usageTypes: { hasSome: [...] }` (GIN existente) |
| `skin` | `SkinTypeValue` único o `skin` repetido | `skinTypes: { hasSome: [...] }` (GIN existente) |
| `minPriceCents`, `maxPriceCents` | dígitos, `0..100_000_000_000`, `min <= max` | `priceCents: { gte, lte }` (**IVA incluido**, C-02); productos con `priceCents = null` quedan fuera del rango |
| `available` | `'true'` → solo disponibles; ausente/otro → sin restricción | `available: true` |
| `q`, `sort`, `limit`, `cursor` | `q ≤200`; `sort ∈ newest\|price_asc\|price_desc`; `limit ≤100`; cursor opaco | Igual que `product-pagination.ts` |

Base de toda consulta pública: `{ published: true, deletedAt: null }`. Los filtros son **AND** entre
sí y **OR** dentro de un mismo parámetro repetido. Un slug de línea desconocido devuelve lista vacía
en el catálogo (la landing `/lineas/[slug]` sí responde `404` en Fase 2). En admin,
`GET /api/v1/products?line=<slug>` acepta además `line=none` (`lineId: null`), y un slug inexistente
devuelve `404 LINE_NOT_FOUND` para no confundir un typo con «sin productos».

> **Evolución futura sin romper URLs:** cuando DD-CAT-03 contraiga `skinTypes`/`usageTypes` a
> `product_attribute_values`, el mismo `CatalogFilterQuery` se traduce a `attributeValues: { some: ... }`
> sin cambiar los parámetros de la URL.

### 4.6 Impacto en admin y storefront · Habilitación «línea por línea»

| Superficie | Release 1 (este DD) | Fase 2 (Fase posterior, contrato ya cerrado) |
|---|---|---|
| **Admin · sección Líneas** | `/admin/(dashboard)/lines`: listado con cursor, alta/edición (nombre, slug, descripción, banner con picker de `Media`, `bannerAlt`, `isActive`, `position`, SEO), baja lógica con `LINE_IN_USE`. | Vista previa de landing y conteo de productos publicados por línea |
| **Admin · producto** | `<select id="lineId">` etiquetado «Línea», opciones = líneas activas de la `brandId` del producto + «Sin línea» (durante carga parcial); `ProductFormState`/`buildProductPatchBody` lo envían. | Asignación múltiple rápida por línea desde el listado |
| **Admin · listado** | Filtro `?line=` (slug o `none`), `status` y `q` combinables; columna «Línea». | — |
| **Storefront · catálogo general** | Contrato `parseCatalogFilters` + `?line=` ya consultable; la UI de filtros completos se construye en Fase 2. | PLP `/catalogo` (o `/buscar`) con filtros de línea, uso, tipo de piel, rango de precio y «Solo disponibles», `force-dynamic` |
| **Storefront · landing de línea** | Solo dato listo (`slug`, `description`, `banner`, `seo*`); **no se crea la ruta**. | `/lineas/[slug]` con banner + descripción + productos de la línea + `generateMetadata` (robots `noindex` hasta `STORE_INDEXABLE=true`) |
| **Tarjeta y cross-sell** | Sin cambio visual (E2E en verde); `lineId` disponible en el DTO. | Etiqueta opcional de línea en `ProductCard` y preferencia de misma línea en `buildCrossSell` (sin romper la regla de ≥2 misma marca) |
| **Media admin** | `DELETE /api/v1/media/[id]`: amplía el pre-check (antes y dentro de la transacción) con `prisma.productLine.count({ where: { bannerMediaId: id } })` → `409 MEDIA_ASSIGNED` **antes** de borrar el objeto; la galería de medios muestra «Banner de línea». | — |

**Flujo operativo habilitado hoy:** crear línea «Cremas» → subir/seleccionar banner y escribir
descripción → asignar sus productos (formulario, filtro `line=none` o staging + función SQL) →
consultar `?line=cremas` y verlos filtrables de inmediato, repetir para la línea siguiente.

### 4.7 Plan de tareas (separado por rol)

#### `forge-backend` (Fase 3, cambios incrementales sobre trunk)

1. `prisma/schema.prisma`: añadir `ProductLine`, relaciones en `Brand`/`Media`/`Product` y `lineId` según §4.2 (**después** de aprobado este DD).
2. `prisma/migrations/20261223000001_add_product_lines/{migration.sql,down.sql}` según §4.4; verificar `prisma migrate diff` y `down.sql` sobre dataset de prueba.
3. `tests/integration/helpers/media-admin-harness.ts`: añadir migración a `applyMediaSchema` y `product_lines`/`product_line_import` al bloque `DROP` en orden de FK.
4. `lib/product-lines.ts` (nuevo, `server-only`): `PRODUCT_LINE_RULES`, `parseProductLinePayload`, `parseProductLinePatchPayload`, `toProductLineDto`, `toProductLinePublicDto`, `parseLineListQuery`, `resolveLineBrand`.
5. `lib/admin-api.ts` y `lib/product-catalog.ts`: DTOs, códigos de error, `lineId` opcional en payloads/row/DTO (omitir clave si ausente), `PRODUCT_RULES`.
6. `app/api/v1/lines/route.ts` y `app/api/v1/lines/[id]/route.ts`: CRUD + cursor + `writeAudit` + `LINE_IN_USE`.
7. `app/api/v1/products/route.ts` y `app/api/v1/products/[id]/route.ts`: `lineId` en create/patch con validación `LINE_BRAND_MISMATCH` dentro de la transacción, `?line=` en GET, `lineId` en `auditSnapshot` y en `toProductDto`.
8. `app/api/v1/media/[id]/route.ts`: pre-check de `product_lines.bannerMediaId` antes del borrado de objeto.
9. `lib/catalog-filters.ts` (`server-only`): `parseCatalogFilters` y `loadCatalogPage` (contrato de catálogo general con `?line=` + uso + piel + precio + disponibilidad).
10. Tests unitarios + integración + migración (§7).

#### `forge-frontend` (Fase 3/4, tras los contratos del backend)

1. `lib/product-form.ts`: `lineId` opcional en `ProductFormState`/`ProductPatchBody`, mapeo y validación.
2. `app/admin/(dashboard)/products/[id]/ProductForm.tsx`: selector `<label>` de línea filtrado por `brandId`, opción «Sin línea».
3. `app/admin/(dashboard)/products/ProductsList.tsx`: filtro `?line=` (incluye `none`) y columna «Línea»; alta rápida con línea opcional.
4. `app/admin/(dashboard)/lines/page.tsx` + `LineForm.tsx` + `LinesList.tsx`: CRUD de líneas con picker de `Media`, descripción, SEO, `isActive`, `position`, estados `aria-live`.
5. Enlace «Líneas» en `app/admin/(dashboard)/AdminShell.tsx`.
6. **Fase 2 (no en este release):** `/lineas/[slug]`, PLP de `/buscar` con filtros completos, etiqueta de línea en `ProductCard` y cross-sell por línea.

---

## 5. Alternativas evaluadas

### 5.1 Modelo de pertenencia

| Alternativa | Pros | Contras | Motivo de rechazo |
|---|---|---|---|
| **A. Reusar `Category`** (marcar `is_line`) | Cero tablas nuevas; reutiliza `ProductCategory` | Mezcla taxonómía con colección comercial; `path`/`depth` y N:M no representan «una sola línea»; imposibilita banner/descripción/SEO propios sin ensuciar `Category`; arrastra `/piel` y `/cabello` | **Rechazada**: el cliente confirmó explícitamente evitar duplicar/mezclar el concepto `Category`; viola RF-PL-01/02 y N-PL-4 |
| **B. Tabla puente N:M `product_lines_products`** | Permite un producto en varias líneas | No cumple cardinalidad 1:N confirmada; añade join, riesgo de un producto en «Cremas» y «Mascarillas» a la vez, y complejidad de backfill/índices | **Rechazada**: contradice la decisión de negocio «un producto pertenece a UNA sola línea» y encarece el filtro |
| **C. Línea sin marca (`brandId` opcional)** | Más flexible para marketplace multi-marca sin vínculo | No puede garantizar consistencia marca-línea-producto; los filtros por marca y las landing mezclarían líneas de BellSkin con otras marcas; no aprovecha `Brand` ya existente | **Rechazada**: el cliente confirmó «una línea pertenece a UNA sola marca»; rompe RF-PL-03 |
| **D. `ProductLine` + `products.lineId` + FK compuesta (elegida)** | 1:N exacto, integridad en BD, expand reversible, staging incremental, filtro indexado | Añade una entidad y una FK compuesta que Prisma debe reflejar con `@@unique([id, brandId])` | **Elegida**: gana en correctitud (prioridad 1) y mantenibilidad (prioridad 2) con coste operativo bajo |

### 5.2 Almacenamiento del banner

| Alternativa | Pros | Contras | Motivo de rechazo |
|---|---|---|---|
| **`bannerMediaId` FK a `Media` (elegida)** | Reutiliza biblioteca canónica, host-independent, `alt`/dimensiones/checksum, dos líneas pueden compartir imagen, `RESTRICT` protege el medio | Requiere ampliar el pre-check de borrado de `Media` (RF-PL-09) | **Elegida**: una sola FK y un único ajuste en media-delete |
| **`bannerUrl VARCHAR` libre** | Sin FK ni cambios en media | URL mutable sin integridad, no respeta cambios de host (`refresh-media-urls.mjs`), sin `alt`/dimensiones, riesgo de enlaces rotos o externos fuera de CSP | **Rechazada**: rompe la autoridad de `Media` (DD-MEDIA-01) y a11y |
| **Nuevo `MediaSlot.LINE_BANNER` en `MediaAssignment`** | Reutiliza el patrón de asignaciones | `@@unique([mediaId, scope, slot])` impediría compartir una imagen entre líneas; obliga a gestionar `refKey`/`position` y dual-write para un banner único por línea | **Rechazada**: sobreingeniería para 1:1; peor correctitud al compartir imagen |

---

## 6. Riesgos y mitigaciones

| # | Riesgo | Impacto | Mitigación |
|---|---|---|---|
| R-PL-1 | **Borrar una línea activa con productos** deja productos apuntando a una línea borrada o libera el slug y permite secuestro de URL | Alto | `DELETE` admin rechaza con `409 LINE_IN_USE` si hay productos vivos; FK compuesta impide borrado físico en uso; las consultas públicas exigen `isActive: true, deletedAt: null` |
| R-PL-2 | **Producto asignado a una línea de otra marca** (o sin `brandId`) | Alto | CHECK + FK compuesta en BD + `409 LINE_BRAND_MISMATCH` en API + validación del staging por renglón |
| R-PL-3 | **Borrado de un medio usado como banner**: se borra el objeto antes de fallar la FK y la fila queda sin archivo | Alto | Ampliar pre-check de `DELETE /api/v1/media/[id]` (antes del storage y dentro de la transacción) + `ON DELETE RESTRICT` como red de seguridad; test de integración dedicado |
| R-PL-4 | **Intentar `NOT NULL` antes de completar la carga** bloquea la operación línea por línea | Alto | `lineId` nullable en PL-M1; obligatoriedad diferida a PL-M2 condicionada a 100 % de carga y firma del Comandante |
| R-PL-5 | **Backfill con nombres/products erróneos** del listado del cliente | Medio | Staging nunca inventa datos; errores por fila (`BRAND_NOT_FOUND`, `PRODUCT_NOT_FOUND`, `PRODUCT_LINE_CONFLICT`, `PRODUCT_BRAND_MISMATCH`), re-ejecución idempotente tras corregir |
| R-PL-6 | **Slug de línea duplicado entre marcas** | Medio | Índice parcial global `product_lines_slug_key`; si dos líneas de distinta marca compiten, la segunda queda sin crear y sus productos se marcan `PRODUCT_BRAND_MISMATCH` para revisión |
| R-PL-7 | **Romper tests existentes por DTOs más anchos** | Medio | Claves nuevas opcionales y omitidas cuando la fila no las trae (RNF-PL-03); harness actualizado en la misma PR |
| R-PL-8 | **`prisma migrate diff` detecte divergencia** entre SQL y schema (camelCase vs snake_case, FK compuesta) | Medio | `@map` explícito en todas las columnas snake_case, `@@unique([id, brandId])`, e índices nombrados igual que el SQL; gate en CI |
| R-PL-9 | **Regresión de rendimiento en PDP (>5 queries) o catálogo** | Medio | No se toca `loadPublishedProductBySlug` ni `loadCrossSellCandidates` en Release 1; índices nuevos para `?line=`; `EXPLAIN` y test de conteo de queries |
| R-PL-10 | **Fuga de datos internos** en DTO público de línea (`storageKey`, `deletedAt`) | Medio | `ProductLinePublicDto` con allowlist explícito y test de contrato; `forge-sentinel` revisa endpoints nuevos |

---

## 7. Estrategia de testing (`forge-qualis` valida)

| Nivel | Casos exigidos | Ubicación sugerida |
|---|---|---|
| **Unitaria (Vitest)** | `parseProductLinePayload` / `parseProductLinePatchPayload` (slug, longitudes, `bannerAlt`, `brandId`, `isActive`, `position`); `parseProductPayload` / `parseProductPatchPayload` con `lineId` UUID/`null`/inválido; `toProductLinePublicDto` allowlist; `parseCatalogFilters` (`?line=` + `usage` + `skin` + `minPriceCents`/`maxPriceCents` + `available`, rangos invertidos, slugs ilegales); `productFormStateFromDto` / `buildProductPatchBody` sin romper DTOs existentes; `ADMIN_ERROR_MESSAGES` nuevos códigos. | `tests/unit/product-lines.test.ts`, `tests/unit/catalog-filters.test.ts` |
| **Integración de migración** | `applyMediaSchema` aplica PL-M1; `down.sql` revierte sin huérfanos; `catalog_promote_product_lines` en **3 lotes incrementales** (una línea por llamada) + re-ejecución idempotente + `batch` fuera de rango; errores por fila sin abortar el lote; FK compuesta rechaza marca distinta y `lineId` con `brandId NULL`; unicidad parcial de slug (borrar lógico → reutilizar); `product_lines` FK `RESTRICT` con `Media`. | `tests/integration/product-lines-migration.integration.test.ts` |
| **Integración de API** | CRUD `/api/v1/lines` + `AdminAudit` hash chain; `409 LINE_IN_USE`; `POST`/`PATCH /api/v1/products` con `lineId` válido, inexistente, de otra marca y `null`; `GET /api/v1/products?line=<slug>` y `?line=none`; `DELETE /api/v1/media/[id]` con banner asignado → `409 MEDIA_ASSIGNED` **sin borrar el objeto**; `loadCatalogPage` con combinación completa de filtros y precios en centavos; suite previa en verde. | `tests/integration/product-lines.integration.test.ts`, `tests/integration/catalog-filters.integration.test.ts` |
| **E2E (Playwright)** | Admin crea línea con banner → asigna producto → filtra `?line=<slug>` y lo ve de inmediato → cambia línea → `404 LINE_IN_USE` al intentar borrar; axe sin violaciones críticas en selector y formulario de líneas. Fase 2: `/lineas/[slug]` y PLP completa. | `tests/admin-e2e/lines.spec.ts` |
| **Cobertura / gate** | ≥80 % en lógica de dominio nueva, **sin disminución de cobertura global**; `prisma migrate diff` limpio; CI verde. | `forge-qualis` + `forge-infra` |

---

## 8. Rollout y rollback

**Liberación (Release 1 — expand):**

1. **Pre-flight:** snapshot de BD; `forge-sentinel` aprueba endpoints nuevos, DTO público y auditoría; CI verde.
2. **BD primero:** `prisma migrate deploy` aplica PL-M1. Es estrictamente aditiva (`CREATE TABLE`,
   `ADD COLUMN nullable`, índices, función); el código anterior ignora `lineId` y sigue funcionando.
   La llamada inicial a `catalog_promote_product_lines()` es no-op si no hay filas en staging.
3. **Código:** desplegar backend (contratos + endpoints + pre-check de media) y frontend (admin de
   líneas + selector + filtro) en el mismo release o en dos pasos, sin flag de dual-write necesario
   porque no hay columnas legacy que retirar.
4. **Carga incremental:** el operador crea y asigna línea por línea; tras cada línea, verifica
   `?line=<slug>` y el contador de `product_line_import` sin errores. Frontend `force-dynamic`: sin
   rebuild ni invalidación de caché.
5. **Monitoreo:** errores 4xx/5xx en `/api/v1/lines`, tasa de `LINE_BRAND_MISMATCH`/
   `PRODUCT_LINE_CONFLICT`, `products WHERE lineId IS NULL`, PDP ≤5 queries, p95 de catálogo,
   integridad de la hash chain de `AdminAudit`.

**Rollback:**

- **Código:** revertir el deploy en Vercel (la columna y la tabla siguen existiendo, inertes).
- **BD:** `down.sql` de PL-M1 elimina función, staging, FK, CHECK, índice, columna y tabla en orden
  de FK. **Precaución:** ejecutar `down.sql` **destruye las asignaciones línea-producto y las líneas
  creadas**; si ya hay datos reales de negocio, el rollback de BD requiere aprobación explícita del
  Comandante y se prefiere un *forward fix* manteniendo `lineId` nullable. Nunca se ejecuta PL-M2
  (`SET NOT NULL`) en el mismo release que PL-M1.

---

## 9. Métricas de éxito

| Métrica | Objetivo | Fuente |
|---|---|---|
| Líneas cargadas | **33/33** activas con `slug`, `name`, `description`, `bannerMediaId` y `seo*` según listado real del cliente | `SELECT count(*) FROM product_lines WHERE deleted_at IS NULL` |
| Cobertura de productos | **103/103** productos vivos con `lineId` no nulo (o el % acordado si se decide permitir productos sin línea) | `SELECT count(*) FROM products WHERE "deletedAt" IS NULL AND "lineId" IS NULL` |
| Backfill limpio | **0** filas en `product_line_import` con `processedAt IS NULL` o `error IS NOT NULL` | Consulta de verificación §4.4 |
| Integridad | **0** violaciones de marca-línea-producto (garantizada por FK compuesta) | Test + consulta de auditoría |
| Filtro `?line=` | Devuelve exactamente los productos asignados a la línea, combinable con uso/piel/precio/disponibilidad | Tests de integración + E2E |
| Rendimiento | PDP ≤5 queries (sin regresión); p95 de catálogo <300 ms con 800 SKUs | `EXPLAIN` + CI |
| Auditoría y a11y | 100 % de mutaciones de línea auditadas con hash chain íntegra; 0 violaciones críticas de axe | `AdminAudit` + `forge-qualis` |

---

## 10. Preguntas abiertas

| # | Pregunta | Quién responde | Impacto si cambia |
|---|---|---|---|
| Q-PL-1 | ¿Debe el **100 % de los productos** pertenecer obligatoriamente a una línea, o se permitirán productos sin línea (p. ej. ediciones únicas)? | Cliente + Comandante | Define si PL-M2 (`SET NOT NULL` + `PRODUCT_LINE_REQUIRED=true`) se ejecuta y cuándo |
| Q-PL-2 | ¿El `position` de las líneas es **global** o **por marca**? Este DD asume por marca (`brandId, is_active, position`). | Comandante | Cambia el índice y el orden del listado admin/landing |
| Q-PL-3 | ¿La landing usará `/lineas/[slug]` con namespace propio, independiente de `/category/...` y `/productos/...`? | Comandante | Afecta a Fase 2 (rutas y SEO), **no** al modelo de datos |
| Q-PL-4 | ¿Se requiere un texto corto adicional («subtítulo») além de `description` para la landing? | Cliente | Añadiría una columna en Fase 2 (expand aditivo) |
| Q-PL-5 | ¿Fecha objetivo para habilitar `/lineas/[slug]` y la PLP completa de filtros tras la primera línea cargada? | Comandante | Planificación de Fase 2; los contratos de este DD no cambian |

---

## 11. Decision log (congelado al aprobar)

- **D-PL-01…D-PL-08** (§4.3) son decisiones de arquitectura vinculantes.
- **No se toca** `prisma/schema.prisma`, migraciones ni código de aplicación en este entregable: el
  artefacto aprobado es este documento. La implementación sigue el pipeline de las 8 fases a partir
  de la fase 2 (planificación) con `forge-backend` y `forge-frontend` según §4.7.
- **Decisión del Comandante (Release 1, gate CI):** `catalog_promote_product_lines(integer)` queda como PL/pgSQL SQL-only en la migración y `product_line_import` se modela en `prisma/schema.prisma` con `product_line_import_pending_idx` como índice compuesto `("processedAt", "lineSlug")` (desviación mínima del índice parcial de §4.4) para que `prisma migrate diff` devuelva salida vacía.
