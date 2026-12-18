# Design Doc: Catálogo v2 — precio estructurado, marcas, categorías, atributos y variantes (sin inventario)

| Campo | Valor |
|---|---|
| **Autor** | `forge-architect` (Staff Engineer, APEX FORGE) |
| **Estado** | **Approved** — aprobado por el Comandante el 17 de diciembre de 2026 tras **tres rondas** de `REQUEST CHANGES` de `forge-reviewer`, `forge-qualis` y `forge-sentinel` (30 hallazgos en ronda 1, 29 en ronda 2 y 10 en ronda 3; §11). Las correcciones de la ronda 3 fueron verificadas por el Comandante en el SQL de §4.4. |
| **Fecha** | 17 de diciembre de 2026 (aprobado el 17 de diciembre de 2026) |
| **Decisor** | `apex-forge` (Comandante) |
| **ID** | DD-CAT-03 (catálogo v2) |
| **Stack** | Next.js 15 (App Router/RSC) · Prisma 6 + PostgreSQL · React 19 · Tailwind v4 · TypeScript strict |
| **Relacionados** | `design-doc.md` (Approved), `design-doc-catalogo-f1.md` (DD-CAT-01), `design-doc-catalogo-f2.md` (DD-CAT-02), `plan-catalogo-f3.md`, `docs/04-datos/modelo-logico-er.md`, `docs/04-datos/estrategia-datos.md`, `docs/04-datos/diccionario-datos.md`, `docs/04-datos/reglas-negocio.md`, `docs/05-scrum/backlog-inicial.md` |
| **Decisiones que mandan** | `decisiones-comandante.md` C-01…C-15. En especial **C-02** (dinero `BIGINT` centavos + IVA 1900 bp), **C-09** (costes/comisiones sin IVA) y **C-12** (enlaces y precedencia). Este documento **no contradice** C-01…C-15. |
| **Decisiones del Comandante que cierran preguntas** | `DD-CAT2-Q3` (slug parcial con condición), `DD-CAT2-Q7` (`size` → `presentation`), `DD-CAT2-Q8` (`available` manual), `DD-CAT2-Q9` (IVA incluido + nota C-09), `DD-CAT2-Q10` (galería por `MediaAssignment.productId`). Ver §10. |
| **Precedencia** | Ante conflicto: `decisiones-comandante.md` > este DD enmendado > `design-doc.md` > artefactos de dominio. Este DD **revoca parcialmente** `DD-CAT-Q4` (`brand` como texto libre) y **confirma** `DD-CAT-Q6` (borrado lógico). |
| **Alcance aprobado por el cliente** | **Catálogo completo, SIN inventario.** Fuera: `sites`, `lots`, `inventory_lots`, `inventory_by_site`, `inventory_movements`, reservas, FEFO, stock, carrito, checkout, pedidos, pagos, envíos, cupones y cuenta de cliente. |
| **Regla de oro** | Ninguna línea de código de producción se escribe antes de que este documento pase a **Approved**. El SQL de §4.4 es **de referencia**: cada carpeta de migración es el diff del schema Prisma **más** SQL manual adjunto, y **§4.4 manda en la parte manual**. |

---

## Resumen ejecutivo (español, para el cliente)

Hoy el catálogo es texto: el precio es una cadena (`$ 45.000`), la marca es un texto repetido, no
hay categorías (las rutas `/piel` y `/cabello` son páginas fijas), no hay atributos buscables y no
hay variantes. Este diseño convierte el catálogo en **dato estructurado sin inventario**.

Se añaden precios en centavos (`BIGINT`) con `currency='COP'` y `taxRateBp=1900` (IVA **incluido**,
C-02/C-09), `Brand`, un árbol de `Category` de dos niveles con `path` materializado,
`Attribute`/`AttributeValue`/`ProductAttributeValue`, `ProductVariant` con `presentation` (que
sustituye a `size`) y `MediaAssignment.productId` como FK real (sustituye al slug en la galería).

`priceLabel` se conserva como fallback visual; el admin y el CTA de WhatsApp no se rompen. El slug
pasa a único **parcial** con la condición aprobada: se libera solo si el producto nunca se publicó
(`WHERE deletedAt IS NULL OR publishedAt IS NOT NULL`). `available` sigue siendo el interruptor
manual; el `status` de variante es dato futuro. Las facetas conviven con `skinTypes`/`usageTypes`
hasta la contracción. Se resuelve la deuda de `howToUse` con M9.

Todo se migra con **expand/contract** y `down.sql`, en 9 migraciones numeradas, con backfills por
lotes que **nunca inventan datos** y con código desplegado entre la expansión y la contracción. No
hay `db push`, no hay cambio destructivo en caliente y cada paso es reversible.

---

## 1. Contexto y problema

### 1.1 Qué existe hoy (verificado en el repo)

| Hecho | Evidencia |
|---|---|
| `Product` tiene `brand VARCHAR(120)` (texto libre), `priceLabel VARCHAR(60)` (texto), `size VARCHAR(40)`, arrays `skinTypes`/`usageTypes` (GIN), `benefits`, `instructions`, `precautions`, `ingredients`, `available`, `published`, SEO y `deletedAt`. | `prisma/schema.prisma:125-158` |
| `howToUse` sigue existiendo aunque el dominio ya no lo lee; la migración B que lo borra (`20261223000000_drop_product_how_to_use`) **no existe**. | `prisma/schema.prisma:132-134`, `design-doc-catalogo-f2.md:476-489` |
| `MediaAssignment.refKey` es un `VARCHAR(200)` **sin FK** que guarda el slug del producto para `PRODUCT_GALLERY`; cambiar el slug reescribe `refKey` a mano. | `prisma/schema.prisma:66-90`, `app/api/v1/products/[id]/route.ts:195-200` |
| La unicidad de galería es `(scope, slot, refKey, position)` + `@@unique([mediaId, scope, slot])` + índice parcial `WHERE scope='HOME'`. | `prisma/schema.prisma:80-89`, migración `20261215000000_add_product_catalog` |
| `/piel` y `/cabello` son páginas estáticas con el texto «Catálogo pendiente de publicar». | `app/piel/page.tsx`, `app/cabello/page.tsx` |
| El admin de productos edita `brand` como texto, `size` como texto y `priceLabel` como texto. | `app/admin/(dashboard)/products/[id]/ProductForm.tsx:206-340` |
| El modelo objetivo (~30 entidades) ya define `brands`, `categories`, `product_categories`, `attributes`, `attribute_values`, `product_attribute_values`, `product_variants`, `variant_attribute_values`, `product_media`. | `docs/04-datos/modelo-logico-er.md:98-186` |
| El harness de integración aplica las migraciones **partiendo el SQL por `;`**, lo que rompe `DO $$ ... $$` y `CREATE FUNCTION`. | `tests/integration/helpers/media-admin-harness.ts:19-28` |
| Los tests crean productos con `brand` y `refKey` directamente y usan `upsert`/`update` con `where: { slug }`. | `tests/integration/product-page.integration.test.ts:43-111`, `tests/integration/home-content.integration.test.ts:99,185,217`, `tests/dynamic-e2e/home-dynamic.spec.ts:183,558,579` |

### 1.2 El problema

1. **El precio no es dato.** `$ 45.000` es una cadena: no se puede ordenar, filtrar, sumar ni
   cuadrar con IVA. C-02 manda `BIGINT` en centavos y 1900 bp, pero el catálogo sigue en texto.
2. **La marca no es entidad.** No se puede filtrar por marca ni evitar que «L'Oréal»,
   «L'ORÉAL» y «Loreal» sean tres marcas distintas.
3. **Las categorías no existen.** `/piel` y `/cabello` son páginas fijas; no hay forma de
   asignar un producto a una categoría ni de generar un listado.
4. **Las facetas son arrays privados.** `skinTypes`/`usageTypes` no son un catálogo de atributos:
   no hay `concern`, `tone`, `hair_type`, ni valores controlados por el admin.
5. **No hay variantes.** `size` es un texto suelto; no hay SKU, presentación, precio por
   variante ni atributos que diferencien SKUs. CAT-04 (PDP con variantes) no tiene dónde apoyarse.
6. **La galería depende del slug.** `refKey` es un string sin integridad referencial: si el slug
   cambia y el `UPDATE` de reescritura falla o se olvida, las imágenes quedan huérfanas.
7. **Deuda abierta.** La migración B de `howToUse` fue anunciada y nunca se creó.

### 1.3 Historias de usuario que habilita

- **Como** operadora, **quiero** precios en centavos, marcas, categorías, atributos y variantes
  en el admin, **para** publicar 300–800 SKUs sin depender de código.
- **Como** clienta, **quiero** filtrar por marca, categoría, tipo de piel y precio, **para**
  encontrar el producto en ≤3 interacciones (CAT-02).
- **Como** clienta, **quiero** ver la presentación y el precio de la variante que elijo, **para**
  no llamar a la tienda (CAT-04).
- **Como** asesora, **quiero** renombrar el slug de un borrador sin perder las fotos, **para**
  corregir una URL sin volver a subir imágenes.

---

## 2. No-objetivos

| # | No se hace en este DD | Por qué | Dónde se reevalúa |
|---|---|---|---|
| N-V2-1 | **Inventario, lotes, FEFO, stock por sede, reservas.** | Excluido explícitamente por el cliente; C-01 manda pero no es parte de este catálogo. | `INV-01` / Sprint 2-3 |
| N-V2-2 | **Carrito, checkout, pedidos, pagos, envíos, cupones, cuenta de cliente.** | Fuera de alcance; el cierre sigue siendo WhatsApp. | F3+ |
| N-V2-3 | **UI de variantes en el PDP** (selector, precio que cambia, `?variant=`). | El alcance es el **modelo de datos**; la UI es `CAT-04` (S3). | `CAT-04` |
| N-V2-4 | **PLP con facetas y listados** (`/piel`, `/cabello` conectados, `/marcas`). | `CAT-02`/F3. Aquí solo se deja el árbol de categorías como dato. | `CAT-02` |
| N-V2-5 | **Tabla `presentations`** (catálogo de presentaciones con `quantity`/`unit`). | El ERD la propone, pero el alcance pide `presentation` en la variante; añadirla ahora es scope creep sin inventario ni checkout. | F3, si el cliente aporta presentaciones reales |
| N-V2-6 | **`ProductStatus` (`DRAFT`/`ACTIVE`/`ARCHIVED`).** | Duplica `published` + `available`, rompería F1/F2 y no aporta hasta que exista un flujo de aprobación. | F3 |
| N-V2-7 | **`sku_base`, `requires_batch`, `is_featured`, `search_vector`, `active_ingredients`, `specifications`.** | Campos del ERD no pedidos; `search_vector` es F3 y `requires_batch` es inventario. | F3 / inventario |
| N-V2-8 | **Migrar `skinTypes`/`usageTypes` a facetas en este DD.** | Se **conviven** (arrays + `product_attribute_values`) y se eliminan en la contracción; la UI de filtros es F3. | `CAT-02` |
| N-V2-9 | **Tabla `product_media` del ERD.** | **Decisión del Comandante (DD-CAT2-Q10):** se usa `MediaAssignment.productId`. | F3, si se necesitan `role`/`variant_id` |
| N-V2-10 | **Cambiar el comportamiento público del PDP ni del CTA.** | RNF-F2-01 y los E2E actuales deben quedarse en verde. | — |
| N-V2-11 | **Multi-moneda, `MeasureUnit`, `AttributeType` más allá de lo necesario.** | Colombia, COP, español. | F3+ |
| N-V2-12 | **Modificar `prototipo/`.** | Es la referencia histórica del prototipo; queda **fuera de alcance** (no se toca ni se migra). | — |

---

## 3. Requerimientos

### 3.1 Funcionales

| ID | Requerimiento |
|---|---|
| RF-V2-01 | `Product` incorpora `brandId` (FK `brands`), `priceCents`, `currency`, `taxRateBp`, `publishedAt`, y relaciones a categorías, atributos y variantes. |
| RF-V2-02 | `Brand` es una entidad administrable (`slug`, `name`, `isActive`, `position`, borrado lógico) y el texto libre `Product.brand` se migra a filas. |
| RF-V2-03 | `Category` es un árbol con `parentId`, `path` materializado, `depth`, `isActive`, `position` y borrado lógico; `ProductCategory` une con `isPrimary` y `position`. Las rutas `/piel` y `/cabello` pasan a datos. |
| RF-V2-04 | `Attribute` (`code`, `type`, `isFilterable`, `isVariantAxis`) + `AttributeValue` + `ProductAttributeValue`; backfill de `skinTypes`/`usageTypes` y convivencia hasta la contracción. |
| RF-V2-05 | `ProductVariant` (`sku`, `barcode`, `presentation`, `priceCents`, `compareAtPriceCents`, `costCents`, `status`, `position`, `isDefault`) + `VariantAttributeValue`; `presentation` sustituye a `size` (DD-CAT2-Q7) y el backfill copia `size` → `presentation`. |
| RF-V2-06 | `MediaAssignment` incorpora `productId` (FK `products`, `ON DELETE CASCADE`) como fuente de la galería (DD-CAT2-Q10). Se mantiene `refKey` para Home/resaltados y la regla de unicidad `(scope, slot, refKey, position)` + el índice parcial `WHERE scope='HOME'`. |
| RF-V2-07 | `slug` es único **parcial** con la condición `WHERE deletedAt IS NULL OR publishedAt IS NOT NULL` (DD-CAT2-Q3): un producto nunca publicado que se borra libera su slug; uno que alguna vez se publicó lo mantiene quemado. |
| RF-V2-08 | `publishedAt` se fija en la transición a `published=true`; se usa para ordenar y para SEO. |
| RF-V2-09 | Resolución de la deuda: la migración `20261223000000_drop_product_how_to_use` se crea y se ejecuta tras la ventana de expand/contract. |
| RF-V2-10 | Todo importe nuevo es `BIGINT` en centavos; `currency='COP'`; `taxRateBp=1900` con `CHECK 0..10000` (C-02). El precio de catálogo **incluye IVA** (DD-CAT2-Q9). |
| RF-V2-11 | El código actual (admin, PDP, Home, reseñas) sigue en verde tras cada release, o se actualiza en la misma PR con plan explícito. |
| RF-V2-12 | `PublicVariantDto` y `AdminVariantDto` son contratos separados con allowlist; el DTO público **prohíbe** `costCents`, `barcode`, `sku`, `deletedAt` y `createdAt`. `BigInt` viaja como `string` en el wire. |
| RF-V2-13 | Toda mutación de marca, categoría, atributo, variante o precio escribe `AdminAudit` con `before`/`after`; `entityId` es el **UUID** del producto. |
| RF-V2-14 | El harness de integración aplica las migraciones con un parser consciente de dollar-quoting, soporta `applyDown` y aplicación incremental sobre datos legacy. |
| RF-V2-15 | Existe un dataset determinista de catálogo para pruebas de migración y humo. |
| RF-V2-16 | `available` sigue siendo el interruptor manual; `ProductVariant.status` es dato futuro y **no** gobierna disponibilidad (DD-CAT2-Q8). |

### 3.2 No funcionales

| ID | Requerimiento | Umbral / evidencia |
|---|---|---|
| RNF-V2-01 | **Migraciones expand/contract** con `down.sql`; nunca `db push`; nada destructivo en el mismo release. | Revisión `forge-reviewer` + `forge-infra` |
| RNF-V2-02 | **Backfill por lotes** de 1.000 filas con pausa y progreso; bucle con guardián de iteraciones y aserción final. | `estrategia-datos.md` §1; `RAISE NOTICE`/`RAISE EXCEPTION` |
| RNF-V2-03 | **Enums solo aditivos.** | `ALTER TYPE ... ADD VALUE`; nunca `DROP VALUE` |
| RNF-V2-04 | **CHECKs e índices parciales en SQL manual** (Prisma no los expresa). | `diccionario-datos.md` §11 |
| RNF-V2-05 | **Rendimiento:** el PDP no sube de 5 consultas; el listado de admin sigue con cursor. | Test de conteo de queries + `EXPLAIN` |
| RNF-V2-06 | **Accesibilidad:** los nuevos controles del admin con `<label>`, foco visible y `aria-live`; axe sin violaciones críticas. | `forge-qualis` |
| RNF-V2-07 | **Privacidad:** sin PII nueva; el DTO público no expone `storageKey`, `costCents`, `barcode`, `sku` ni datos de autor. | Revisión `forge-sentinel` + test de contrato |
| RNF-V2-08 | **Reversibilidad:** cada release tiene rollback de código (Vercel) y de BD (`down.sql` o *forward fix*). | §8 |
| RNF-V2-09 | **Compatibilidad de tests:** el harness aplica las nuevas migraciones, soporta `down.sql` y limpia las nuevas tablas en orden de FK. | `tests/integration/helpers/media-admin-harness.ts` |
| RNF-V2-10 | **Consistencia de tipos de fecha:** `TIMESTAMP(3)` en SQL y `DateTime` en Prisma para **todos** los campos nuevos; gate de CI con `prisma migrate diff`. | CI |
| RNF-V2-11 | **Idioma:** código y comentarios en inglés; copy de interfaz y documento en español. | Revisión |

### 3.3 Restricciones heredadas

- **C-02:** `priceCents BIGINT`, `currency CHAR(3)='COP'`, `taxRateBp=1900`. Fórmula canónica
  `base_cents = round_half_up(total_line_cents / 1.19)`; los precios de catálogo **incluyen IVA**.
- **C-09 (matizado por DD-CAT2-Q9):** los importes **sin IVA** que menciona C-09 son **costes y
  comisiones de pasarela**, no el precio de catálogo. El precio de catálogo (`priceCents`) **sí
  lleva IVA incluido**; el IVA se deriva con la fórmula de C-02. No hay doble conteo.
- **C-01 / vocabulario:** no se toca `site_id` (fuera de alcance), pero queda prohibido
  `branch_id`/`sucursal_id` como identificador técnico.
- **C-12:** enlaces relativos convertidos en enlaces; formato de pedido/cupón no aplica aquí.
- **RNF-F2-01:** el PDP sigue con ≤5 queries y `force-dynamic`.

---

## 4. Solución propuesta

### 4.1 Modelo resultante (mermaid, alineado con el SQL de §4.4)

```mermaid
erDiagram
    BRAND {
        UUID id PK
        String slug UK "parcial WHERE deleted_at IS NULL"
        String name
        Boolean is_active
        Int position
        TIMESTAMP(3) created_at
        TIMESTAMP(3) updated_at
        TIMESTAMP(3) deleted_at
    }
    CATEGORY {
        UUID id PK
        UUID parent_id FK "NULL = raiz"
        String slug UK "parcial WHERE deleted_at IS NULL"
        String name
        String path "materializado /piel/antiarrugas"
        Int depth "0..5; MVP 0..1"
        Boolean is_active
        Int position
        TIMESTAMP(3) created_at
        TIMESTAMP(3) updated_at
        TIMESTAMP(3) deleted_at
    }
    PRODUCT_CATEGORY {
        UUID product_id PK FK
        UUID category_id PK FK
        Boolean is_primary
        Int position
    }
    ATTRIBUTE {
        UUID id PK
        String code UK
        String name
        AttributeType type
        Boolean is_filterable
        Boolean is_variant_axis
        Int position
        TIMESTAMP(3) created_at
        TIMESTAMP(3) updated_at
    }
    ATTRIBUTE_VALUE {
        UUID id PK
        UUID attribute_id FK
        String code
        String label
        String hex_color
        Int position
    }
    PRODUCT_ATTRIBUTE_VALUE {
        UUID product_id PK FK
        UUID attribute_id PK FK
        UUID attribute_value_id PK FK
    }
    PRODUCT_VARIANT {
        UUID id PK
        UUID product_id FK
        String sku "UK parcial sku no nulo y no borrado"
        String barcode "UK parcial barcode no nulo y no borrado"
        String presentation "sustituye a size"
        BigInt price_cents "NULL si no parseable"
        BigInt compare_at_price_cents
        BigInt cost_cents
        VariantStatus status
        Boolean is_default
        Int position
        TIMESTAMP(3) created_at
        TIMESTAMP(3) updated_at
        TIMESTAMP(3) deleted_at
    }
    VARIANT_ATTRIBUTE_VALUE {
        UUID variant_id PK FK
        UUID attribute_id PK FK
        UUID attribute_value_id FK
    }
    MEDIA_ASSIGNMENT {
        UUID id PK
        UUID media_id FK
        MediaScope scope
        MediaSlot slot
        String ref_key "Home: highlight/banner; PRODUCT: legado"
        UUID product_id FK "PRODUCT_GALLERY"
        Int position
        String alt
        TIMESTAMP(3) created_at
        TIMESTAMP(3) updated_at
    }
    PRODUCT {
        UUID id PK
        UUID brand_id FK
        String slug "UK parcial WHERE deleted_at IS NULL OR published_at IS NOT NULL"
        String name
        String short_description
        String description
        String instructions
        String precautions
        String[] benefits
        String ingredients
        String price_label "fallback visual"
        BigInt price_cents
        String currency "COP"
        Int tax_rate_bp "1900"
        Boolean available
        Boolean published
        TIMESTAMP(3) published_at
        TIMESTAMP(3) created_at
        TIMESTAMP(3) updated_at
        TIMESTAMP(3) deleted_at
    }
    REVIEW {
        UUID id PK
        UUID product_id FK
    }

    BRAND ||--o{ PRODUCT : "posee"
    CATEGORY ||--o{ CATEGORY : "padre de"
    CATEGORY ||--o{ PRODUCT_CATEGORY : "clasifica"
    PRODUCT ||--o{ PRODUCT_CATEGORY : "pertenece a"
    PRODUCT ||--o{ PRODUCT_ATTRIBUTE_VALUE : "describe"
    ATTRIBUTE ||--o{ ATTRIBUTE_VALUE : "domina"
    ATTRIBUTE ||--o{ PRODUCT_ATTRIBUTE_VALUE : "aplica a"
    ATTRIBUTE_VALUE ||--o{ PRODUCT_ATTRIBUTE_VALUE : "valor de"
    PRODUCT ||--o{ PRODUCT_VARIANT : "se ofrece como"
    PRODUCT_VARIANT ||--o{ VARIANT_ATTRIBUTE_VALUE : "tiene ejes"
    ATTRIBUTE ||--o{ VARIANT_ATTRIBUTE_VALUE : "define eje"
    ATTRIBUTE_VALUE ||--o{ VARIANT_ATTRIBUTE_VALUE : "valor de eje"
    PRODUCT ||--o{ MEDIA_ASSIGNMENT : "galeria (product_id)"
    MEDIA ||--o{ MEDIA_ASSIGNMENT : "usada en"
    PRODUCT ||--o{ REVIEW : "tiene"
```

> **Nota de alineación:** todas las columnas de fecha nuevas son `TIMESTAMP(3)` (la convención
> existente en el repo) y en Prisma se declaran como `DateTime` (sin `@db.Timestamptz`). El
> mermaid refleja exactamente las columnas que crea el SQL de §4.4. `PRODUCT_CATEGORY`,
> `PRODUCT_ATTRIBUTE_VALUE` y `VARIANT_ATTRIBUTE_VALUE` son tablas de unión y no llevan
> `created_at`/`updated_at` (igual que el resto de uniones del ERD). `ATTRIBUTE_VALUE` tampoco.

### 4.2 `Product` antes / después (campo a campo)

| Campo | Antes (F1/F2) | Después (contrato) | Migración | Motivo |
|---|---|---|---|---|
| `id` | `String @db.Uuid PK` | igual | — | — |
| `slug` | `String @unique VarChar(180)` (global) | `VarChar(180)`, **único parcial** `WHERE deletedAt IS NULL OR publishedAt IS NOT NULL` | M7 | DD-CAT2-Q3: evita el secuestro de URL sin quemar slugs de borradores nunca publicados |
| `name` | `String VarChar(200)` | igual | — | — |
| `brand` | `String VarChar(120)` (texto libre) | **eliminado**; nace `brandId` | M1 (add), M8 (drop) | Marca como entidad (CAT-02) |
| `brandId` | — | `Uuid?` → `NOT NULL` FK `brands` `RESTRICT` | M1, M8 | Fuente de verdad de la marca |
| `shortDescription` | `String? VarChar(400)` | igual | — | — |
| `description` | `String? Text` | igual | — | — |
| `howToUse` | `String? Text` | **eliminado** | M9 | Deuda DD-CAT-02; el dominio ya lee `instructions` |
| `instructions` | `String? Text` | igual | — | — |
| `precautions` | `String? Text` | igual | — | — |
| `benefits` | `String[] default []` | igual | — | — |
| `size` | `String? VarChar(40)` | **eliminado**; nace `ProductVariant.presentation` | M5 (backfill), M8 (drop) | DD-CAT2-Q7 |
| `skinTypes` | `SkinType[] default []` (GIN) | **eliminado**; nace `product_attribute_values` | M3 (add), M8 (drop) | Facetas controladas; conviven hasta F3 |
| `usageTypes` | `UsageType[] default []` (GIN) | **eliminado**; nace `product_attribute_values` | M3 (add), M8 (drop) | Ídem |
| `ingredients` | `String? Text` | igual | — | — |
| `priceLabel` | `String? VarChar(60)` | **se conserva** como fallback visual | — | El admin y el CTA de WhatsApp hoy dependen de él |
| `priceCents` | — | `BigInt?` (`CHECK >= 0`), **IVA incluido** | M4 | C-02 / DD-CAT2-Q9; `NULL` = precio no estructurado |
| `currency` | — | `String @db.Char(3) NOT NULL default 'COP'` | M4 | C-02 |
| `taxRateBp` | — | `Int NOT NULL default 1900`, `CHECK 0..10000` | M4 | C-02 (1900 bp, nunca rate decimal) |
| `available` | `Boolean default true` | igual (**interruptor manual**) | — | DD-CAT2-Q8; el `status` de variante es dato futuro |
| `published` | `Boolean default false` | igual | — | — |
| `publishedAt` | — | `DateTime?` | M4 | Orden PLP y SEO; `NULL` si nunca se publicó |
| `seoTitle` / `seoDescription` | `String?` | igual | — | — |
| `createdAt` / `updatedAt` / `deletedAt` | `TIMESTAMP(3)` | igual | — | — |
| `reviews` | `Review[]` | igual | — | — |
| `brand` / `categories` / `attributeValues` / `variants` / `mediaAssignments` | — | relaciones nuevas | M1/M2/M3/M5/M6 | — |

### 4.3 Decisiones de diseño (y por qué ganan)

| # | Decisión | Por qué gana |
|---|---|---|
| D-V2-01 | **Expand/contract puro:** columnas/FK nuevas → backfill → código dual-write → contracción. | El código actual nunca deja de funcionar; cada release es reversible. |
| D-V2-02 | **`priceCents` nullable** (desviación del ERD). | No se inventan precios: un `priceLabel` no parseable queda `NULL` y el PDP usa `priceLabel`. Un `NOT NULL` con `0` mentiría. |
| D-V2-03 | **`taxRateBp` y `currency` sí son `NOT NULL` con default.** | Son constantes de negocio (C-02), no datos del cliente. |
| D-V2-04 | **Backfill de una variante por defecto** (`isDefault=true`, `presentation=size`, `priceCents` el del producto, `sku=NULL`). | CAT-04 necesita una variante seleccionable; `sku` se deja `NULL` para no inventar códigos. |
| D-V2-05 | **Atributos conviven con los arrays** hasta la contracción. | F3 es quien consume facetas; eliminar los arrays antes rompería F2 y los tests. |
| D-V2-06 | **Galería por `productId` FK, no por slug** (DD-CAT2-Q10). | El slug es una URL, no una clave; la FK da `ON DELETE CASCADE` y elimina la reescritura manual. |
| D-V2-07 | **`slug` único parcial `WHERE deletedAt IS NULL OR publishedAt IS NOT NULL`** (DD-CAT2-Q3). | Un borrador nunca publicado libera su slug; un producto que alguna vez fue público lo mantiene quemado, evitando el secuestro de URL/SEO. |
| D-V2-08 | **Sin `ProductStatus`, sin `presentations`, sin `product_media`.** | Ver §5: duplicarían estado o añadirían una tabla sin beneficio hasta F3. |
| D-V2-09 | **`publishedAt` = último `publish`; `NULL` si nunca.** | Permite ordenar y dar fecha sin inventar; backfill de publicados existentes = `updatedAt` (aproximación documentada). |
| D-V2-10 | **M9 reutiliza el nombre planificado** `20261223000000_drop_product_how_to_use`. | Cierra la deuda exactamente donde la documentación la anunció. |
| D-V2-11 | **Fechas nuevas `TIMESTAMP(3)` + `DateTime`.** | Unifica con la convención existente y evita mezclar tipos en una misma tabla. Gate `prisma migrate diff`. |
| D-V2-12 | **Borrado lógico por defecto en `brands` y `categories`;** el físico responde `409 *_IN_USE` y borrar una categoría desadhiere productos con confirmación y auditoría. | Consistente con `deletedAt` de `Product` (DD-CAT-Q6) y con el principio de no perder historial. |
| D-V2-13 | **`publishedAt` es inmutable y server-managed:** solo se fija en la transición `published=true`; nunca se limpia al despublicar ni se acepta del body. | Evita perder la fecha de publicación y que el cliente la manipule; sostiene la condición de quemado de slug. |

### 4.4 Plan de migraciones (numeradas)

> **Convención:** `YYYYMMDDHHMMSS_nombre`. Cada carpeta lleva `migration.sql` y `down.sql`.
> **Cada carpeta = diff del schema Prisma + SQL manual adjunto; §4.4 manda en la parte manual**
> (corrección del hallazgo 29). Nunca se aplica una migración destructiva en el mismo release que
> una expansión. **El DDL no es idempotente:** `migrate deploy` aplica cada carpeta **una sola
> vez**; el reintento tras un fallo se hace con *forward fix* o restauración, no reejecutando el
> DDL (hallazgo 18). Las **secciones de backfill sí son idempotentes** (usando tablas temporales
> de marcación).

| # | Carpeta | Tipo | Apertura | Backfill | Cierre | `down.sql` | Release |
|---|---|---|---|---|---|---|---|
| M1 | `20261218000000_add_brands` | expand | `brands` + `products.brandId` (nullable) + FK/index | sí, INSERT y UPDATE separados, dedupe `DISTINCT ON` por slug, asignación por slug, guardián y aserción | — | drop FK/column/table | 1 |
| M2 | `20261218000001_add_categories` | expand | `categories` + `product_categories` + FKs | no (no hay categorías hoy); seed de raíces | — | drop tables | 1 |
| M3 | `20261218000002_add_attributes` | expand | `attributes`, `attribute_values`, `product_attribute_values` + `AttributeType` | sí, con `::text`/`::text[]`, reintento por par, guardián y aserción | — | drop tables/type | 1 |
| M4 | `20261218000003_add_product_price_fields` | expand | `priceCents`, `currency`, `taxRateBp`, `publishedAt` + CHECKs/índices | sí, parser plpgsql total, marcador, guardián y aserción | — | drop columns/índices/function | 1 |
| M5 | `20261218000004_add_product_variants` | expand | `product_variants`, `variant_attribute_values`, `VariantStatus` | sí, 1 variante por defecto por producto (`size`→`presentation`) | — | drop tables/type | 1 |
| M6 | `20261218000005_add_media_assignment_product_id` | expand | `media_assignments.productId` + FK + índice único parcial `WHERE scope='PRODUCT'` | sí, `refKey`→`productId`, guardián y `RAISE EXCEPTION` si quedan huérfanos | — | drop index/FK/column | 1 |
| M7 | `20261219000000_product_slug_partial_unique` | contract (constraint) | índice único parcial `products_slug_live_key` con la condición de DD-CAT2-Q3 | no | drop `products_slug_key` | recreate global con dedupe previo | 2 |
| M8 | `20261219000001_contract_catalog_v2` | contract | — | no | `brandId SET NOT NULL`; drop `brand`, `size`, `skinTypes`, `usageTypes`, índices GIN, tipos `SkinType`/`UsageType`, función de precio | crear tipos primero, reconstruir desde facetas/variantes; *forward fix* si no es fiel | 2 |
| M9 | `20261223000000_drop_product_how_to_use` | contract (deuda) | — | no | drop `howToUse` | re-add + copiar desde `instructions` | 3 |

**Orden de despliegue (código ↔ BD) y flag de dual-write:**

| Release | Flag | BD | Código | Gate |
|---|---|---|---|---|
| 1 | `CATALOG_V2_DUAL_WRITE=true` (default en este release) | M1–M6 (expand) | `catalogo-v2-expand`: escribe `brandId`+`brand`, `productId`+`refKey`, `priceCents`+`priceLabel`, arrays+facetas; lee con fallback | tests de integración, admin-e2e y PDP e2e en verde |
| 2 | `CATALOG_V2_DUAL_WRITE=false` (o eliminado) | **D+2:** desplegar código `catalogo-v2-contract` → verificar → **M7** → verificar → **M8** → verificar | lee solo `brandId`/`productId`/`priceCents`/facetas | harness actualizado; 0 columnas legacy leídas |
| 3 | — | M9 (deuda) | sin cambios (solo tests que referencian `howToUse`) | 24 h de soak tras el release 2 |

> **Regla:** nunca se aplica M8 antes del código `catalogo-v2-contract`; nunca se aplica M9 antes
> de actualizar `tests/integration/reviews.integration.test.ts` y
> `tests/dynamic-e2e/home-dynamic.spec.ts`. El flag `CATALOG_V2_DUAL_WRITE` solo gobierna el
> **dual-write** del release 1; el release 2 lo elimina.

#### M1 — `20261218000000_add_brands`

```sql
-- Apertura
CREATE TABLE "brands" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(120) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "brands_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "brands_slug_key" ON "brands"("slug") WHERE "deleted_at" IS NULL;
CREATE INDEX "brands_is_active_position_idx" ON "brands"("is_active", "position");

ALTER TABLE "products" ADD COLUMN "brandId" UUID;
CREATE INDEX "products_brandId_idx" ON "products"("brandId");
ALTER TABLE "products" ADD CONSTRAINT "products_brandId_fkey"
    FOREIGN KEY ("brandId") REFERENCES "brands"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Marca reservada para productos con brand vacía (no se inventa una marca comercial).
INSERT INTO "brands" ("id", "slug", "name", "is_active", "position", "updated_at")
VALUES (gen_random_uuid(), 'sin-marca', 'Sin marca', true, 9999, now())
ON CONFLICT ("slug") WHERE "deleted_at" IS NULL DO NOTHING;

-- Backfill: INSERT y UPDATE en sentencias separadas; dedupe por slug normalizado
-- (DISTINCT ON) y asignación por slug. Las marcas vacías se asignan a 'sin-marca'.
CREATE TEMPORARY TABLE "catalog_m1_done" ("productId" UUID PRIMARY KEY);

DO $$
DECLARE
    batch constant integer := 1000;
    max_iter constant integer := 10000;
    stall_limit constant integer := 3;
    i integer := 0;
    marked integer := 0;
    remaining integer := 1;
    prev_remaining integer := -1;
    stall integer := 0;
BEGIN
    LOOP
        i := i + 1;
        EXIT WHEN i > max_iter;

        -- 1) INSERT: una marca por slug normalizado (canónico: min(display_name)).
        INSERT INTO "brands" ("id", "slug", "name", "is_active", "position", "updated_at")
        SELECT gen_random_uuid(), s.norm_slug, min(s.display_name), true, 0, now()
          FROM (
                SELECT DISTINCT ON (n.norm_slug) n.norm_slug, n.display_name
                  FROM (
                        SELECT CASE WHEN btrim(p."brand") = ''
                                      OR trim(both '-' from lower(regexp_replace(p."brand", '[^a-zA-Z0-9]+', '-', 'g'))) = ''
                                    THEN 'sin-marca'
                                    ELSE trim(both '-' from lower(regexp_replace(p."brand", '[^a-zA-Z0-9]+', '-', 'g'))) END AS norm_slug,
                               CASE WHEN btrim(p."brand") = ''
                                      OR trim(both '-' from lower(regexp_replace(p."brand", '[^a-zA-Z0-9]+', '-', 'g'))) = ''
                                    THEN 'Sin marca' ELSE p."brand" END AS display_name
                  FROM "products" p
                 WHERE p."brandId" IS NULL
                   AND p."id" NOT IN (SELECT "productId" FROM "catalog_m1_done")
                       ) n
                 ORDER BY n.norm_slug, n.display_name
               ) s
         WHERE s.norm_slug <> ''
         GROUP BY s.norm_slug
        ON CONFLICT ("slug") WHERE "deleted_at" IS NULL DO NOTHING;

        -- 2) UPDATE: asigna por slug normalizado.
        WITH picked AS (
            SELECT p."id",
                   CASE WHEN btrim(p."brand") = ''
                             OR trim(both '-' from lower(regexp_replace(p."brand", '[^a-zA-Z0-9]+', '-', 'g'))) = ''
                        THEN 'sin-marca'
                        ELSE trim(both '-' from lower(regexp_replace(p."brand", '[^a-zA-Z0-9]+', '-', 'g'))) END AS norm_slug
              FROM "products" p
             WHERE p."brandId" IS NULL
               AND p."id" NOT IN (SELECT "productId" FROM "catalog_m1_done")
             ORDER BY p."id"
             LIMIT batch
               FOR UPDATE SKIP LOCKED
        ), updated AS (
            UPDATE "products" p
               SET "brandId" = b."id"
              FROM picked pk
              JOIN "brands" b ON b."slug" = pk.norm_slug
             WHERE p."id" = pk."id"
            RETURNING p."id"
        )
        INSERT INTO "catalog_m1_done" ("productId")
        SELECT "id" FROM updated
        ON CONFLICT DO NOTHING;

        GET DIAGNOSTICS marked = ROW_COUNT;

        SELECT count(*) INTO remaining
          FROM "products" p
         WHERE p."brandId" IS NULL
           AND p."id" NOT IN (SELECT "productId" FROM "catalog_m1_done");

        -- Contador de estancamiento: un lock transitorio (SKIP LOCKED) no debe
        -- convertirse en fallo inmediato, pero tampoco en bucle infinito.
        IF remaining = prev_remaining THEN
            stall := stall + 1;
        ELSE
            stall := 0;
        END IF;
        prev_remaining := remaining;

        RAISE NOTICE 'M1 iter %: marcados=% remaining=% stall=%', i, marked, remaining, stall;
        EXIT WHEN remaining = 0;
        IF stall >= stall_limit THEN
            RAISE EXCEPTION 'M1 estancado tras % iteraciones sin progreso (remaining=%)', stall_limit, remaining;
        END IF;
        PERFORM pg_sleep(0.05);
    END LOOP;

    IF remaining > 0 THEN
        RAISE EXCEPTION 'M1 backfill incompleto: % productos con marca no vacia siguen sin brandId', remaining;
    END IF;
END $$;

DROP TABLE "catalog_m1_done";
```

```sql
-- down.sql
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_brandId_fkey";
DROP INDEX IF EXISTS "products_brandId_idx";
ALTER TABLE "products" DROP COLUMN IF EXISTS "brandId";
DROP INDEX IF EXISTS "brands_is_active_position_idx";
DROP INDEX IF EXISTS "brands_slug_key";
DROP TABLE IF EXISTS "brands";
```

> **Riesgo:** dos nombres pueden normalizar al mismo slug (`L'Oréal` vs `L'Or Al`); el
> `DISTINCT ON` elige un canónico y la asignación es **por slug**, así que ningún producto se
> queda sin marca. La lista resultante se revisa con el cliente (T18).

#### M2 — `20261218000001_add_categories`

```sql
-- Apertura
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "parentId" UUID,
    "slug" VARCHAR(140) NOT NULL,
    "name" VARCHAR(140) NOT NULL,
    "path" VARCHAR(400) NOT NULL,
    "depth" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "categories_parentId_fkey"
        FOREIGN KEY ("parentId") REFERENCES "categories"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "categories_depth_check" CHECK ("depth" BETWEEN 0 AND 5)
);
CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug") WHERE "deleted_at" IS NULL;
CREATE INDEX "categories_parentId_position_idx" ON "categories"("parentId", "position");
CREATE INDEX "categories_path_idx" ON "categories"("path");

CREATE TABLE "product_categories" (
    "productId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "product_categories_pkey" PRIMARY KEY ("productId", "categoryId"),
    CONSTRAINT "product_categories_productId_fkey"
        FOREIGN KEY ("productId") REFERENCES "products"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "product_categories_categoryId_fkey"
        FOREIGN KEY ("categoryId") REFERENCES "categories"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "product_categories_categoryId_position_idx"
    ON "product_categories"("categoryId", "position");
CREATE UNIQUE INDEX "product_categories_primary_key"
    ON "product_categories"("productId") WHERE "is_primary";

-- Backfill: no hay categorías en F1/F2; solo seed de las rutas que ya existen.
INSERT INTO "categories" ("id", "slug", "name", "path", "depth", "position", "updated_at")
VALUES
    (gen_random_uuid(), 'piel',    'Piel',    '/piel',    0, 0, now()),
    (gen_random_uuid(), 'cabello', 'Cabello', '/cabello', 0, 1, now())
ON CONFLICT ("slug") WHERE "deleted_at" IS NULL DO NOTHING;

-- Cierre: ninguna.
```

```sql
-- down.sql
DROP INDEX IF EXISTS "product_categories_primary_key";
DROP INDEX IF EXISTS "product_categories_categoryId_position_idx";
DROP TABLE IF EXISTS "product_categories";
DROP INDEX IF EXISTS "categories_path_idx";
DROP INDEX IF EXISTS "categories_parentId_position_idx";
DROP INDEX IF EXISTS "categories_slug_key";
DROP TABLE IF EXISTS "categories";
```

#### M3 — `20261218000002_add_attributes`

```sql
-- Apertura
CREATE TYPE "AttributeType" AS ENUM ('SELECT', 'TEXT', 'BOOLEAN');

CREATE TABLE "attributes" (
    "id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "type" "AttributeType" NOT NULL DEFAULT 'SELECT',
    "is_filterable" BOOLEAN NOT NULL DEFAULT false,
    "is_variant_axis" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "attributes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "attributes_code_key" ON "attributes"("code");

CREATE TABLE "attribute_values" (
    "id" UUID NOT NULL,
    "attributeId" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "hex_color" VARCHAR(7),
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "attribute_values_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "attribute_values_attributeId_fkey"
        FOREIGN KEY ("attributeId") REFERENCES "attributes"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "attribute_values_attributeId_code_key"
    ON "attribute_values"("attributeId", "code");

CREATE TABLE "product_attribute_values" (
    "productId" UUID NOT NULL,
    "attributeId" UUID NOT NULL,
    "attributeValueId" UUID NOT NULL,
    CONSTRAINT "product_attribute_values_pkey"
        PRIMARY KEY ("productId", "attributeId", "attributeValueId"),
    CONSTRAINT "product_attribute_values_productId_fkey"
        FOREIGN KEY ("productId") REFERENCES "products"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "product_attribute_values_attributeId_fkey"
        FOREIGN KEY ("attributeId") REFERENCES "attributes"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "product_attribute_values_attributeValueId_fkey"
        FOREIGN KEY ("attributeValueId") REFERENCES "attribute_values"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "product_attribute_values_attribute_idx"
    ON "product_attribute_values"("attributeId", "attributeValueId");

-- Seed de los dos attributes que ya existen como arrays.
INSERT INTO "attributes" ("id", "code", "name", "type", "is_filterable", "is_variant_axis", "position", "updated_at")
VALUES
    (gen_random_uuid(), 'skin_type',  'Tipo de piel', 'SELECT', true, false, 0, now()),
    (gen_random_uuid(), 'usage_type', 'Uso',         'SELECT', true, false, 1, now())
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "attribute_values" ("id", "attributeId", "code", "label", "position")
SELECT gen_random_uuid(), a."id", v.code, v.label, v.position
  FROM "attributes" a
  JOIN (VALUES
    ('NORMAL','Normal',0), ('DRY','Seca',1), ('OILY','Grasa',2),
    ('MIXED','Mixta',3), ('SENSITIVE','Sensible',4), ('MATURE','Madura',5)
  ) AS v(code, label, position) ON true
 WHERE a."code" = 'skin_type'
ON CONFLICT DO NOTHING;

INSERT INTO "attribute_values" ("id", "attributeId", "code", "label", "position")
SELECT gen_random_uuid(), a."id", v.code, v.label, v.position
  FROM "attributes" a
  JOIN (VALUES
    ('DAILY','Diario',0), ('NIGHTLY','Nocturno',1),
    ('WEEKLY','Semanal',2), ('AS_NEEDED','Cuando sea necesario',3)
  ) AS v(code, label, position) ON true
 WHERE a."code" = 'usage_type'
ON CONFLICT DO NOTHING;

-- Backfill: casts ::text / ::text[] (el enum[] no compara con varchar) y
-- reintento por par (productId, attributeId) gracias a la vista de pares faltantes.
CREATE TEMPORARY VIEW "catalog_m3_missing" AS
SELECT pr."productId", pr."attributeId", pr."attributeValueId"
  FROM (
        SELECT p."id" AS "productId", a."id" AS "attributeId", av."id" AS "attributeValueId"
          FROM "products" p
          JOIN "attributes" a ON a."code" IN ('skin_type', 'usage_type')
          JOIN LATERAL unnest(
                CASE WHEN a."code" = 'skin_type'
                     THEN p."skinTypes"::text[]
                     ELSE p."usageTypes"::text[]
                END) AS v(code) ON true
          JOIN "attribute_values" av
            ON av."attributeId" = a."id" AND av."code" = v.code
         WHERE p."skinTypes" <> '{}'::"SkinType"[]
            OR p."usageTypes" <> '{}'::"UsageType"[]
       ) pr
  LEFT JOIN "product_attribute_values" pav
    ON pav."productId" = pr."productId"
   AND pav."attributeId" = pr."attributeId"
   AND pav."attributeValueId" = pr."attributeValueId"
 WHERE pav."productId" IS NULL;

DO $$
DECLARE
    batch constant integer := 1000;
    max_iter constant integer := 10000;
    i integer := 0;
    affected integer := 0;
    remaining integer := 1;
    stall integer := 0;
BEGIN
    LOOP
        i := i + 1;
        EXIT WHEN i > max_iter;

        WITH picked AS (
            SELECT "productId", "attributeId", "attributeValueId"
              FROM "catalog_m3_missing"
             ORDER BY "productId", "attributeId", "attributeValueId"
             LIMIT batch
        ), inserted AS (
            INSERT INTO "product_attribute_values" ("productId", "attributeId", "attributeValueId")
            SELECT "productId", "attributeId", "attributeValueId" FROM picked
            ON CONFLICT DO NOTHING
            RETURNING 1
        )
        SELECT count(*) INTO affected FROM inserted;

        SELECT count(*) INTO remaining FROM "catalog_m3_missing";
        IF affected = 0 THEN stall := stall + 1; ELSE stall := 0; END IF;
        RAISE NOTICE 'M3 iter %: insertados=% remaining=% stall=%', i, affected, remaining, stall;
        EXIT WHEN remaining = 0;
        IF stall >= 3 THEN
            RAISE EXCEPTION 'M3 estancado: no se insertan filas y quedan % pares', remaining;
        END IF;
        PERFORM pg_sleep(0.05);
    END LOOP;

    IF remaining > 0 THEN
        RAISE EXCEPTION 'M3 backfill incompleto: % pares (producto, atributo, valor) sin copiar', remaining;
    END IF;
END $$;

DROP VIEW "catalog_m3_missing";
```

```sql
-- down.sql
DROP INDEX IF EXISTS "product_attribute_values_attribute_idx";
DROP TABLE IF EXISTS "product_attribute_values";
DROP INDEX IF EXISTS "attribute_values_attributeId_code_key";
DROP TABLE IF EXISTS "attribute_values";
DROP INDEX IF EXISTS "attributes_code_key";
DROP TABLE IF EXISTS "attributes";
DROP TYPE IF EXISTS "AttributeType";
```

#### M4 — `20261218000003_add_product_price_fields`

```sql
-- Apertura
ALTER TABLE "products"
    ADD COLUMN "priceCents" BIGINT,
    ADD COLUMN "currency" CHAR(3) NOT NULL DEFAULT 'COP',
    ADD COLUMN "taxRateBp" INTEGER NOT NULL DEFAULT 1900,
    ADD COLUMN "publishedAt" TIMESTAMP(3);

ALTER TABLE "products" ADD CONSTRAINT "products_priceCents_check"
    CHECK ("priceCents" IS NULL OR "priceCents" >= 0);
ALTER TABLE "products" ADD CONSTRAINT "products_taxRateBp_check"
    CHECK ("taxRateBp" >= 0 AND "taxRateBp" <= 10000);
CREATE INDEX "products_published_publishedAt_idx"
    ON "products"("published", "publishedAt" DESC);

-- Parser total: nunca lanza; devuelve NULL si el formato no es reconocido.
-- Puntos = separador de miles; coma + 2 dígitos al final = parte decimal.
CREATE OR REPLACE FUNCTION "catalog_price_label_to_cents"(label text)
RETURNS BIGINT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $$
DECLARE
    raw text;
BEGIN
    raw := (regexp_match(label, '\$\s*([0-9][0-9.,]*)'))[1];
    IF raw IS NULL OR raw = '' THEN
        RETURN NULL;
    END IF;
    BEGIN
        IF raw ~ ',[0-9]{2}$' THEN
            RETURN (replace(split_part(raw, ',', 1), '.', '')::BIGINT * 100)
                 + (replace(split_part(raw, ',', 2), '.', '')::BIGINT);
        ELSE
            RETURN replace(raw, '.', '')::BIGINT * 100;
        END IF;
    EXCEPTION
        -- 22003: desbordamiento de BIGINT (p. ej. $ 900000000000000000).
        -- 22P02: texto no numérico (p. ej. formatos ambiguos).
        WHEN numeric_value_out_of_range OR invalid_text_representation THEN
            RETURN NULL;
    END;
END;
$$;

-- Backfill con marcador: los precios no parseables se marcan una vez y no se
-- reprocesan; nunca se inventa un importe.
CREATE TEMPORARY TABLE "catalog_m4_done" ("productId" UUID PRIMARY KEY);

DO $$
DECLARE
    batch constant integer := 1000;
    max_iter constant integer := 10000;
    stall_limit constant integer := 3;
    i integer := 0;
    marked integer := 0;
    remaining integer := 1;
    prev_remaining integer := -1;
    stall integer := 0;
BEGIN
    LOOP
        i := i + 1;
        EXIT WHEN i > max_iter;

        WITH picked AS (
            SELECT p."id"
              FROM "products" p
             WHERE p."priceCents" IS NULL
               AND p."priceLabel" IS NOT NULL
               AND p."id" NOT IN (SELECT "productId" FROM "catalog_m4_done")
             ORDER BY p."id"
             LIMIT batch
               FOR UPDATE SKIP LOCKED
        ), updated AS (
            UPDATE "products" p
               SET "priceCents" = "catalog_price_label_to_cents"(p."priceLabel")
              FROM picked pk
             WHERE p."id" = pk."id"
            RETURNING p."id"
        )
        INSERT INTO "catalog_m4_done" ("productId")
        SELECT "id" FROM updated
        ON CONFLICT DO NOTHING;

        GET DIAGNOSTICS marked = ROW_COUNT;

        SELECT count(*) INTO remaining
          FROM "products" p
         WHERE p."priceCents" IS NULL
           AND p."priceLabel" IS NOT NULL
           AND "catalog_price_label_to_cents"(p."priceLabel") IS NOT NULL
           AND p."id" NOT IN (SELECT "productId" FROM "catalog_m4_done");

        IF remaining = prev_remaining THEN
            stall := stall + 1;
        ELSE
            stall := 0;
        END IF;
        prev_remaining := remaining;

        RAISE NOTICE 'M4 iter %: marcados=% remaining=% stall=%', i, marked, remaining, stall;
        EXIT WHEN remaining = 0;
        IF stall >= stall_limit THEN
            RAISE EXCEPTION 'M4 estancado tras % iteraciones sin progreso (remaining=%)', stall_limit, remaining;
        END IF;
        PERFORM pg_sleep(0.05);
    END LOOP;

    IF remaining > 0 THEN
        RAISE EXCEPTION 'M4 backfill incompleto: % precios parseables sin priceCents', remaining;
    END IF;
END $$;

DROP TABLE "catalog_m4_done";

-- Backfill de publishedAt: última actualización como aproximación honesta.
-- Nota: `products` usa `"updatedAt"` (camelCase), no `"updated_at"`.
UPDATE "products" SET "publishedAt" = "updatedAt"
 WHERE "published" = true AND "publishedAt" IS NULL;

-- Cierre: ninguna (priceCents queda nullable; priceLabel se conserva).
```

```sql
-- down.sql
DROP FUNCTION IF EXISTS "catalog_price_label_to_cents"(text);
DROP INDEX IF EXISTS "products_published_publishedAt_idx";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_taxRateBp_check";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_priceCents_check";
ALTER TABLE "products"
    DROP COLUMN IF EXISTS "publishedAt",
    DROP COLUMN IF EXISTS "taxRateBp",
    DROP COLUMN IF EXISTS "currency",
    DROP COLUMN IF EXISTS "priceCents";
```

> **Honestidad:** los `priceLabel` no reconocidos («Precio en tienda», formatos ambiguos) quedan
> `priceCents = NULL` y el PDP usa `priceLabel`. El parser es **total** (nunca lanza) y el bucle
> termina por marcador, no por re-procesar.

#### M5 — `20261218000004_add_product_variants`

```sql
-- Apertura
CREATE TYPE "VariantStatus" AS ENUM ('ACTIVE', 'OUT_OF_STOCK', 'DISCONTINUED');

CREATE TABLE "product_variants" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "sku" VARCHAR(60),
    "barcode" VARCHAR(60),
    "presentation" VARCHAR(60),
    "priceCents" BIGINT,
    "compareAtPriceCents" BIGINT,
    "costCents" BIGINT,
    "status" "VariantStatus" NOT NULL DEFAULT 'ACTIVE',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "product_variants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_variants_productId_fkey"
        FOREIGN KEY ("productId") REFERENCES "products"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "product_variants_price_check"
        CHECK ("priceCents" IS NULL OR "priceCents" >= 0),
    CONSTRAINT "product_variants_compare_at_check"
        CHECK ("compareAtPriceCents" IS NULL OR "compareAtPriceCents" >= 0),
    CONSTRAINT "product_variants_cost_check"
        CHECK ("costCents" IS NULL OR "costCents" >= 0),
    CONSTRAINT "product_variants_offer_check"
        CHECK ("compareAtPriceCents" IS NULL OR "priceCents" IS NULL OR "compareAtPriceCents" > "priceCents")
);
-- Únicos y default excluyen borrados lógicos.
CREATE UNIQUE INDEX "product_variants_sku_key"
    ON "product_variants"("sku") WHERE "sku" IS NOT NULL AND "deleted_at" IS NULL;
CREATE UNIQUE INDEX "product_variants_barcode_key"
    ON "product_variants"("barcode") WHERE "barcode" IS NOT NULL AND "deleted_at" IS NULL;
CREATE INDEX "product_variants_productId_position_idx"
    ON "product_variants"("productId", "position");
CREATE UNIQUE INDEX "product_variants_default_key"
    ON "product_variants"("productId") WHERE "is_default" AND "deleted_at" IS NULL;

CREATE TABLE "variant_attribute_values" (
    "variantId" UUID NOT NULL,
    "attributeId" UUID NOT NULL,
    "attributeValueId" UUID NOT NULL,
    CONSTRAINT "variant_attribute_values_pkey" PRIMARY KEY ("variantId", "attributeId"),
    CONSTRAINT "variant_attribute_values_variantId_fkey"
        FOREIGN KEY ("variantId") REFERENCES "product_variants"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "variant_attribute_values_attributeId_fkey"
        FOREIGN KEY ("attributeId") REFERENCES "attributes"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "variant_attribute_values_attributeValueId_fkey"
        FOREIGN KEY ("attributeValueId") REFERENCES "attribute_values"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Backfill: una variante por defecto por producto; size -> presentation (DD-CAT2-Q7).
-- sku queda NULL a propósito: no se inventan códigos.
INSERT INTO "product_variants"
    ("id", "productId", "sku", "presentation", "priceCents", "status", "is_default", "position", "updated_at")
SELECT gen_random_uuid(), p."id", NULL, p."size", p."priceCents", 'ACTIVE', true, 0, now()
  FROM "products" p
 WHERE p."deletedAt" IS NULL
   AND NOT EXISTS (
       SELECT 1 FROM "product_variants" v
        WHERE v."productId" = p."id" AND v."is_default" AND v."deleted_at" IS NULL
   )
ON CONFLICT DO NOTHING;

-- Cierre: ninguna.
```

```sql
-- down.sql
DROP TABLE IF EXISTS "variant_attribute_values";
DROP INDEX IF EXISTS "product_variants_default_key";
DROP INDEX IF EXISTS "product_variants_productId_position_idx";
DROP INDEX IF EXISTS "product_variants_barcode_key";
DROP INDEX IF EXISTS "product_variants_sku_key";
DROP TABLE IF EXISTS "product_variants";
DROP TYPE IF EXISTS "VariantStatus";
```

#### M6 — `20261218000005_add_media_assignment_product_id`

```sql
-- Apertura
ALTER TABLE "media_assignments" ADD COLUMN "productId" UUID;
CREATE INDEX "media_assignments_productId_idx" ON "media_assignments"("productId");
ALTER TABLE "media_assignments" ADD CONSTRAINT "media_assignments_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "products"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill con marcador: se itera hasta que no quede ningún assignment sin
-- procesar y, al final, se exige 0 huérfanos.
CREATE TEMPORARY TABLE "catalog_m6_done" ("assignmentId" UUID PRIMARY KEY);
CREATE TEMPORARY TABLE "catalog_m6_batch" ("assignmentId" UUID PRIMARY KEY);

DO $$
DECLARE
    batch constant integer := 1000;
    max_iter constant integer := 10000;
    stall_limit constant integer := 3;
    i integer := 0;
    picked integer := 0;
    assigned integer := 0;
    remaining integer := 0;
    stall integer := 0;
BEGIN
    LOOP
        i := i + 1;
        EXIT WHEN i > max_iter;

        DELETE FROM "catalog_m6_batch";
        INSERT INTO "catalog_m6_batch" ("assignmentId")
        SELECT ma."id"
          FROM "media_assignments" ma
         WHERE ma."scope" = 'PRODUCT'
           AND ma."slot" = 'PRODUCT_GALLERY'
           AND ma."productId" IS NULL
           AND ma."id" NOT IN (SELECT "assignmentId" FROM "catalog_m6_done")
         ORDER BY ma."id"
         LIMIT batch;
        GET DIAGNOSTICS picked = ROW_COUNT;
        EXIT WHEN picked = 0;

        -- Solo se marcan las filas realmente asignadas; las huerfanas quedan sin
        -- marcar y el contador de estancamiento dispara el RAISE EXCEPTION.
        WITH updated AS (
            UPDATE "media_assignments" ma
               SET "productId" = p."id"
              FROM "products" p
             WHERE ma."id" IN (SELECT "assignmentId" FROM "catalog_m6_batch")
               AND ma."refKey" = p."slug"
            RETURNING ma."id"
        )
        INSERT INTO "catalog_m6_done" ("assignmentId")
        SELECT "id" FROM updated
        ON CONFLICT DO NOTHING;

        GET DIAGNOSTICS assigned = ROW_COUNT;

        SELECT count(*) INTO remaining
          FROM "media_assignments" ma
         WHERE ma."scope" = 'PRODUCT'
           AND ma."slot" = 'PRODUCT_GALLERY'
           AND ma."productId" IS NULL;

        IF assigned = 0 THEN stall := stall + 1; ELSE stall := 0; END IF;
        RAISE NOTICE 'M6 iter %: lote=% asignados=% remaining=% stall=%', i, picked, assigned, remaining, stall;
        IF stall >= stall_limit THEN
            RAISE EXCEPTION
                'M6: % assignments PRODUCT_GALLERY con productId NULL (huerfanos) tras % iteraciones sin avance. Revisar refKey sin producto y decidir cuarentena o borrado.',
                remaining, stall_limit;
        END IF;
        PERFORM pg_sleep(0.05);
    END LOOP;

    -- Recálculo final fuera del bucle: si la tabla está vacía, `picked = 0`
    -- sale antes de actualizar `remaining` y el mensaje no debe ser falso.
    SELECT count(*) INTO remaining
      FROM "media_assignments" ma
     WHERE ma."scope" = 'PRODUCT'
       AND ma."slot" = 'PRODUCT_GALLERY'
       AND ma."productId" IS NULL;

    IF remaining > 0 THEN
        RAISE EXCEPTION
            'M6 backfill incompleto: % assignments PRODUCT_GALLERY con productId NULL (huerfanos). Revisar refKey sin producto y decidir cuarentena o borrado.',
            remaining;
    END IF;
END $$;

DROP TABLE "catalog_m6_batch";
DROP TABLE "catalog_m6_done";

-- Unicidad por FK para el ámbito PRODUCT; la regla (scope, slot, refKey, position)
-- y el índice parcial HOME se mantienen intactos.
CREATE UNIQUE INDEX "media_assignments_scope_slot_productId_position_key"
    ON "media_assignments"("scope", "slot", "productId", "position")
    WHERE "scope" = 'PRODUCT';

-- Cierre: ninguna (refKey se sigue escribiendo en dual-write hasta M8).
```

```sql
-- down.sql
DROP INDEX IF EXISTS "media_assignments_scope_slot_productId_position_key";
ALTER TABLE "media_assignments" DROP CONSTRAINT IF EXISTS "media_assignments_productId_fkey";
DROP INDEX IF EXISTS "media_assignments_productId_idx";
ALTER TABLE "media_assignments" DROP COLUMN IF EXISTS "productId";
```

> **Invariantes conservados:** `@@unique([mediaId, scope, slot])` (una imagen no se reusa en dos
> productos) y el índice parcial `WHERE scope='HOME'`.

#### M7 — `20261219000000_product_slug_partial_unique`

```sql
-- Apertura: un slug ocupado si la fila está viva o si alguna vez se publicó.
-- Así un borrador nunca publicado libera su slug, pero un producto publicado lo mantiene quemado.
CREATE UNIQUE INDEX "products_slug_live_key"
    ON "products"("slug")
    WHERE "deletedAt" IS NULL OR "publishedAt" IS NOT NULL;

-- Cierre: se retira la unicidad global. El código del release 2 valida SLUG_CONFLICT.
DROP INDEX "products_slug_key";
```

```sql
-- down.sql: deduplica TODOS los slugs duplicados antes de recrear el único global.
DROP INDEX IF EXISTS "products_slug_live_key";

DO $$
DECLARE
    iterations integer := 0;
    renamed integer := 1;
BEGIN
    WHILE renamed > 0 AND iterations < 1000 LOOP
        iterations := iterations + 1;
        WITH ranked AS (
            SELECT d."id",
                   row_number() OVER (
                       PARTITION BY d."slug"
                       ORDER BY CASE WHEN d."deletedAt" IS NULL AND d."publishedAt" IS NOT NULL THEN 0
                                    WHEN d."deletedAt" IS NULL THEN 1
                                    ELSE 2 END,
                              d."id"
                   ) AS rn
              FROM "products" d
             WHERE d."slug" IN (
                       SELECT "slug" FROM "products"
                        WHERE "slug" IS NOT NULL
                        GROUP BY "slug" HAVING count(*) > 1
                   )
        )
        UPDATE "products" p
           SET "slug" = left(p."slug", 140) || '-' || p."id"
          FROM ranked r
         WHERE p."id" = r."id" AND r.rn > 1;
        GET DIAGNOSTICS renamed = ROW_COUNT;
        RAISE NOTICE 'M7 down dedupe iter %: %', iterations, renamed;
    END LOOP;

    IF renamed > 0 THEN
        RAISE EXCEPTION 'M7 down: no se pudieron deduplicar todos los slugs; usar forward fix con snapshot/PITR';
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "products_slug_key" ON "products"("slug");
```

> **Prisma:** se **retira `@unique` de `slug`**. Todas las lecturas de producto por slug usan
> `findFirst`; **ninguna** usa `findUnique`/`update`/`upsert` con `where: { slug }` en producción
> (ver hallazgo 12 en §11 para la enumeración completa).

#### M8 — `20261219000001_contract_catalog_v2`

```sql
-- Apertura: ninguna (solo se retira lo que el código ya no lee).
-- Guardia: M1 debe haber asignado brandId a todos (incluida la marca 'sin-marca').
DO $$
DECLARE null_brands integer;
BEGIN
    SELECT count(*) INTO null_brands FROM "products" WHERE "brandId" IS NULL;
    IF null_brands > 0 THEN
        RAISE EXCEPTION 'M8: % productos sin brandId; completar M1 antes de fijar NOT NULL', null_brands;
    END IF;
END $$;

ALTER TABLE "products" ALTER COLUMN "brandId" SET NOT NULL;

-- Cierre
ALTER TABLE "products" DROP COLUMN "brand";
ALTER TABLE "products" DROP COLUMN "size";
ALTER TABLE "products" DROP COLUMN "skinTypes";
ALTER TABLE "products" DROP COLUMN "usageTypes";
DROP INDEX IF EXISTS "products_skinTypes_gin";
DROP INDEX IF EXISTS "products_usageTypes_gin";
DROP TYPE IF EXISTS "SkinType";
DROP TYPE IF EXISTS "UsageType";
DROP FUNCTION IF EXISTS "catalog_price_label_to_cents"(text);

-- Normaliza el legado: la galería deja de usar refKey (la columna se mantiene
-- para HIGHLIGHT y banners de Home).
UPDATE "media_assignments" SET "refKey" = NULL WHERE "scope" = 'PRODUCT';
```

```sql
-- down.sql: crea los tipos ANTES de usarlos y reconstruye desde las fuentes nuevas.
-- `CREATE TYPE` no admite IF NOT EXISTS; se protege con to_regtype. El esquema es
-- `public`; el `search_path = pg_catalog` de la función de precio no afecta a
-- `to_regtype('public."SkinType"')` porque el nombre va cualificado.
DO $$
BEGIN
    IF to_regtype('public."SkinType"') IS NULL THEN
        CREATE TYPE "SkinType" AS ENUM ('NORMAL','DRY','OILY','MIXED','SENSITIVE','MATURE');
    END IF;
    IF to_regtype('public."UsageType"') IS NULL THEN
        CREATE TYPE "UsageType" AS ENUM ('DAILY','NIGHTLY','WEEKLY','AS_NEEDED');
    END IF;
END $$;

ALTER TABLE "products"
    ADD COLUMN IF NOT EXISTS "brand" VARCHAR(120),
    ADD COLUMN IF NOT EXISTS "size" VARCHAR(40),
    ADD COLUMN IF NOT EXISTS "skinTypes" "SkinType"[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS "usageTypes" "UsageType"[] NOT NULL DEFAULT '{}';

-- skinTypes / usageTypes desde product_attribute_values. Se filtra a los codes
-- válidos del enum y se ordena por position; un valor desconocido queda fuera
-- (se resuelve por forward fix).
UPDATE "products" p
   SET "skinTypes" = COALESCE((
        SELECT array_agg(av."code" ORDER BY av."position")::"SkinType"[]
          FROM "product_attribute_values" pav
          JOIN "attributes" a ON a."id" = pav."attributeId" AND a."code" = 'skin_type'
          JOIN "attribute_values" av ON av."id" = pav."attributeValueId"
         WHERE pav."productId" = p."id"
           AND av."code" = ANY (ARRAY['NORMAL','DRY','OILY','MIXED','SENSITIVE','MATURE'])
       ), '{}'::"SkinType"[]);

UPDATE "products" p
   SET "usageTypes" = COALESCE((
        SELECT array_agg(av."code" ORDER BY av."position")::"UsageType"[]
          FROM "product_attribute_values" pav
          JOIN "attributes" a ON a."id" = pav."attributeId" AND a."code" = 'usage_type'
          JOIN "attribute_values" av ON av."id" = pav."attributeValueId"
         WHERE pav."productId" = p."id"
           AND av."code" = ANY (ARRAY['DAILY','NIGHTLY','WEEKLY','AS_NEEDED'])
       ), '{}'::"UsageType"[]);

-- size desde la presentación de la variante por defecto.
UPDATE "products" p
   SET "size" = (
        SELECT v."presentation"
          FROM "product_variants" v
         WHERE v."productId" = p."id" AND v."is_default" AND v."deleted_at" IS NULL
         ORDER BY v."position"
         LIMIT 1
       );

-- brand con la mejor aproximación posible.
UPDATE "products" p SET "brand" = b."name" FROM "brands" b WHERE b."id" = p."brandId";

CREATE INDEX IF NOT EXISTS "products_skinTypes_gin" ON "products" USING GIN ("skinTypes");
CREATE INDEX IF NOT EXISTS "products_usageTypes_gin" ON "products" USING GIN ("usageTypes");
ALTER TABLE "products" ALTER COLUMN "brandId" DROP NOT NULL;
```

> **Forward fix:** si `brand` tenía mayúsculas/_variantes perdidas o `size` no tenía variante por
> defecto, la reconstrucción es aproximada. En ese caso **no** se ejecuta el `down.sql` de M8; se
> documenta el *forward fix* con snapshot/PITR (§8).

#### M9 — `20261223000000_drop_product_how_to_use` (deuda planificada)

```sql
-- Cierre: la columna vieja ya no la lee nadie (el dominio lee `instructions` desde F2).
ALTER TABLE "products" DROP COLUMN "howToUse";
```

```sql
-- down.sql
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "howToUse" TEXT;
UPDATE "products" SET "howToUse" = "instructions" WHERE "instructions" IS NOT NULL;
```

> **Precondición:** antes de aplicar M9 se actualizan `tests/integration/reviews.integration.test.ts`
> (el test que inserta `howToUse` para probar el backfill de F2) y
> `tests/dynamic-e2e/home-dynamic.spec.ts` (que crea la tabla estática con `howToUse`).

#### Notas de índices y ejecución

- **`CREATE INDEX` vs `CREATE INDEX CONCURRENTLY`:** las migraciones de Prisma se ejecutan dentro
  de una transacción y `CONCURRENTLY` no está permitido dentro de transacción. Se usa
  `CREATE INDEX` (bloquea escritura en la tabla). Las tablas del MVP son pequeñas (≤800 productos,
  decenas de miles de assignments), así que la bloqueo es despreciable. **Umbral:** si una tabla
  supera **50.000 filas** en el momento de la migración, el índice se crea con
  `CREATE INDEX CONCURRENTLY` fuera de transacción como *forward fix* documentado (no dentro de la
  migración de Prisma).
- **`pg_sleep` dentro de una transacción no reduce el tiempo de lock:** solo espacia la carga de
  CPU. El bloqueo DDL/DML se mantiene hasta el `COMMIT`; por eso el backfill es rápido y la
  pausa es una cortesía, no una mitigación de lock.
- **`ON CONFLICT` con índices únicos parciales:** todo `INSERT ... ON CONFLICT` que apunte a un
  índice parcial debe repetir el predicado (`ON CONFLICT ("slug") WHERE "deleted_at" IS NULL`);
  si no, PostgreSQL no infiere el índice y el `DO NOTHING` no aplica. Aplica a `brands` y
  `categories` (M1/M2).

### 4.5 Matriz de compatibilidad (archivos que cambian y por qué)

| Archivo | Cambio | Por qué |
|---|---|---|
| `prisma/schema.prisma` | Modelos `Brand`, `Category`, `ProductCategory`, `Attribute`, `AttributeValue`, `ProductAttributeValue`, `ProductVariant`, `VariantAttributeValue`; `Product.brandId/priceCents/currency/taxRateBp/publishedAt`; `MediaAssignment.productId`; se retira `@unique` de `Product.slug` y **no** se declara `@unique` en `Brand.slug` ni `Category.slug` (sus índices únicos son parciales en SQL, igual que `Product.slug`); en contrato se retiran `brand`, `size`, `skinTypes`, `usageTypes`, `howToUse`. | Fuente de verdad del modelo. |
| `lib/product-catalog.ts` | `ProductRow`/`ProductPayload`/`ProductPageProduct` ganan `brandId`, `brandName`, `priceCents`, `currency`, `taxRateBp`, `publishedAt`, `categoryIds`, `attributeValues: { attributeCode: string; valueCode: string; label: string }[]`, `variants`; el mapper `toProductPageProduct` rellena `attributeValues` desde `product_attribute_values` (join a `attributes`/`attribute_values`) y el PDP lo usa para «Tipo de piel»/«Uso»; `CatalogCard`/`ResolvedSelection` resuelven `brandName`; `loadProductGalleries` filtra por `productId` (fallback a `refKey` en la ventana) y usa **`select` explícito, nunca `include`** (no carga `storageKey`); `loadPublishedProductBySlug` incluye la variante por defecto y las facetas en la **misma query** del producto (≤5 queries); helpers puros `formatPriceCents`, `resolveDisplayPrice`, `parsePriceLabelToCents`. | Es el dominio: un solo mapper evita deriva. |
| `lib/product-form.ts` | Estado del formulario: `brandId` (select) + `brandName` fallback, `priceCents` + `priceLabel`, `categoryIds`, `attributeValueIds`, `presentation`; validación espejo. | El admin edita la nueva realidad. |
| `lib/admin-api.ts` | `ProductDto` gana `brandId`, `brandName`, `priceCents` (`string`), `currency`, `taxRateBp`, `publishedAt`, `categoryIds`, `variants`; `PublicVariantDto`/`AdminVariantDto`; códigos `BRAND_NOT_FOUND`, `CATEGORY_NOT_FOUND`, `ATTRIBUTE_NOT_FOUND`, `VARIANT_NOT_FOUND`, `PRICE_INVALID`, `SLUG_CONFLICT`, `BRAND_IN_USE`, `CATEGORY_IN_USE`. | Contrato de admin. |
| `lib/media-content.ts` | `MediaAssignmentInput` gana `productId`; `parseRefKey` de `PRODUCT_GALLERY` acepta UUID o slug; `validateRefKeyField` valida el UUID; `toAssignmentDto` expone `productId`; `parseUploadAssignment` sigue rechazando `PRODUCT_GALLERY` en Home. | La galería pasa a FK sin romper Home. |
| `lib/media-route-utils.ts` | `uniqueTargetFields` reconoce el nuevo índice `media_assignments_scope_slot_productId_position_key` para mapear `P2002` a `SLOT_CONFLICT`. | El error de unicidad por FK no puede quedar sin traducir. |
| `lib/whatsapp-cta.ts` | `WhatsappCtaInput` gana `priceCents`/`currency`; el mensaje usa `formatPriceCents` cuando existe y si no `priceLabel`. | El precio del CTA deja de depender solo del texto. |
| `lib/product-seo.ts` | `ProductMetadataInput.product.brand` pasa a ser `brandName`. | Marca resuelta desde `Brand`. |
| `lib/product-labels.ts` | **Se reutiliza, no se elimina:** `SKIN_TYPE_LABELS`/`USAGE_TYPE_LABELS` quedan como mapa de etiquetas legibles para el PDP y para el admin de atributos. En el contrato los arrays desaparecen y la etiqueta canónica pasa a `AttributeValue.label`, pero el mapa sigue sirviendo de presentación. | Consistencia del copy y del admin de atributos. |
| `lib/home-content.ts` | Resuelve `brand` desde `CatalogCard.brandName`. | La Home curated sigue funcionando. |
| `lib/analytics-events.ts` | `view_item` gana `item_brand_id`, `price_cents`, `currency`; sin PII. | Instrumentación de CAT-03. |
| `lib/product-pagination.ts` | Opcional: filtros `brandId`, `categoryId`, `priceMinCents`, `priceMaxCents`. | Prepara el listado. |
| `lib/reviews.ts` | Sin cambios (`productId` FK intacta). | Fuera del alcance. |
| `app/api/v1/products/route.ts` | `POST` crea/upsertea `Brand`, escribe `brandId`+`brand` (dual), `priceCents`/`currency`/`taxRateBp`, `publishedAt`; el chequeo de slug filtra **`deletedAt: null`** para permitir el reuso (DD-CAT2-Q3); `GET` filtra por marca/categoría/precio. | Extremo de admin. |
| `app/api/v1/products/[id]/route.ts` | `PATCH` escribe `brandId`, precio, categorías, atributos y variantes; el `PATCH` de `priceCents` escribe `AdminAudit` con `before`/`after` y `entityId` = **UUID**; el cambio de slug mantiene el dual-write de `refKey` en la ventana. | Extremo de admin + auditoría. |
| `app/api/v1/products/[id]/gallery/route.ts` | Escribe `productId`+`refKey`; borra por `productId`; el `productId` se toma de la **ruta**, nunca del body. | La galería queda anclada al producto. |
| `app/api/v1/brands/**`, `categories/**`, `attributes/**` (nuevas) | Reutilizan `authenticateMutation`, `enforceApiRateLimit` y `writeAudit`; borrado lógico por defecto; físico → `409 *_IN_USE` desde `P2003`; borrar categoría desadhiere productos con confirmación y auditoría. | Contrato de administración del catálogo. |
| `app/productos/[slug]/page.tsx` | Lee `brandName`, precio formateado y `presentation` de la variante por defecto; **no cambia la experiencia ni la miga de pan** (la miga de pan por categoría es F3, N-V2-10). `seoInput`, `buildWhatsappCta` y `trackPdpView` pasan los campos nuevos (`brandName`, `priceCents`, `currency`, `item_brand_id`); «Tipo de piel»/«Uso» se resuelven desde `product_attribute_values`. | Consumir los datos nuevos sin romper E2E y sin exceder 5 queries. |
| `components/ProductCard.tsx` | Soporta `brandName` y precio estructurado opcional; sin cambios de maqueta. | El precio/marca resueltos. |
| `app/piel/page.tsx`, `app/cabello/page.tsx` | F3 los conecta; aquí solo se documenta que el árbol ya existe. | No entran en este DD. |
| `app/admin/(dashboard)/products/[id]/ProductForm.tsx` | Select de marca, precio en centavos + `priceLabel`, categorías, atributos, presentación. | Admin usable. |
| `app/admin/(dashboard)/products/ProductsList.tsx` | Columna de marca, precio, filtros. | Admin usable. |
| `tests/integration/helpers/media-admin-harness.ts` | **Parser consciente de dollar-quoting y de literales** (`splitSqlStatements` que respeta `$$`/`$tag$`, `CREATE FUNCTION` y los `;` dentro de `'...;...'` y de strings); **una sola conexión/transacción** (`connection_limit=1` o `$transaction`) porque M1/M3/M4/M6 usan `CREATE TEMPORARY TABLE/VIEW` y el pool de Prisma las rompe; `applyMigrations` incremental que rastrea la última migración aplicada (tabla `_harness_migrations`) y solo aplica las nuevas; `applyDown` (orden inverso); `resetMediaData` que limpia las tablas nuevas en orden de FK (`products` antes que `brands`). | Sin esto, los tests no pueden aplicar M1–M9. |
| `tests/integration/products-admin.integration.test.ts` | Crea `Brand` y usa `brandId`; verifica `priceCents`/`publishedAt`; galería por `productId`; `PATCH` de `priceCents` deja auditoría con anterior/nuevo; slug reutilizable solo si nunca publicado. | Contrato nuevo. |
| `tests/integration/product-page.integration.test.ts` | Crea `Brand`, asignaciones con `productId`, variante por defecto; mismo orden de relacionados. | El loader cambia de clave. |
| `tests/integration/home-content.integration.test.ts` | Sustituye `upsert({ where: { slug } })` por `findFirst`+`create`/`update`; usa `brandId`. | Hallazgo 12. |
| `tests/integration/media-admin.integration.test.ts`, `media-backfill`, `media-list` | Cubren `productId`, índices parciales y unicidad. | El modelo de medios cambia. |
| `tests/integration/reviews.integration.test.ts` | Se elimina/actualiza el test del backfill `howToUse` antes de M9. | M9 borra la columna. |
| `tests/unit/media-route-utils.test.ts` | `uniqueTargetFields` reconoce `media_assignments_scope_slot_productId_position_key`. | Cobertura del mapeo de unicidad. |
| `tests/unit/media-content.test.ts` | `toEqual` del `MediaAssignmentDto`: al añadir `productId`, el test actual rompe y se actualiza. | Cobertura del contrato de medios. |
| `tests/unit/admin-api.test.ts` | Construye `MediaAssignmentDto` y los DTOs de variantes; verifica la allowlist del DTO público. | Cobertura del contrato. |
| `tests/unit/home-content.test.ts` | Resolución de `brandName` y fallback. | Cobertura del loader. |
| `tests/unit/product-catalog.test.ts`, `product-form.test.ts`, `product-page.test.ts` | Nuevos campos, helpers de precio/slug, `PublicVariantDto` sin campos prohibidos, `BigInt` como `string`. | Cobertura. |
| `tests/admin-e2e/products.spec.ts`, `producto-pdp.spec.ts` | Formulario con marca/precio/categorías; galería; PDP. | UI nueva. |
| `tests/dynamic-e2e/home-dynamic.spec.ts` | Sustituye `upsert`/`update` con `where: { slug }`; el `CREATE TABLE products` estático se actualiza en M8 (brandId, priceCents, publishedAt, sin `brand`/`size`/arrays) y en M9 (sin `howToUse`). | Hallazgos 12 y 28. |
| `prototipo/**` | **Fuera de alcance:** no se modifica ni se migra. | N-V2-12. |

**Decisiones de borrado y contratos auxiliares:**

- **`attributes` / `attribute_values`:** borrado **físico** (no llevan `deleted_at`); si un attribute
  o valor está referenciado por `product_attribute_values` o `variant_attribute_values`, el borrado
  responde `409 ATTRIBUTE_IN_USE` (mapeado desde `P2003`). Motivo: son vocabulario controlado, no
  historial.
- **`brands.slug` / `categories.slug`:** únicos **parciales** `WHERE deleted_at IS NULL`, alineados
  con D-V2-07 (M1/M2).
- **Tras M8, `refKey` queda `NULL` para `scope='PRODUCT'`:** M8 ejecuta `UPDATE media_assignments SET "refKey" = NULL WHERE "scope" = 'PRODUCT'`; la galería usa `productId`. El índice
  antiguo `(scope, slot, refKey, position)` se **mantiene** para `HIGHLIGHT`/banners (en PRODUCT, al
  quedar `refKey` en `NULL`, no añade unicidad); el índice parcial de PRODUCT usa `productId`.
- **`PublicVariantDto.status`:** se mantiene como **informativo** (no gobierna disponibilidad,
  DD-CAT2-Q8); el array del DTO de producto se tipa `PublicVariantDto[]` y el de admin
  `AdminVariantDto[]` (nunca se mezclan).
- **`CATALOG_V2_DUAL_WRITE`:** flag de **build/redeploy** (no se lee por request), con default
  seguro `true`; el release 2 lo elimina.

**Fixtures deterministas (RF-V2-15):** dataset de catálogo que incluye marcas duplicadas que
normalizan igual (`L'Oréal` / `L'Or Al`), una marca vacía (`brand = ''`), `priceLabel` en varios
formatos (`$ 45.000`, `$ 1.234.567`, `$ 45.000,50`) y no parseables («Precio en tienda»), productos
con `size` y con `skinTypes`/`usageTypes` no vacíos (para M3), productos borrados (publicados y nunca
publicados) y **dos borrados con el mismo slug y ningún vivo** (para el `down` de M7). Se aloja en
`tests/fixtures/catalog-v2/`. **Dos escenarios separados para M6:** (a) solo `refKey` válidos → M6
migra y `remaining = 0`; (b) con un `refKey` huérfano → M6 lanza `RAISE EXCEPTION` y el test verifica
el mensaje. No se mezclan en un solo dataset.

### 4.6 Presupuesto de esfuerzo (Fibonacci estricto: 1, 2, 3, 5, 8, 13)

| # | Tarea | Puntos |
|---|---|---|
| T1 | M1 marcas: migración + backfill + down + revisión de marcas | 5 |
| T2 | M2 categorías: migración + seed + down | 5 |
| T3 | M3 atributos: migración + seed + backfill + down | 5 |
| T4 | M4 precio/publicación: migración + parser + backfill + down | 8 |
| T5 | M5 variantes: migración + backfill + down | 8 |
| T6 | M6 galería `productId`: migración + dual-write + down | 5 |
| T7 | M7 slug parcial + M8 contrato + M9 `howToUse` (con dedupe y reconstrucción) | 8 |
| T8 | Schema Prisma v2 + `prisma generate` + alineación con M7 + gate `migrate diff` | 3 |
| T9 | Dominio `lib/` (catalog, form, admin-api, media-content, media-route-utils, whatsapp-cta, seo, home-content, pagination, labels) | 13 |
| T10 | Route handlers de admin (products, `[id]`, gallery) + rutas de marca/categoría/atributo | 8 |
| T11 | UI admin (ProductForm, ProductsList, pantallas de marca/categoría/atributo) | 13 |
| T12 | Storefront: PDP lee marca/precio/variante/categoría sin exceder 5 queries; `/piel` y `/cabello` listos para F3 | 5 |
| T13 | Tests (harness con dollar-quoting y `applyDown`, integración, unitarios, e2e, a11y) | 13 |
| T14 | Revisión (`forge-reviewer`), seguridad (`forge-sentinel`), QA/rollout y documentación | 5 |
| T15 | Fixtures deterministas de catálogo | 3 |
| T16 | Smoke post-migración (conteos, reconciles, PDP/admin) | 2 |
| T17 | Runbook de reversión ordenado (M9→M1) | 2 |
| T18 | Revisión de la lista de marcas con el cliente | 2 |
| T19 | Contador de queries (2) + Lighthouse CI (1) | 3 |
| | **Total** | **116** |

> **Reparto al backlog (hallazgo 14):** las historias se amplían y se crean dos nuevas; Planning
> re-estimará cada una a Fibonacci (C-11). Suma resultante: **116**.
>
> | Historia | Antes | Ahora | Tareas que absorbe |
> |---|---|---|---|
> | `CAT-01` — Catálogo, admin CRUD, carga CSV y pipeline de imágenes | 13 | 30 | T1, T2, T3, T11, T18 |
> | `CAT-02` — PLP con facetas, URLs limpias y SEO técnico | 13 | 21 | T12, T19, T16, T15, T9 (parte, 8) |
> | `CAT-04` — PDP con variantes, galería, stock, ETA y disponibilidad | 13 | 13 | T5, T9 (parte, 5) |
> | `CAT-07` (nueva) — Precio, variantes y galería (datos) | — | 34 | T4, T6, T7, T10, T17, T8 |
> | `CAT-08` (nueva) — Calidad y migraciones de catálogo v2 | — | 18 | T13, T14 |
> | **Total** | | **116** | |
>
> **No** es un sprint (C-11). T4/T5/T9/T11/T13 son los bloques de 13/8 que más riesgo concentran.

---

## 5. Alternativas evaluadas

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. Expand/contract aditivo + dual-write + FK en `MediaAssignment` (elegida)** | El código actual nunca se rompe; cada release es reversible; la galería gana integridad real. | 9 migraciones y una ventana con dos fuentes de verdad. | **Gana** por corrección y reversibilidad. |
| **B. Tabla nueva `product_media` (como el ERD)** | Separación limpia; permite `role`/`variant_id`. | Duplica la galería y rompe el admin/E2E actuales. | **Rechazada** por DD-CAT2-Q10. |
| **C. `priceCents NOT NULL` con `0` o precio inventado** | Cumple el ERD. | Inventa precios; viola «no inventes». | **Rechazada** por correctitud. |
| **D. `ProductStatus` en vez de `published`/`available`** | Alineado con el ERD. | Duplica el estado y rompe F1/F2. | **Rechazada** (scope creep). |
| **E. Slug global único no reutilizable** | Evita colisiones de URL. | Quema slugs, complica la restauración. | **Rechazada**: se adopta el parcial con condición (DD-CAT2-Q3). |
| **F. Sustituir `skinTypes`/`usageTypes` por facetas desde ya** | Una sola fuente. | Rompe F2 y los filtros de contención. | **Rechazada**: conviven y se eliminan en M8. |
| **G. `presentations` como tabla** | Normaliza cantidad/unidad. | No la exige el alcance. | **Rechazada** (diferida). |
| **H. Backfill de `priceCents` con parser no total que lanza** | Más simple. | Abortaría la migración con `$ 1,234` o formatos raros. | **Rechazada**: parser plpgsql total con `EXCEPTION`. |

---

## 6. Riesgos y mitigaciones

| # | Riesgo | Prob. | Impacto | Mitigación | Dueño |
|---|---|---|---|---|---|
| R1 | **Deriva entre fuentes** durante la ventana dual-write. | Alta | Alto | Un único mapper en `lib/product-catalog.ts`; tests que comparan ambas fuentes; ventana corta. | Architect + Backend |
| R2 | **Backfill de marcas ambiguo** (colisión de slug normalizado). | Media | Medio | `DISTINCT ON` por slug, asignación por slug, aserción final y revisión con el cliente (T18). | Backend + Cliente |
| R3 | **Precios no parseables.** | Media | Medio | `priceCents = NULL` + fallback; parser total; aserción; nunca se inventa. | Backend |
| R4 | **Variante por defecto inventa presentación/SKU.** | Media | Medio | `presentation = size` (dato real), `sku = NULL`; el admin lo revisa. | Backend + Operación |
| R5 | **Galería huérfana** al migrar a `productId`. | Baja | Alto | FK cascada, único parcial, dual-write y `RAISE EXCEPTION` si quedan huérfanos. | Backend |
| R6 | **Reutilización de slug** crea colisión al restaurar. | Media | Medio | Condición `deletedAt IS NULL OR publishedAt IS NOT NULL`; el restore valida `SLUG_CONFLICT`; el sitio sigue `noindex`. | Backend + Comandante |
| R7 | **Harness de integración** que no puede aplicar `DO $$`/`CREATE FUNCTION`. | Alta | Medio | Parser con dollar-quoting, `applyDown`, aplicación incremental (T13). | Quien construye + Qualis |
| R8 | **`down.sql` de M8 no ejecutable** (tipos antes de columnas). | Media | Alto | Crear tipos primero, reconstruir desde facetas/variantes; *forward fix* si no es fiel. | Architect + Reviewer |
| R9 | **Migración destructiva en caliente** (M8/M9). | Baja | Alto | Orden código→contracción; snapshot; `down.sql`; PITR 7 días. | Infra + Architect |
| R10 | **DTO público filtra `costCents`/`sku`.** | Baja | Alto | `PublicVariantDto` con allowlist + test de contrato. | Sentinel + Backend |
| R11 | **Auditoría incompleta** de cambios de marca/precio. | Media | Alto | `AuditProduct` con los campos nuevos, `entityId` UUID, test del `PATCH` de precio. | Sentinel + Backend |
| R12 | **Filtros de F3 mienten** si el backfill de facetas está incompleto. | Media | Medio | No publicar filtros hasta validar; aserción de M3. | ATLAS + Qualis |
| R13 | **`available` vs `status` de variante** generan doble verdad. | Media | Bajo | Documentado: `available` manda hoy; `status` es dato futuro. | Architect |
| R14 | **Esfuerzo (116 pts) comprime el sprint**. | Media | Medio | Se reparte en CAT-01/CAT-02/CAT-04; releases separados. | Comandante + Qualis |
| R15 | **Prisma y SQL divergen** en el índice parcial de `slug`. | Baja | Medio | Se retira `@unique`; gate `prisma migrate diff`. | Architect |
| R16 | **Fechas mezcladas** (`TIMESTAMP(3)` vs `TIMESTAMPTZ`). | Baja | Medio | Unificado `TIMESTAMP(3)`; gate `migrate diff`. | Architect + Infra |
| R17 | **DDL no idempotente** reejecutado tras un fallo.** | Media | Alto | Semántica de reintento: `migrate deploy` una sola vez; *forward fix* o restauración. | Infra |

---

## 7. Estrategia de testing

| Nivel | Herramienta | Cobertura exigida | Validado por |
|---|---|---|---|
| Unitaria | Vitest | Mappers de `brand`/`price`/slug; `formatPriceCents` (119000 → `base 100000 + iva 19000`), `parsePriceLabelToCents` (`$ 45.000`, `$ 1.234.567`, `$ 45.000,50`, `$ 1,234`, `$ 99999999999999999999`, `$ 900000000000000000`, textos no parseables) → `NULL` en los dos desbordes **tanto en el parser SQL como en el equivalente TS**, `resolveDisplayPrice`, `proposeSlug`, validadores de atributos. | Quien construye + `forge-qualis` |
| Integración | Vitest + Postgres efímero (harness) | Aplicar **M1–M9 up y down** con el parser de dollar-quoting; backfills con los fixtures deterministas; 0 huérfanos en `media_assignments`; unicidad `(scope, slot, productId, position)`; unicidad de `slug` con la condición de DD-CAT2-Q3 y dedupe del down; `ON DELETE CASCADE`; PDP ≤5 queries; `PATCH` de `priceCents` deja auditoría con anterior/nuevo. | Backend + `forge-qualis` |
| Contrato | Tipos + assertions | El DTO público **no** expone `storageKey`, `costCents`, `barcode`, `sku`, `deletedAt`, `createdAt`; `priceCents` es `string`; `currency='COP'`; `taxRateBp=1900`. | Backend + Sentinel |
| E2E | Playwright | Admin: crear producto con marca/precio/categorías, galería por `productId`, cambio de slug en borrador sin perder fotos; PDP: marca, precio, presentación, CTA. | `forge-qualis` |
| Accesibilidad | axe-core + manual | Nuevos selects/inputs con `<label>`, foco visible, `aria-live`; 0 violaciones críticas. | Frontend + `forge-qualis` |
| Rendimiento | Contador de queries + Lighthouse CI + `EXPLAIN` | PDP ≤5 queries (la variante por defecto viaja en la query del producto); listado con cursor; sin N+1. | Backend + `forge-infra` |
| Migración | Script de pre-deploy + `prisma migrate diff` | Aplicar sobre copia con datos anonimizados; `EXPLAIN`; medir el backfill; gate de CI que afirma que el schema Prisma y el SQL manual no divergen. | `forge-infra` + Reviewer |
| Seguridad | `forge-sentinel` | Sin PII nueva; sin secretos; allowlist del DTO; `entityId` UUID; rutas de marca/categoría/atributo con auth/rate-limit/auditoría. | `forge-sentinel` |

**Bloqueantes de release:** harness de integración en verde, E2E de admin de productos en verde y
E2E de PDP en verde, con `retries: 0`.

### 7.1 Matriz de pruebas por migración

| # | Aserción del backfill (up) | Aserción del `down.sql` |
|---|---|---|
| M1 | Sobre los fixtures: 0 productos con `brandId IS NULL` (incluida `sin-marca` para `brand = ''` y para `norm_slug = ''`); las marcas colisionadas por slug normalizado quedan deduplicadas; el bucle termina con `remaining = 0`; el seed y el backfill usan `ON CONFLICT ("slug") WHERE "deleted_at" IS NULL`. | `brands` y `products.brandId` desaparecen; `products` conserva `brand`. |
| M2 | Sobre los fixtures: existen las raíces `piel` y `cabello` con `path`/`depth`; `product_categories` con un único `is_primary` por producto; el seed usa `ON CONFLICT ("slug") WHERE "deleted_at" IS NULL`. | `product_categories` y `categories` desaparecen; no quedan tablas huérfanas. |
| M3 | Por cada valor de `skinTypes`/`usageTypes` existe su fila en `product_attribute_values`; 0 pares faltantes; los casts `::text` no abortan. | `product_attribute_values`, `attribute_values`, `attributes` y `AttributeType` desaparecen. |
| M4 | 0 precios **reconocibles** con `priceCents IS NULL`; los no reconocidos quedan `NULL` y el fixture de desbordamiento (`$ 900000000000000000`) no aborta; `publishedAt` rellenado en publicados. | Las cuatro columnas y la función `catalog_price_label_to_cents` desaparecen. |
| M5 | Exactamente una variante `is_default` por producto vivo; `presentation = size` y `priceCents = products.priceCents`; `sku IS NULL`. | `product_variants`, `variant_attribute_values` y `VariantStatus` desaparecen. |
| M6 | Escenario (a): `remaining = 0`. Escenario (b): un `refKey` huérfano dispara `RAISE EXCEPTION` con el mensaje de huérfanos. Escenario (c): tabla sin filas `PRODUCT_GALLERY` → **no** se dispara el `RAISE EXCEPTION` (el recálculo final queda en 0). | `media_assignments.productId` y su índice/FK desaparecen; `refKey` se mantiene para Home. |
| M7 | El índice parcial tiene la condición exacta; un slug de borrador nunca publicado se puede reutilizar; un slug de un publicado no. | El dedupe cubre **todos** los duplicados (incluido **dos borrados con el mismo slug y ningún vivo**) y recrea el único global con `IF NOT EXISTS`. |
| M8 | La guardia aborta si queda algún `brandId IS NULL`; `brand`, `size`, `skinTypes`, `usageTypes` desaparecen; `brandId` queda `NOT NULL`. | Los tipos se crean antes; `skinTypes`/`usageTypes` se reconstruyen filtrando a los codes válidos del enum y ordenados por `position`; lo no reconstruible es *forward fix*. |
| M9 | `howToUse` desaparece. | `howToUse` se re-añade y se copia desde `instructions`. |

**Inmutabilidad de `publishedAt` (hallazgo 15):** `publishedAt` **nunca** se limpia al despublicar;
solo lo fija la transición `published=true` (gestionada en servidor, **no** aceptada del body). Test:
publicar → despublicar → borrar mantiene el slug quemado (`publishedAt IS NOT NULL`).

---

## 8. Rollout y rollback

### 8.1 Liberación gradual, flag y orden

| Momento | Acción |
|---|---|
| T-3 días | Aprobación de este DD; congelar alcance; snapshot de BD (C-09); revisión del SQL. |
| T-2 días | Aplicar **M1–M6** en staging; ejecutar backfills; verificar conteos; desplegar `catalogo-v2-expand` con `CATALOG_V2_DUAL_WRITE=true`. |
| T-1 día | Verificar admin, PDP, Home, reseñas y E2E en staging; revisar la lista de marcas; medir queries. |
| Día D (release 1) | Producción: M1–M6 (DDL una sola vez) → `catalogo-v2-expand` → **smoke post-migración** → monitoreo 24 h. |
| Día D+2 (release 2) | **Orden separado:** desplegar `catalogo-v2-contract` → verificar → **M7** → verificar → **M8** → verificar. |
| Día D+3 (release 3) | Actualizar los tests que referencian `howToUse`; aplicar **M9**; monitoreo. |
| Día D+7 | Revisión de métricas; cierre de la ventana dual-write. |

**Smoke post-migración (definición, hallazgo 19):** contra la BD migrada se verifican, con el
dataset de fixtures:
1. `products` con `brandId IS NULL` = 0 (incluida `sin-marca` para `brand = ''`).
2. `media_assignments` con `scope='PRODUCT'` y `productId IS NULL` = 0.
3. `products` con `published=true` y `publishedAt IS NULL` = 0.
4. `products` con `priceLabel` reconocible y `priceCents IS NULL` = 0; los `brand=''` tienen `brandId` de `sin-marca`.
5. `product_variants` con exactamente un `is_default` por producto vivo.
6. **Reconcile M3:** por cada valor de `skinTypes`/`usageTypes` existe su fila en `product_attribute_values` (0 pares faltantes).
7. **Reconcile M5:** `product_variants.presentation = products.size` y `product_variants.priceCents = products.priceCents` para la variante por defecto.
8. **Reconciles de FK:** `products.brandId` ↔ `brands.id` y `product_categories` ↔ `categories` sin huérfanos.
9. **Humo funcional:** el PDP de un producto migrado muestra `brandName`, el precio (`priceCents` formateado o `priceLabel`) y la `presentation`; el admin lo lista y edita; ambos responden 200 y el E2E de PDP sigue en verde.

**Monitoreo:** conteos de `brandId IS NULL`, huérfanos de `media_assignments`, `publishedAt` nulo,
`priceCents` nulo con `priceLabel`, queries del PDP, 5xx del admin, axe en el admin.

**SLO / error budget (heredado de `estrategia-pruebas.md`):** disponibilidad mensual 99,9 %
(error budget 0,1 % ≈ 43 min/mes); API p95 < 400 ms; CTA/WhatsApp p95 < 60 s; 5xx < 0,1 %; el
backfill completo < 5 min. Si el error budget se consume en el mes del release, se congela el
siguiente hasta recuperarlo. Un rollback por defecto propio no cuenta contra el budget.

### 8.2 Runbook de reversión (orden, hallazgo 20)

| Paso | Acción | Criterio de decisión |
|---|---|---|
| 0 | **Restaurar `CATALOG_V2_DUAL_WRITE=true`** (redeploy del build del release 1) **antes** de revertir el alias de código; si no, el release 1 no escribe `brand`/`refKey`. | El código del release 1 depende del flag; sin él la escritura dual queda a medias. |
| 0b | Revertir **código** en Vercel al deployment anterior (< 2 min). | Siempre; no toca la BD. |
| 1 | Si el código revertido no lee las columnas nuevas y el release 2 ya aplicó M8: aplicar **`down.sql` de M9** (solo si M9 se aplicó). | M9 aplicado y el código anterior no referencia `howToUse`. |
| 2 | Aplicar **`down.sql` de M8** (crea tipos primero, reconstruye `brand`/`size`/arrays). | El código anterior lee `brand`/`size`/arrays. Si la reconstrucción no es fiel → **forward fix** con snapshot/PITR. |
| 3 | Aplicar **`down.sql` de M7** (dedupe de slugs y recrea el único global). | El código anterior asume unicidad global. |
| 4 | Aplicar **`down.sql` de M6 → M5 → M4 → M3 → M2 → M1** en ese orden. | Cada `down.sql` es aditivo inverso; no requiere datos. |
| 5 | Si un `down.sql` no es seguro con datos reales, **no** se ejecuta: se documenta *forward fix* y se restaura con **PITR de 7 días + dump frío**. | Ventana PITR de 7 días (C-09); el dump frío diario tiene 30 días. |
| 6 | Verificar conteos y humo tras cada paso. | No avanzar al siguiente paso con humo roto. |

> **Regla:** el orden es **M9 → M8 → M7 → M6 → M5 → M4 → M3 → M2 → M1**; nunca al revés, porque
> cada migración depende de la anterior. El DDL **no** es idempotente: no se reejecuta una carpeta
> ya aplicada; se usa *forward fix* o restauración.

---

## 9. Métricas de éxito

| Categoría | Métrica | Meta | Fuente |
|---|---|---|---|
| Datos | Productos con `brandId` not null | 100 % tras M8 | `products` |
| Datos | `media_assignments` con `scope='PRODUCT'` y `productId IS NULL` | 0 | `media_assignments` |
| Datos | Productos publicados con `publishedAt` | 100 % | `products` |
| Datos | `priceLabel` reconocibles parseados a `priceCents` | **100 % de los reconocibles**; el `%` global se mide y se reporta, pero **no** se fija un 95 % (depende de Q2) | `products` + log M4 |
| Datos | Variantes por defecto por producto | 100 % de productos vivos con 1 variante `is_default` | `product_variants` |
| Datos | Productos con al menos 1 categoría asignada | ≥ 80 % al cierre (**dueño:** Cliente + ATLAS; **fecha:** cierre de `CAT-02` / Sprint 2) | `product_categories` |
| Calidad | Tests de integración + admin-e2e + PDP e2e | 100 % en verde, `retries: 0` | CI |
| Rendimiento | Queries del PDP | **≤ 5** (la variante por defecto se incluye en la query del producto) | Test de conteo |
| Rendimiento | LCP/CLS del PDP | < 2,5 s / < 0,1 | Lighthouse CI (instrumentación nueva, T19) |
| Accesibilidad | Violaciones críticas/serias en admin y PDP | 0 | axe |
| Operación | Tiempo total de backfill en producción | < 5 min para 800 productos | Log de migración |
| Negocio | Precio mostrado en PDP = `priceCents` formateado cuando existe | 100 % de productos con `priceCents` | Revisión + E2E |

> **Decisión:** sin métrica y fuente de datos, una acción no existe. Los conteos de datos se
> publican en el acta de release. La meta de "≥95 % de parseo" queda **condicionada a DD-CAT2-Q2**;
> hasta que el cliente confirme los formatos, se mide y se reporta, no se exige.

---

## 10. Preguntas abiertas

| ID | Pregunta | Estado | Dueño | Fecha objetivo | Resolución / impacto |
|---|---|---|---|---|---|
| `DD-CAT2-Q1` | ¿El negocio tiene **SKUs reales** o se generan placeholder? | **Abierta** | Cliente + Operación | 2026-12-19 | El diseño es tolerante: `sku` es nullable y el backfill lo deja `NULL`. Si hay SKUs reales, el admin los carga y M5 los respeta. |
| `DD-CAT2-Q2` | ¿Hay precios con centavos o formatos distintos de `$ 45.000`? ¿Qué etiquetas no parseables son legítimas? | **Abierta** | Cliente | 2026-12-19 | El parser es total (nunca lanza) y el fallback es `priceLabel`. La meta de parseo se mide, no se exige. |
| `DD-CAT2-Q3` | ¿Slug reutilizable tras borrado? | **CERRADA — APROBADA con condición** | Comandante | 2026-12-17 | Índice parcial `WHERE deletedAt IS NULL OR publishedAt IS NOT NULL`. M7 y su `down.sql` dedupe. |
| `DD-CAT2-Q4` | ¿Lista de marcas reales para el seed/revisión? | **Abierta** | Cliente | 2026-12-20 | El backfill deduplica por slug normalizado y el admin revisa la lista (T18). No bloquea el release 1. |
| `DD-CAT2-Q5` | ¿Árbol de categorías definitivo? | **Abierta** | Cliente + ATLAS | 2026-12-20 | El seed incluye solo `piel` y `cabello` (las rutas que ya existen); el árbol es data-driven. No bloquea el release 1. |
| `DD-CAT2-Q6` | ¿Facetas prioritarias para F3? | **Abierta** | Cliente + ATLAS | 2027-01-08 | El seed incluye `skin_type`/`usage_type` (las que ya existen como arrays). No bloquea. |
| `DD-CAT2-Q7` | ¿`size` desaparece y la presentación vive en `ProductVariant.presentation`? | **CERRADA — APROBADA** | Comandante | 2026-12-17 | M5 copia `size`→`presentation`; M8 drops `size`. |
| `DD-CAT2-Q8` | ¿`available` como interruptor manual? | **CERRADA — APROBADA** | Comandante | 2026-12-17 | `available` manda; `ProductVariant.status` es dato futuro y no gobierna disponibilidad. |
| `DD-CAT2-Q9` | ¿`priceCents` con IVA incluido? | **CERRADA — CONFIRMADA** | Comandante + Contabilidad | 2026-12-17 | Precio con IVA; se deriva con la fórmula de C-02. Nota: C-09 (sin IVA) aplica a **costes y comisiones de pasarela**, no al precio de catálogo. |
| `DD-CAT2-Q10` | ¿Galería por `MediaAssignment.productId` o por `product_media`? | **CERRADA — APROBADA** | Comandante | 2026-12-17 | `MediaAssignment.productId`. M6 y la matriz de compatibilidad. |

---

## 11. Revisiones y resolución

**Rondas:** `forge-reviewer` (B1–B9, M10–M20, m21–m30), `forge-qualis` (pruebas/rollout) y
`forge-sentinel` (B-1 DTO, M-1 auditoría, M-4 secuestro de URL, M-6 huérfanos). Las tres emitieron
**REQUEST CHANGES**. Estado del documento: **In Review**.

| # | Hallazgo | Resolución |
|---|---|---|
| 1 | **M1 backfill roto:** la CTE `INSERT ... RETURNING` no es visible para el `UPDATE` y el loop sale con `affected=0`. | INSERT y UPDATE en **sentencias separadas**; dedupe `DISTINCT ON` por slug normalizado; asignación **por slug**; bucle hasta `remaining = 0` con `max_iter` y aserción final (`RAISE EXCEPTION`). |
| 2 | **M3 backfill roto:** `av.code = ANY(enum[])` compara `varchar` con `enum[]`. | Casts explícitos `::text` / `::text[]`; vista de pares faltantes que reintenta por `(productId, attributeId)`; guardián y aserción. |
| 3 | **M4 bucle infinito y parser no total.** | Parser `plpgsql` con `EXCEPTION WHEN invalid_text_representation THEN RETURN NULL`; tabla temporal `catalog_m4_done` como marcador; bucle con guardián; aserción de "0 precios reconocibles sin `priceCents`". Nunca se inventa un precio. |
| 4 | **M6 huérfanos.** | Bucle hasta `remaining = 0` con lote/marcador; al final `RAISE EXCEPTION` si queda algún `scope='PRODUCT' AND productId IS NULL`. |
| 5 | **Harness no puede aplicar M1/M3/M4/M6** (parte el SQL por `;`). | `splitSqlStatements` consciente de dollar-quoting (`$$`, `$tag$`, `CREATE FUNCTION`); `applyMigrations` incremental sobre datos legacy; `applyDown`; añadido a §4.5 y §7. |
| 6 | **`down.sql` de M8 no ejecutable** (`"SkinType"[]` antes de `CREATE TYPE`). | Crea los tipos **primero**; reconstruye `skinTypes`/`usageTypes` desde `product_attribute_values` y `size` desde la variante por defecto; lo no reconstruible se declara *forward fix*. |
| 7 | **`down.sql` de M7 no reversible** (duplicados entre borrados). | Deduplica con sufijo `-<id>` en borrados antes de recrear el único global; si no se puede, *forward fix* con snapshot/PITR. |
| 8 | **DTO público de variantes sin allowlist (B-1).** | `PublicVariantDto` (`presentation`, `priceCents`, `compareAtPriceCents`, `isDefault`, `status`) y `AdminVariantDto` aparte; se **prohíbe** `costCents`, `barcode`, `sku`, `deletedAt`, `createdAt` en el DTO público; test de contrato. |
| 9 | **Auditoría (M-1).** | `AuditProduct` incluye `brandId`, `priceCents`, `currency`, `taxRateBp`; toda mutación de marca/categoría/atributo/variante escribe `AdminAudit` con `before`/`after`; `entityId` = **UUID**; test del `PATCH` de precio. |
| 10 | **`TIMESTAMPTZ` vs `TIMESTAMP(3)`.** | Unificado `TIMESTAMP(3)` en SQL y `DateTime` en Prisma para todos los campos nuevos; gate de CI con `prisma migrate diff`. |
| 11 | **§4.5 incompleta.** | Añadidos `home-content.integration`, `unit/media-content`, `unit/home-content`, `lib/product-labels.ts`, `lib/media-route-utils.ts` (`uniqueTargetFields`), `components/ProductCard.tsx`, `lib/analytics-events.ts`; `prototipo/` marcado fuera de alcance. |
| 12 | **Premisa de M7 falsa:** `upsert`/`update` con `where: { slug }` dejan de compilar. | Enumeradas **todas** las ocurrencias: `tests/integration/home-content.integration.test.ts:99,185,217` y `tests/dynamic-e2e/home-dynamic.spec.ts:183,558,579`. Reemplazo por `findFirst` + `create`/`update`. Producción ya usaba `findFirst`. |
| 13 | **Semántica de borrado de marca/categoría.** | Borrado lógico por defecto; físico → `409 BRAND_IN_USE`/`CATEGORY_IN_USE` desde `P2003`; borrar categoría desadhiere productos con confirmación y auditoría. Contrato en §4.5. |
| 14 | **Métricas §9.** | Se elimina el "≥95 % de parseo" como meta fija (se mide y se reporta, condicionado a Q2); el PDP se mantiene en ≤5 queries incluyendo la variante por defecto en la query del producto; se declara la instrumentación nueva (Lighthouse CI, contador de queries). |
| 15 | **Esfuerzo §4.6.** | T7 5→8, T13 8→13, T14 3→5; añadidas T15 fixtures (3), T16 smoke (2), T17 runbook (2), T18 revisión de marcas (2), T19 contador/Lighthouse (3). Total **116**. |
| 16 | **Fixtures.** | Dataset determinista definido (marcas duplicadas normalizadas, varios formatos de precio y no parseables, `size`, `refKey` huérfano, borrados) en `tests/fixtures/catalog-v2/`; referenciado en §4.5/§7. |
| 17 | **Canary/flag y orden código↔BD.** | Flag `CATALOG_V2_DUAL_WRITE`; D+2 separado en "desplegar → verificar → M7 → verificar → M8 → verificar". |
| 18 | **"M1–M6 idempotentes" es falso.** | Corregido: el DDL **no** es idempotente; `migrate deploy` aplica cada carpeta una sola vez; el reintento es *forward fix* o restauración. Las secciones de backfill sí son idempotentes. |
| 19 | **Smoke post-migración.** | Definido con 7 verificaciones de conteo/concile/humo sobre la BD migrada (§8.1). |
| 20 | **Runbook de reversión.** | Orden **M9→M8→M7→M6→M5→M4→M3→M2→M1**, con criterios de decisión, ventana PITR de 7 días y regla de no reejecutar DDL (§8.2). |
| 21 | **M5: únicos y CHECK.** | Los únicos de `sku`/`barcode`/`is_default` incluyen `deleted_at IS NULL`; añadidos `CHECK >= 0` a `costCents` y `compareAtPriceCents`. |
| 22 | **`BigInt` no se serializa a JSON.** | Tipo de wire `string` para `priceCents`/`compareAtPriceCents`/`costCents` en los DTO; test de contrato. |
| 23 | **`loadProductGalleries` con `include`.** | Cambiado a `select` explícito; nunca carga `storageKey`. |
| 24 | **`productId` de galería desde el body.** | Se toma de la **ruta**; el body solo trae `mediaId`/`alt`. |
| 25 | **Rutas nuevas de marca/categoría/atributo.** | Reutilizan `authenticateMutation`, `enforceApiRateLimit` y `writeAudit`. |
| 26 | **`CREATE INDEX` vs `CONCURRENTLY`; `pg_sleep`.** | Justificado: `CONCURRENTLY` no es posible dentro de transacción; tablas pequeñas. Documentado que `pg_sleep` **no** reduce el tiempo de lock. |
| 27 | **Mermaid desalineado.** | Alineado con las columnas exactas que crea el SQL (incluye `created_at`/`updated_at`/`deleted_at` y los tipos). |
| 28 | **`resetMediaData`.** | Limpia las tablas nuevas y respeta el orden de FK (`products` antes que `brands`). |
| 29 | **"el PR generado por `prisma migrate dev` manda".** | Corregido: cada carpeta = diff del schema Prisma **+** SQL manual adjunto; **§4.4 manda en la parte manual**. |
| 30 | **`product_variants_default_key` no excluye borrados.** | Corregido: `WHERE is_default AND deleted_at IS NULL`. |
| 31 | **Decisión del Comandante Q3 (secuestro de URL).** | Condición `WHERE deletedAt IS NULL OR publishedAt IS NOT NULL`; índice exacto y `down.sql` con dedupe documentados en M7. |
| 32 | **Decisiones Q7/Q8/Q9/Q10.** | Incorporadas: `size`→`presentation`; `available` manual; `priceCents` con IVA + nota C-09; galería por `MediaAssignment.productId`. |
| 33 | **Preguntas de cliente Q1/Q2/Q4/Q5/Q6.** | Siguen abiertas; el diseño es tolerante (nullable + fallback) y no bloquea el release 1. |

### Ronda 2 (29 hallazgos)

| # | Hallazgo | Resolución |
|---|---|---|
| R2-1 | **M4 parser no es total:** `numeric_value_out_of_range` (22003) con `$ 99999999999999999999` / `$ 900000000000000000`. | `EXCEPTION WHEN numeric_value_out_of_range OR invalid_text_representation THEN RETURN NULL`; ambos casos añadidos a los tests del parser SQL y TS. |
| R2-2 | **M6 aserción ineficaz:** el lote se marca aunque el `UPDATE` no matchee. | Solo se marcan las filas realmente asignadas (`UPDATE ... RETURNING` → `INSERT ... SELECT`); `remaining` cuenta huerfanos sin filtro de marcador; stall counter y `RAISE EXCEPTION`; test con `refKey` huerfano. |
| R2-3 | **M7 `down.sql` incompleto:** no deduplica borrado-vs-borrado. | Dedupe de **todos** los slugs duplicados (`GROUP BY slug HAVING count(*) > 1` con `row_number()`); `DROP INDEX IF EXISTS "products_slug_live_key"` y `CREATE UNIQUE INDEX IF NOT EXISTS`. |
| R2-4 | **M1 `EXIT WHEN ... OR marked = 0`** convierte un lock transitorio en fallo. | Sale solo por `remaining = 0`; contador de estancamiento (`stall_limit = 3`) → `RAISE EXCEPTION`. |
| R2-5 | **M1 marca vacía:** `brand = ''` queda `brandId NULL` y M8 falla. | Seed de `sin-marca` (`slug='sin-marca'`) y asignación de `brand=''` a esa marca; aserción `count(*) WHERE brandId IS NULL = 0` antes de M8; caso añadido al fixture y al smoke. |
| R2-6 | **§4.5 incompleta.** | Añadidos `tests/unit/admin-api.test.ts` y `tests/unit/media-route-utils.test.ts`; resolución de «Tipo de piel»/«Uso» del PDP desde `product_attribute_values`; `lib/product-labels.ts` **se reutiliza** (no se elimina). |
| R2-7 | **PDP contradicción:** «categorías para la miga de pan». | Eliminado de este DD (es F3, N-V2-10); el PDP no cambia de experiencia; `seoInput`/`buildWhatsappCta`/`trackPdpView` pasan `brandName`, `priceCents`, `currency`, `item_brand_id`. |
| R2-8 | **Harness:** pool de Prisma rompe `CREATE TEMPORARY TABLE/VIEW`. | Una sola conexión/transacción (`connection_limit=1` o `$transaction`); parser con literales `'...;...'` y `$$`; `applyMigrations` incremental con tabla `_harness_migrations`. |
| R2-9 | **M8 `down.sql`:** cast sin filtrar y sin orden. | Filtra `attribute_values.code` a los válidos del enum y ordena por `position`; valor desconocido → *forward fix*. |
| R2-10 | **Runbook paso 0.** | Restaurar `CATALOG_V2_DUAL_WRITE=true` **antes** de revertir el alias de código. |
| R2-11 | **Fixture huérfano vs guardián M6.** | Dos escenarios separados: (a) solo `refKey` válidos → `remaining = 0`; (b) con huerfano → `RAISE EXCEPTION` y se verifica el mensaje. |
| R2-12 | **Matriz de pruebas por migración.** | §7.1 con M1..M9 → aserción del backfill y aserción del `down.sql`. |
| R2-13 | **Smoke §8.1.** | Añadidos reconciles M3 (`product_attribute_values` vs arrays) y M5 (`presentation`/`priceCents` vs `size`/producto); smoke #9 funcional con marca/precio/presentación. |
| R2-14 | **Reparto al backlog.** | §4.6 con mapeo a historias concretas: CAT-01 13→30, CAT-02 13→21, CAT-04 13→13, nuevas CAT-07 (34) y CAT-08 (18); total 116. |
| R2-15 | **`publishedAt` inmutable.** | D-V2-13: solo lo fija la transición `published=true`, server-managed, nunca se limpia; test publicar→despublicar→borrar mantiene el slug quemado. |
| R2-16 | **`attributes`/`attribute_values` sin `deleted_at`.** | Borrado físico con `409 ATTRIBUTE_IN_USE` (mapeado desde `P2003`) si están referenciados. |
| R2-17 | **`brands.slug`/`categories.slug` únicos globales.** | Alineados a `WHERE deleted_at IS NULL` (M1/M2 y mermaid). |
| R2-18 | **`POST /api/v1/products` bloquea el reuso de slug.** | El chequeo filtra `deletedAt: null`. |
| R2-19 | **Tras M8, `refKey` para PRODUCT.** | Queda `NULL`; el índice viejo se mantiene para `HIGHLIGHT`/banners y el parcial de PRODUCT usa `productId`. |
| R2-20 | **`PublicVariantDto.status`.** | Informativo (no gobierna disponibilidad); `PublicVariantDto[]` vs `AdminVariantDto[]` tipados aparte. |
| R2-21 | **`CATALOG_V2_DUAL_WRITE`.** | Flag de build/redeploy, default seguro `true`, no por request. |
| R2-22 | **`CREATE INDEX` vs `CONCURRENTLY`.** | Umbral: > 50.000 filas → `CONCURRENTLY` fuera de transacción como *forward fix*. |
| R2-23 | **SLO/error budget.** | Añadido a §8.1 (99,9 %, 0,1 % ≈ 43 min/mes, API p95 < 400 ms, 5xx < 0,1 %). |
| R2-24 | **`≥80 % con categoría`.** | Dueño Cliente + ATLAS; fecha cierre de `CAT-02` / Sprint 2. |
| R2-25 | **T19 (3 pts).** | Desglosado: contador de queries (2) + Lighthouse CI (1). |
| R2-26 | **M3 `EXIT WHEN ... OR affected = 0`.** | Simplificado a `remaining = 0` con stall counter. |
| R2-27 | **M6 `JOIN ... ON true`.** | Reemplazado por `WHERE ma.id IN (SELECT assignmentId FROM catalog_m6_batch)`. |
| R2-28 | **`CREATE INDEX`/`CREATE TYPE` en `down.sql`.** | `IF NOT EXISTS` en índices y columnas; `CREATE TYPE` se protege con `to_regtype` (no admite `IF NOT EXISTS`). |
| R2-29 | **`CREATE OR REPLACE FUNCTION`.** | `SET search_path = pg_catalog` en `catalog_price_label_to_cents`. |

### Ronda 3 (10 hallazgos)

| # | Hallazgo | Resolución |
|---|---|---|
| R3-1 | **BLOCKER:** `ON CONFLICT ("slug")` no infiere los índices parciales de `brands`/`categories`. | Predicado añadido en los tres sitios: M1 seed `sin-marca`, M1 backfill y M2 seed → `ON CONFLICT ("slug") WHERE "deleted_at" IS NULL DO NOTHING`; §7.1 asertúa la ejecución sobre fixtures. |
| R3-2 | **MAJOR:** M6 aborta en tabla vacía (`remaining` inicial 1 y salida antes de recalcular). | `remaining := 0`; recálculo final fuera del bucle; escenario «cero filas `PRODUCT_GALLERY`» en §7.1. |
| R3-3 | **§4.5:** falta `tests/unit/media-content.test.ts`. | Añadido: el `toEqual` del `MediaAssignmentDto` rompe al añadir `productId` y se actualiza. |
| R3-4 | **Contrato del PDP:** falta `attributeValues`. | `ProductPageProduct` gana `attributeValues: { attributeCode, valueCode, label }[]` y el mapper `toProductPageProduct` lo rellena desde `product_attribute_values`. |
| R3-5 | **`refKey` tras M8.** | M8 ejecuta `UPDATE media_assignments SET "refKey" = NULL WHERE "scope" = 'PRODUCT'`; la nota de §4.5 es consecuente con el índice viejo. |
| R3-6 | **Fixtures:** faltan casos de M3 y del `down` de M7. | Añadidos productos con `skinTypes`/`usageTypes` no vacíos y **dos borrados con el mismo slug y ningún vivo**. |
| R3-7 | **M1 `norm_slug = ''`.** | Mapeado a `sin-marca` (marca de solo puntuación, p. ej. `"©®"`), no solo `btrim(brand) = ''`. |
| R3-8 | **`Brand.slug`/`Category.slug` en Prisma.** | Declarado que **no** llevan `@unique` (índices parciales en SQL), para que `migrate diff` no genere un global. |
| R3-9 | **`to_regtype('public."SkinType"')`.** | Documentado que el esquema es `public` y que el `search_path = pg_catalog` de la función no afecta al nombre cualificado. |
| R3-10 | **Índices parciales futuros.** | Nota en §4.4: todo `ON CONFLICT` contra un índice único parcial debe repetir el predicado `WHERE`. |

### Correcciones de implementación (post-aprobación)

| # | Hallazgo | Resolución |
|---|---|---|
| I-1 | **M4 usaba `"updated_at"` pero `products` tiene `"updatedAt"`** (descubierto al aplicar M4; PostgreSQL lo confirmó). | `migration.sql` corrige a `"updatedAt"` y §4.4 M4 se actualiza con la nota. Es la única desviación del SQL de referencia en M1–M5. |
| I-2 | **`products_published_publishedAt_idx` no estaba modelado en Prisma** (`migrate diff` lo reportaba). | `Product` declara `@@index([published, publishedAt(sort: Desc)], map: "products_published_publishedAt_idx")`; diff limpio. |

---

## Firmas (diseño)

| Rol | Estado |
|---|---|
| `forge-architect` | Diseño emitido y revisado (3 rondas) — 17 dic 2026 |
| `forge-reviewer` | REQUEST CHANGES (ronda 1 y 2) → bloqueantes cerrados en ronda 3 (M4 total, M6 efectivo, M7 down global, `ON CONFLICT` parcial, §4.5 completo, PDP `attributeValues`) |
| `forge-qualis` | REQUEST CHANGES (ronda 1 y 2) → bloqueantes cerrados en ronda 3 (harness en una conexión, matriz M1–M9, smoke M3/M5, runbook con flag, fixtures, mapeo 116 pts) |
| `forge-sentinel` | REQUEST CHANGES (ronda 1) → bloqueantes cerrados en ronda 3 (allowlist `PublicVariantDto`, auditoría, `down` de M8, borrado de marca/categoría, slug post-lanzamiento, aserción de M6) |
| `apex-forge` (Comandante / Decisor) | **APPROVED** — 17 dic 2026. Verifica en §4.4: `ON CONFLICT ("slug") WHERE "deleted_at" IS NULL` en M1/M2, recálculo de `remaining` fuera del bucle en M6, `UPDATE media_assignments SET refKey = NULL WHERE scope='PRODUCT'` en M8 y `attributeValues` en `ProductPageProduct`. |

> **APROBADO.** Este documento queda congelado en §4 y §5 y autoriza la planificación (fase 2) y la construcción incremental (fase 3). Las preguntas de cliente abiertas (Q1, Q2, Q4, Q5, Q6) **no bloquean** el release 1: el diseño es tolerante (`nullable` + fallback). Cualquier cambio de alcance (inventario, pedidos, pagos) requiere Design Doc nuevo.
