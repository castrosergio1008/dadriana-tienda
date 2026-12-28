# Design Doc: Catálogo dinámico (PLP) de Adriana Tienda

| Campo | Valor |
|---|---|
| **Autor** | `forge-architect` (Staff Engineer, APEX FORGE) |
| **Estado** | **Approved** (26 de diciembre de 2026) por `apex-forge` (Comandante) para F1–F3; F4 y apertura SEO condicionadas a datos reales (§11) |
| **Fecha** | 26 de diciembre de 2026 |
| **Decisor** | `apex-forge` (Comandante) |
| **ID** | DD-PLP-01 |
| **Stack** | Next.js 15 (App Router / RSC) · React 19 · TypeScript strict · Tailwind CSS v4 · Prisma 6 + PostgreSQL · Vitest · Playwright · axe-core |
| **Relacionados** | `design-doc-product-lines.md` (DD-PROD-LINE-01, Approved), `design-doc-catalogo-v2.md` (DD-CAT-03), `design-doc-catalogo-f1.md` / `f2.md` (DD-CAT-01 / 02), `decisiones-comandante.md` (C-01…C-15), `plan-catalogo-f3.md`, `docs/05-scrum/backlog-inicial.md` (CAT-02), `docs/05-scrum/metricas-exito.md`, `docs/03-disenos/maquetas/catalogo.html`, `docs/03-disenos/sistema-diseno.md` |
| **Precedencia** | `decisiones-comandante.md` > DD-PROD-LINE-01 > DD-CAT-03 > este DD. No modifica precios (C-02), el flujo de cierre por WhatsApp, `ProductCard` ni la guarda admin (`lib/admin-guard.ts`) |
| **Regla de oro** | Ninguna línea de código de producción se escribe antes de que este documento esté en **Approved**. Este entregable no contiene código de producción |

---

## Resumen ejecutivo (español, para el cliente)

La estantería de la tienda hoy está vacía: `/catalogo` no existe y `/piel`, `/cabello`, `/marcas` y `/buscar` son carteles de «Catálogo pendiente de publicar», aunque ya tenemos **la tarjeta aprobada** (`components/ProductCard.tsx`) y **el motor de filtros probado** (`lib/catalog-filters.ts`) esperando ser conectados.

La decisión central es **hacer del catálogo una página de servidor (RSC) donde la URL es la única fuente de verdad**: cada filtro, orden y «Cargar más» cambia la URL, el servidor consulta solo los productos publicados y entrega HTML listo con las tarjetas reales. No se crea una API pública nueva ni se descarga el catálogo completo al navegador. Lo único interactivo en el cliente es lo que aporta comodidad real: el panel de filtros móvil (bottom-sheet con «Aplicar (N)»), los chips removibles, el selector de orden y el botón «Cargar más».

«Muy dinámico que llame a la compra», **sin inventario ni carrito**, significa cuatro cosas verificables: (1) descubrimiento guiado por necesidades reales (línea, uso, tipo de piel, precio, disponibilidad, búsqueda) con resultados instantáneos y conteos honestos; (2) recuperación clara cuando una combinación no da resultados, sin trampas; (3) merchandising editorial con datos que ya existen —precio con IVA incluido, disponibilidad, un único badge veraz, calificación solo cuando es estadísticamente significativa, intercambio de foto al pasar el cursor— y sin botones de compra falsos; (4) un camino corto y sin fricción hacia la ficha del producto y desde allí a WhatsApp, que sigue siendo el único cierre de venta.

Se entregan **cuatro fases pequeñas y reversibles** (base navegable → facetas y móvil → merchandising y medición → datos curados/categorías/marcas), con gate de CI y rollback por revert de deploy: las fases 1–3 no tocan la base de datos. La limitación más importante se dice con franqueza: **hoy no hay productos cargados** (`db:fixtures` solo siembra 5 filas de `app_config`), por lo que la PLP se publicará con estado vacío honesto hasta que el cliente cargue catálogo real; no se inventarán productos, reseñas, descuentos ni existencias para «llenar» la estantería.

---

## 1. Contexto y problema

### 1.1 Qué pidió el cliente (literal)

> «vamos a implementar la sección del catálogo de la tienda, esta parte es super importante, porque es la manera como los clientes encontrarán los productos y será la estanteria más importante de la tienda. necesito que investigues en la web, la manera como actualmente se implementan los catalogos, y me muestres el plan para el catálogo, recuerda que ya tenemos la tarjeta de visualización de cada producto, necesito un catálogo muy dinámico que llame al cliente a la compra.»

### 1.2 Investigación web actual (fuentes citadas)

| Fuente | Hallazgo aplicado a este diseño |
|---|---|
| **Baymard Institute** (ago 2026), *Product Listing Page (PLP) UX* — https://baymard.com/blog/product-listing-page-plp-ux | 80 % de los sitios tiene fallos serios en PLP; 28 % no muestra los filtros aplicados. Exige **conteos por opción**, **multi-select dentro de una faceta**, **chips removibles**, **«Load More» sobre infinite scroll**, **preservar la posición de scroll al volver del PDP** y **grid** para productos visuales. |
| **Baymard**, *What Is an Ecommerce Filter? UI Best Practices* — https://baymard.com/blog/ecommerce-filter-ui | Filtros visibles en desktop, drawer/bottom-sheet en móvil, **facetas específicas por categoría** (no mostrar facetas vacías) y **evitar trampas de cero resultados** con recuperación clara. |
| **Suplex** (jun 2026), *Product Listing Page Best Practices* — https://suplex.design/blog/product-listing-page-best-practices | 3–4 columnas desktop / 2 móvil; 24–48 productos por página; el orden por defecto «Bestselling» supera a «Relevancia»/«Novedad» *cuando existe dato de ventas*; **canonical en URLs filtradas**, `BreadcrumbList` + `ItemList` JSON-LD; bottom-sheet móvil con CTA sticky «Aplicar (N)», tap targets ≥44 px; `loading="lazy"` below-the-fold y **eager para LCP**; badges escasos y veraces; **no saturar la tarjeta con CTA de compra en descubrimiento**; medir BDR / filter interaction / zero-results rate. |
| **Google Search Central**, *Crawling and indexing faceted navigation* — https://developers.google.com/search/docs/crawling-indexing/url-structure | Evitar espacios infinitos de URLs facetadas indexables: canonical consistente y parámetros controlados. |
| **Shopify Dawn / performance best practices** — https://shopify.dev/docs/storefronts/themes/performance | **Nunca lazy-load la imagen LCP**; `loading="lazy"` solo para imágenes below-the-fold. |

### 1.3 Estado real del repositorio (verificado; base de toda decisión)

| Hecho | Evidencia |
|---|---|
| `components/ProductCard.tsx` (262 líneas) es la tarjeta aprobada: `ProductCardDisplay` sin `line`, props `showPrice` (default `false`) y `variant: 'card'\|'natural'`, badge único (`out_of_stock` > `sale` > `new` > `low_stock`), rating solo si `ratingCount>=3 && ratingAverage>=4`, swap de imagen en hover con `motion-reduce`, overlay de 4 cuadrantes, stretched link a `/productos/[slug]` y `<AddToBagButton />` **decorativo sin handler**. | `components/ProductCard.tsx:10-31, 67, 79-102, 139-161, 226-233, 251-258`; `lib/product-catalog.ts:144-168, 984-1003, 1055-1113` |
| `/cabello`, `/piel`, `/marcas`, `/buscar` son placeholders. `/buscar` recibe `?q=` de `HeaderSearch` pero no lo lee. `app/(storefront)/layout.tsx` es `force-dynamic` y carga `loadHomeContent()` + `getHomeMedia()` en paralelo. | `app/(storefront)/cabello/page.tsx:1-8`, `/piel/page.tsx`, `/marcas/page.tsx`, `/buscar/page.tsx:1-10`; `components/HeaderSearch.tsx:66-92`; `app/(storefront)/layout.tsx:12-18` |
| **No existe API pública de catálogo**: `app/api/v1/products/route.ts` GET es admin-only; la allowlist pública exacta solo abre `POST /api/v1/products/[slug]/reviews`. | `lib/admin-guard.ts:23-38`; `middleware.ts:36-51` |
| `lib/catalog-filters.ts` (407 líneas) **ya implementa y testea** `parseCatalogFilters` + `loadCatalogPage`: `line`, `usage[]`, `skin[]`, `minPriceCents`, `maxPriceCents`, `available`, `q`, `sort=newest\|price_asc\|price_desc`, `limit` 1..100, `cursor` base64url opaco. AND entre parámetros, OR dentro de repetidos, base `{published:true, deletedAt:null}`. **Solo lo consumen tests.** | `lib/catalog-filters.ts:23-52, 194-224, 332-407`; `tests/integration/product-lines.integration.test.ts:599-780`; `tests/unit/catalog-filters.test.ts` |
| `loadCatalogPage` devuelve `CatalogPageItem` (= `CatalogCard` + `createdAt`), **sin imágenes de galería, ni `badge`, `benefit`, `presentationLabel` o `skinTypeLabel` calculados**. `loadProductGalleries` (1 query + fallback opcional) y `coverImageUrl`/`hoverImageUrl` (privados) viven en `lib/product-catalog.ts`. | `lib/catalog-filters.ts:45-47, 275-324`; `lib/product-catalog.ts:1195-1256, 1279-1295` |
| Modelo: `Product` con `brand` + `brandRef`, `priceCents BigInt?` + `priceLabel`, `published`, `available`, `publishedAt`, `benefits`, `skinTypes[]`, `usageTypes[]` (GIN), `ratingAverage`, `ratingCount`, `compareAtPrice`, `stockCount`, `lineId`→`ProductLine`, `categories`, `attributeValues`, `variants`, `mediaAssignments`. **No hay catálogo cargado**: `db:fixtures` siembra solo 5 filas de `app_config`; las tablas `categories` y `attributes` existen pero el storefront aún no las lee. | `prisma/schema.prisma:199-221, 395-463`; `prisma/fixtures.mjs` |
| SEO técnico: `X-Robots-Tag: noindex, nofollow` global salvo `STORE_INDEXABLE === 'true'`; `app/layout.tsx` aplica `robots` en metadatos; PDP ya emite JSON-LD; **no hay `sitemap.ts`**. | `next.config.ts:53-73`; `app/layout.tsx:42-52`; `app/(storefront)/productos/[slug]/page.tsx:80-90, 302-305` |
| Analítica: `lib/analytics-events.ts` define el contrato puro (`whatsapp_click`, `view_item`, `pdp_view` server-log) pero **GA4/Consent Mode v2 aún no está cableado**; `trackProductView` no está conectado a la PDP. | `lib/analytics-events.ts:1-6, 110-115, 146-150, 188-216`; `docs/05-scrum/metricas-exito.md:143-159` |
| Referencia visual aprobada: verde `#1E644C`, dorado `#B8895A`, crema `#FDFBF9`; rail desktop 280px sticky, bottom-sheet móvil con «Aplicar (N)», grid 2/3/4 columnas, chips de activos, «Cargar más productos», bloque SEO de cabello. **La maqueta muestra «Agregar al carrito», contadores y badges ilustrativos que NO son datos reales.** | `docs/03-disenos/maquetas/catalogo.html:122-160, 162-235, 244, 364-372, 376-392`; `docs/03-disenos/sistema-diseno.md:49-90` |
| Deuda CI activa: 2 fallos E2E en `tests/admin-e2e/producto-pdp.spec.ts` — L517 (formato de presentación en `ProductCard.tsx:226-233`) y L179 (strict-mode `getByText("D'Adriana")`). | `tests/admin-e2e/producto-pdp.spec.ts:179, 517` |

### 1.4 El problema y las historias de usuario

1. **No hay estantería**: la clienta no puede mostrar su catálogo ni los clientes pueden descubrir productos sin pasar por la Home.
2. **El motor ya existe pero está desconectado**: duplicar la lógica de filtros en la UI sería una fuente de divergencia y un riesgo de correctitud.
3. **Los datos son parciales y la carga es incremental** (33 líneas / 103 productos en operación): la PLP debe ser honesta con lo que hay publicado hoy y crecer con el catálogo sin rehacerse.
4. **El cierre de venta es WhatsApp**: «dinámica que llame a la compra» no puede apoyarse en carrito, stock ni descuentos automáticos.

- **Como clienta**, quiero explorar y filtrar los productos publicados por necesidad, línea, tipo de piel, precio y disponibilidad, **para** encontrar el indicado en ≤3 interacciones y llevarlo a su ficha.
- **Como operadora**, quiero que la estantería refleje automáticamente cada producto que publico y cada línea que asigno, **para** no editar código al cargar catálogo.
- **Como negocio**, quiero medir cómo se usa el catálogo y cuánto conduce a la ficha y a WhatsApp, **para** mejorar el surtido y el merchandising con datos, sin prometer resultados garantizados.

---

## 2. No-objetivos

| # | No se hace | Por qué | Dónde se reevalúa |
|---|---|---|---|
| N-PLP-1 | **Carrito, checkout, pagos, inventario, stock por sede, «Agregar al carrito» funcional** | Regla de negocio vigente: la compra se cierra por WhatsApp en la PDP. `<AddToBagButton />` sigue decorativo. | Cuando exista decisión formal de comercio electrónico |
| N-PLP-2 | **Inventar productos, calificaciones, descuentos, «Bestseller», existencias o conteos de la maqueta** | `docs/03-disenos/maquetas/catalogo.html` es referencia visual, no dato. Los badges solo se derivan de campos reales (`resolveProductBadge`). | Nunca |
| N-PLP-3 | **Nuevo endpoint público de catálogo (`GET /api/v1/catalog`) ni ampliar `PUBLIC_API_ROUTES`** | `lib/admin-guard.ts:36-38` es una allowlist exacta auditada; RSC + `searchParams` resuelve la necesidad sin abrir superficie pública. | Solo si un consumidor externo lo exige con DD propio + `forge-sentinel` |
| N-PLP-4 | **SPA con filtrado en cliente ni descarga del catálogo completo al navegador** | Ver §5.1: rompe URL compartible, SEO, LCP/INP y duplica reglas de filtro. | Nunca |
| N-PLP-5 | **Infinite scroll** | Ver §5.2: Baymard y Suplex recomiendan «Cargar más»; además preserva scroll al volver del PDP y facilita medición. | Nunca en este release |
| N-PLP-6 | **Meilisearch, búsqueda vectorial, autocompletado ni FTS nuevo en F1–F3** | No hay servicio desplegado y el volumen previsto (≤800 SKUs) cabe en `ILIKE` parametrizado sobre `products` (`loadCatalogPage`). CAT-02 nombra Meilisearch, pero se documenta aquí como desviación justificada. | F4 si el volumen o la calidad de búsqueda lo justifica |
| N-PLP-7 | **Facetas de marca, categoría, necesidad, tipo de cabello, tono o calificación en F1–F3** | No hay datos curados publicados en el storefront: `categories`/`attributes` no se leen y `brandId` está en expansión. Mostrarlas sería mentir (DD-CAT-V2 R12). | F4, tras auditoría de cobertura y backfill |
| N-PLP-8 | **Landing `/lineas/[slug]` y etiqueta de línea en `ProductCard`** | DD-PROD-LINE-01 N-PL-1 y Fase 2; Q-PL-3/Q-PL-5 siguen abiertas y la carga de líneas es parcial. | F4, tras resolver Q-PL-3/Q-PL-5 |
| N-PLP-9 | **Cambiar el contrato de `ProductCard` más allá de `priority?` opcional** | Tarjeta aprobada y cubierta por E2E; cualquier cambio de presentación impacta `tests/admin-e2e/producto-pdp.spec.ts:517`. | F4 (etiqueta de línea / decisión sobre CTA decorativo) |
| N-PLP-10 | **Cambios de esquema o migraciones en F1–F3** | Todo lo necesario ya existe en `products`, `product_lines` y `media_assignments`; cero riesgo de BD y rollback trivial. | F4 solo si se requiere datos curados nuevos |

---

## 3. Requerimientos

### 3.1 Funcionales

| ID | Requerimiento |
|---|---|
| RF-PLP-01 | PLP principal en `/catalogo` sobre `products` publicados (`published: true, deletedAt: null`), con grid 2 columnas móvil / 3 tablet / 4 desktop (`docs/03-disenos/maquetas/catalogo.html:244`) reutilizando `ProductCard` con `showPrice={true}`. |
| RF-PLP-02 | **URL como única fuente de verdad**: `searchParams` → `parseCatalogFilters` → `loadCatalogPage` → enriquecimiento → `ProductCard`. Cada combinación de filtros, orden y cursor es compartible y reproducible al recargar o volver del PDP. |
| RF-PLP-03 | Facetas honestas F1–F3: `line` (una o varias), `usage[]`, `skin[]`, `minPriceCents`/`maxPriceCents`, `available`, `q`, `sort`. Multi-select OR dentro de faceta, AND entre facetas, heredando el contrato exacto de `lib/catalog-filters.ts:194-224`. |
| RF-PLP-04 | **Conteos dinámicos por opción** calculados sobre el conjunto filtrado (excluyendo la dimensión de la propia faceta para permitir multi-select), ocultando opciones con 0 resultados salvo la seleccionada. |
| RF-PLP-05 | **Chips de filtros activos** removibles individualmente + «Limpiar todo» + contador de filtros en el botón móvil (Baymard: 28 % de sitios no los muestra). |
| RF-PLP-06 | **Desktop**: rail de 280px sticky con `fieldset`/`legend` y checkboxes; **móvil**: bottom-sheet con lista scrolleable y CTA sticky «Aplicar (N)»; orden en `<select>` nativo; tap targets ≥44 px. |
| RF-PLP-07 | **«Cargar más productos»** progresivo por `cursor` opaco (`loadCatalogPage` → `nextCursor`), `scroll={false}`, sin infinite scroll; estado `aria-live` para anunciar nuevos resultados. |
| RF-PLP-08 | **Cero resultados**: mensaje explícito, chips para quitar el filtro causante, «Limpiar filtros» y, solo si hay datos reales, sugerencias etiquetadas como «No coinciden con tus filtros» (nunca presentadas como resultados). |
| RF-PLP-09 | `/buscar` lee `?q=` de `HeaderSearch.tsx:66-92` y usa el mismo motor; búsqueda sobre `name`, `brand`, `slug` (`lib/catalog-filters.ts:338-346`), parametrizada (0 inyecciones). |
| RF-PLP-10 | `/piel`, `/cabello` y `/marcas` usan el mismo shell con copy/SEO propios de ruta y **sin preset inventado** mientras no existan categorías/marcas curadas; `/lineas/[slug]` queda preparado como preset `line` para F4. |
| RF-PLP-11 | **SEO técnico**: canonical por ruta base, `noindex, follow` en cualquier URL facetada/ordenada/cursor y en `/buscar`, `BreadcrumbList` + `ItemList` JSON-LD en páginas limpias, y `sitemap.ts` solo con rutas limpias + fichas publicadas cuando `STORE_INDEXABLE=true`. |
| RF-PLP-12 | **Conversión dentro del alcance**: precio visible con aclaración «IVA incluido», badge único veraz, rating solo si `ratingCount>=3 && ratingAverage>=4`, swap de imagen en hover, enlace completo a `/productos/[slug]` y copy que dirige el cierre a WhatsApp en la ficha. Sin CTA de compra falso en la tarjeta. |
| RF-PLP-13 | **Preservar scroll** al abrir un producto desde la PLP y volver con «Atrás» (Baymard). |

### 3.2 No funcionales

| ID | Requerimiento | Umbral / evidencia |
|---|---|---|
| RNF-PLP-01 | **RSC-first**: la página y el grid se renderizan en servidor; client components solo para bottom-sheet, chips, orden, «Cargar más» y analítica. | Revisión `forge-reviewer`; inspección de bundle |
| RNF-PLP-02 | **Presupuesto de consultas**: ≤7 queries por request de PLP (resolución de línea 0–1, página 1, galerías 1 [+1 fallback solo si `refKey` nulo], agregación de facetas ≤3, total 0–1). **Prohibido N+1 por producto.** | Test de conteo de queries sobre harness real + `EXPLAIN` |
| RNF-PLP-03 | **Rendimiento**: LCP p75 <2,5 s (4G móvil) con `priority` **solo** en la primera fila de portadas; `loading="lazy"` en el resto y en la imagen de hover; CLS <0,1; INP <200 ms; TTFB p75 <800 ms; p95 HTML <800 ms con 800 SKUs. | CrUX / Vercel Speed Insights / `tests/e2e` + `npm run check:bundle` (<300 KB gzip global) |
| RNF-PLP-04 | **Accesibilidad WCAG 2.2 AA**: `nav[aria-label]` breadcrumb, `fieldset`/`legend`, `<label>` en inputs, tap targets ≥44 px, foco visible, `aria-live` en resultados, cierre con `Escape` y retorno de foco en bottom-sheet, `prefers-reduced-motion` (CSS-first, sin dependencias de animación). | axe-core: 0 violaciones críticas/serias en PLP desktop y móvil |
| RNF-PLP-05 | **Seguridad y privacidad**: sin PII en logs de analítica ni en URL; `q` ≤200 caracteres; allowlist de enums y precio ≤100 000 000 000 centavos ya garantizados por `parseCatalogFilters`; sin tags de analítica antes de Consent Mode v2. | `forge-sentinel` en F3; `tests/unit/catalog-filters.test.ts` |
| RNF-PLP-06 | **Honestidad de datos**: si no hay productos publicados o una faceta no tiene datos, se muestra estado vacío o se oculta la faceta; jamás se inventan conteos, badges ni reseñas. | Tests de integración + revisión de copy |
| RNF-PLP-07 | **Reversibilidad**: F1–F3 sin cambios de esquema ni de allowlist pública; rollback = revert de deploy en Vercel. | Plan §8; `forge-infra` |
| RNF-PLP-08 | **Idioma**: documentos y copy al cliente en español; código, comentarios e identificadores en inglés; TypeScript strict sin `any`. | `npm run typecheck` + `lint` + `forge-reviewer` |

### 3.3 Restricciones heredadas

- **C-02**: precios en `priceCents` (COP, IVA incluido 1900 bp); el filtro de precio **nunca** usa `priceLabel`. La tarjeta muestra `resolveDisplayPrice(priceCents, priceLabel)` y «IVA incluido» en el encabezado de la PLP.
- **DD-PROD-LINE-01 §4.5**: `parseCatalogFilters` + `loadCatalogPage` son el contrato canónico; no se reimplementan.
- **DD-CAT-03**: `skinTypes`/`usageTypes` conviven con `product_attribute_values` hasta la contracción M8; los filtros F1–F3 leen los arrays sin cambiar la query string.
- **DD-CAT-01 / DD-CAT-02**: `force-dynamic`, cierre por WhatsApp en PDP, cero carrito.
- **`next.config.ts:53-73`**: `noindex, nofollow` global hasta `STORE_INDEXABLE=true`; CSP en Report-Only; loader de `next/image` propio.

---

## 4. Solución propuesta

### 4.1 Arquitectura general

```mermaid
flowchart LR
  U[Cliente] -->|GET /catalogo?...| P[RSC Page<br/>app/(storefront)/*/page.tsx]
  H[HeaderSearch<br/>?q=] -->|GET /buscar?q=| P
  P -->|searchParams| M[generateMetadata<br/>canonical + robots + JSON-LD]
  P --> S[lib/catalog-plp.ts<br/>server-only orchestrator]
  S --> F[lib/catalog-filters.ts<br/>parseCatalogFilters + loadCatalogPage]
  S --> G[lib/product-catalog.ts<br/>loadProductGalleries + buildProductCardData]
  S --> C[lib/catalog-plp.ts<br/>loadPlpFacets + chips + URL helpers]
  F --> DB[(PostgreSQL<br/>products / product_lines)]
  G --> DB
  C --> DB
  S --> R[RSC: Breadcrumb · Editorial · Grid · Cards]
  R --> I1[Client island: FilterControls<br/>rail + bottom-sheet + chips + sort]
  R --> I2[Client island: LoadMore<br/>Link con cursor, scroll=false]
  R --> I3[Client island: ScrollRestore + Analytics<br/>F3, post-consent]
  I1 -->|GET misma URL| P
  I2 -->|GET + cursor| P
  R -->|stretched link| PDP[/productos/slug → WhatsApp/]
```

**Flujo de una petición (sin cliente pesado):**

1. El navegador solicita `GET /catalogo?usage=DAILY&skin=DRY&sort=price_asc`.
2. `generateMetadata` (solo lee `searchParams`, **0 queries**) decide canonical `/catalogo`, `robots: { index: false, follow: true }` por estar facetada, y omite `ItemList`.
3. `loadPlpData(prisma, searchParams, routePreset)` en `lib/catalog-plp.ts` (nuevo, `server-only`):
   - `const page = await loadCatalogPage(prisma, searchParams)` — **1 query** de productos (+0–1 para resolver `line`), con `take: limit + 1` y `nextCursor`.
   - `const galleries = await loadProductGalleries(prisma, page.items.map(i => i.slug))` — **1 query** en lote (`$queryRaw` con join a `media`, `lib/product-catalog.ts:1195-1256`), más 1 opcional solo si algún `refKey` es `null`.
   - `buildProductCardData({ ...item, image: coverImageUrl(rows), hoverImage: hoverImageUrl(rows) })` para cada ítem (`lib/product-catalog.ts:1055-1113`): produce `benefit`, `size`, `skinTypeLabel`, `presentationLabel`, `ratingAverage`/`ratingCount` filtrados, `badge` y `compareAtPrice`. **Sin N+1 ni queries adicionales.**
   - `loadPlpFacets(prisma, baseWhere)` — **1 `findMany` tipado** sobre columnas de facetas (`lineId`, `skinTypes`, `usageTypes`, `priceCents`, `available`) con `where` = filtros aplicados **excluyendo la dimensión que se está contando**; agrupa en TypeScript. Guardián: si el conjunto supera 1000 filas, se omiten los conteos (`countsAvailable: false`) antes que crecer sin límite. Para `line` se resuelven solo líneas activas con `_count` de productos publicados.
   - `count` opcional sobre el mismo `where` (sin cursor) para mostrar «Mostrando X de Y productos» con total veraz.
4. La página renderiza RSC: breadcrumb, cabecera editorial + total, `<CatalogFilterControls>` (server-rendered markup con hidratación mínima para bottom-sheet), grid de `ProductCard` (`showPrice`, `priority` solo en primera fila), `<LoadMore>` con `<Link href={cursorHref} scroll={false}>` y bloque SEO.
5. Interacción: los filtros son un `<form method="get" action={pathname}>` — progressive enhancement: funcionan incluso sin JS; el client island solo gestiona borrador del bottom-sheet, contador «Aplicar (N)», chips y foco. El orden es un `<select name="sort">` que envía el mismo formulario.

> **Por qué gana:** reutiliza 100 % del contrato ya probado (`lib/catalog-filters.ts`), mantiene una sola fuente de verdad (URL + Postgres), entrega HTML indexable y rápido, no amplía la superficie de API pública y cada fase se revierte con un deploy.

### 4.2 Decisiones de arquitectura (D-PLP-xx, vinculantes)

| ID | Decisión | Justificación (prioridad: correctitud > mantenibilidad > rendimiento > entrega) |
|---|---|---|
| **D-PLP-01** | **URL = única fuente de verdad**; GET forms + `<Link>`; sin estado de filtros en React ni `localStorage` para filtros | Correctitud y compartibilidad: recargar, compartir y volver del PDP reproducen exactamente los resultados. Sin sincronización estado↔URL que diverga. |
| **D-PLP-02** | **RSC para datos y tarjetas; client islands mínimos** para bottom-sheet, chips, orden, «Cargar más», scroll restore y analítica | Mantiene `<ProductCard>` como componente de servidor sin cliente, evita enviar el catálogo al browser y reduce INP. |
| **D-PLP-03** | **No crear endpoint público**; `parseCatalogFilters`/`loadCatalogPage` siguen `server-only` | `lib/admin-guard.ts:36-38` permanece intacto; `forge-sentinel` no debe aprobar una nueva superficie API para un caso resuelto por RSC. |
| **D-PLP-04** | **Enriquecimiento en lote** con `loadProductGalleries` + `buildProductCardData`; exportar `coverImageUrl`/`hoverImageUrl` (helpers puros hoy privados en `lib/product-catalog.ts:1279,1286`) | Extensión mínima al dominio existente; cero N+1 y cero duplicación de reglas de badge/rating/precio. |
| **D-PLP-05** | **Extensión mínima a `ProductCard`: `priority?: boolean`** (default `false`, solo `<Image>` de portada) y `showBagButton?: boolean` (default `true`, `false` en PLP; Q-PLP-3); el resto sin cambios | Shopify Dawn: nunca lazy-load la imagen LCP. Backward-compatible: Home y cross-sell no pasan las props y no cambian. En descubrimiento no se muestra un botón de compra decorativo (Suplex/Baymard). `<AddToBagButton />` sigue sin handler (N-PLP-1). |
| **D-PLP-06** | **Facetas F1–F3 solo sobre datos existentes** (`line`, `usage`, `skin`, `priceCents`, `available`, `q`); conteos dinámicos; faceta con 0 opciones útiles se oculta | Honestidad (RNF-PLP-06) y Baymard «filtros específicos por categoría»; evita la trampa de filtros que siempre devuelven 0. |
| **D-PLP-07** | **Conteos por faceta calculados excluyendo su propia dimensión** (cross-facet counts) | Baymard multi-select: si el usuario marca `DRY` y `OILY` en `skin`, ver el conteo de `skin` con `usage`/`precio` aplicados permite sumar opciones sin caer en callejones sin salida. |
| **D-PLP-08** | **«Cargar más» con `cursor` en la URL** (`<Link scroll={false}>`), nunca infinite scroll; URLs con `cursor` siempre `noindex, follow` | Baymard/Suplex + Google Search Central: progresión explícita, compartible, sin espacio infinito indexable y compatible con el cursor opaco existente. |
| **D-PLP-09** | **Canonical a la ruta base** (`/catalogo`, `/piel`, `/cabello`, `/marcas`; `/buscar` → `/buscar`); `noindex, follow` si hay cualquier facetado, `sort`, `limit`, `q` o `cursor`; `robots` global `noindex, nofollow` mientras `STORE_INDEXABLE !== 'true'` | Google Search Central: evita cientos de combinaciones facetadas indexables y contenido duplicado; `follow` conserva descubrimiento de fichas. |
| **D-PLP-10** | **Sin presets de categoría en `/piel`, `/cabello`, `/marcas` en F1–F3**; mismos componentes con copy/SEO propios; `/lineas/[slug]` se diseña como preset `line` para F4 | No existe `category` ni curaduría de `brand` leída por el storefront; inventar `line=cabello` sería un dato falso. La arquitectura admite `routePreset` sin cambio de componentes. |
| **D-PLP-11** | **Orden por defecto `newest`** (contrato actual `lib/catalog-filters.ts:132`), con `price_asc`/`price_desc` disponibles; evaluar «Bestselling» en F4 | Suplex recomienda Bestselling **cuando existe señal de ventas**; hoy no hay pedidos ni campo de ventas, por lo que «Bestselling» sería una etiqueta falsa. |
| **D-PLP-12** | **Presupuesto ≤7 queries** y guardián de 1000 filas en agregación de facetas | Correctitud y rendimiento medibles; en ≤800 SKUs el conjunto cabe en memoria y nunca degrada a N+1. |
| **D-PLP-13** | **Medición con logs servidor `plp_view` como fuente de verdad** hasta que GA4 + Consent Mode v2 estén instrumentados; contrato puro `view_item_list`/`search` preparado en `lib/analytics-events.ts` | `docs/05-scrum/metricas-exito.md:25` prohíbe tags antes del consentimiento; el patrón ya existe en `trackPdpView` (`lib/analytics-events.ts:188-216`). |

### 4.3 Mapa de rutas y contrato SEO

| Ruta | Rol | `searchParams` aceptados | Canonical | Robots (`STORE_INDEXABLE=true`) | JSON-LD |
|---|---|---|---|---|---|
| `/catalogo` | PLP principal (recomendada; ver Q-PLP-1) | todos los de `parseCatalogFilters` | `/catalogo` | `index,follow` solo sin parámetros de estado; si los hay: `noindex,follow` | `BreadcrumbList` + `ItemList` (página limpia) |
| `/buscar` | Resultados de `HeaderSearch` (`?q=`) | `q` + mismos filtros | `/buscar` | **`noindex,follow` siempre** (resultados de búsqueda = espacio infinito de consultas) | `BreadcrumbList` |
| `/piel`, `/cabello`, `/marcas` | PLPs de navegación (`lib/home-content.ts:57-62`), `routePreset` vacío en F1–F3 | mismos filtros | propia ruta base | `index,follow` solo en página limpia; si hay filtros: `noindex,follow` | `BreadcrumbList` + `ItemList` (limpia) |
| `/lineas/[slug]` *(F4)* | Landing de línea (DD-PROD-LINE-01 Fase 2, Q-PL-3/Q-PL-5) | filtros combinables | `/lineas/[slug]` | `index,follow` si línea activa + `STORE_INDEXABLE=true`; `404` si inexistente | `BreadcrumbList` + `ItemList` |
| `/productos/[slug]` *(existente)* | PDP, cierre por WhatsApp | — | ya resuelto en `lib/product-seo.ts` | ya resuelto | ya emitido (`page.tsx:302-305`) |

- `cursor`, `limit`, `sort`, `minPriceCents`, `maxPriceCents`, `available`, `q`, `line`, `usage`, `skin` se consideran **parámetros de estado**: activan `noindex, follow` y canonical base.
- `app/sitemap.ts` (F3) emite **solo** rutas base limpias + fichas de productos publicados cuando `STORE_INDEXABLE=true`; nunca URLs facetadas ni con cursor.
- `/lineas/[slug]` resuelve el slug contra `product_lines` (`isActive: true, deletedAt: null`) y devuelve `404` si no existe, a diferencia de `?line=` en el catálogo general, que devuelve lista vacía (`design-doc-product-lines.md:699-703`).

### 4.4 Estrategia de facetas y contrato de datos

**Fase 1–F3 (datos que hoy existen):**

| Faceta | Parámetro | Fuente real | Conteo | Nota de honestidad |
|---|---|---|---|---|
| Línea | `line` (slug repetible) | `product_lines` activas + `products.lineId` | `COUNT` de productos publicados por línea | Solo se listan líneas con ≥1 producto publicado; carga incremental (33 líneas) se refleja sola |
| Uso | `usage` (`DAILY`, `NIGHTLY`, `WEEKLY`, `AS_NEEDED`) | `products.usageTypes` (GIN) | conteo en TS sobre `baseWhere` | Etiquetas de `lib/product-labels.ts:17-22` |
| Tipo de piel | `skin` (`NORMAL`, `DRY`, `OILY`, `MIXED`, `SENSITIVE`, `MATURE`) | `products.skinTypes` (GIN) | ídem | Etiquetas de `lib/product-labels.ts:8-15` |
| Precio | `minPriceCents`, `maxPriceCents` | `products.priceCents` (C-02, IVA incluido) | min/max + presets `$<50k`, `$50k–$100k`, `$>100k` | Productos con `priceCents = null` **no** entran en el rango (contrato existente); se avisa en el texto de ayuda |
| Disponibilidad | `available=true` | `products.available` | conteo disponibles | No equivale a «recoge hoy en tienda» ni a inventario por sede |
| Búsqueda | `q` (≤200) | `name`, `brand`, `slug` (`ILIKE` parametrizado) | total de resultados | Sin PII en logs; `search` event en F3 |
| Orden | `sort=newest\|price_asc\|price_desc` | `createdAt`, `priceCents` | — | `newest` por defecto (D-PLP-11); cursor opaco ya soporta los 3 órdenes y `priceCents = null` (`lib/catalog-filters.ts:244-273`) |

**Fase 4 (solo cuando haya datos curados):** `brand` (desde `brandRef`/`brands`, tras cerrar expansión M1), `category` (desde `categories`/`product_categories`, activa presets de `/piel` y `/cabello`), `rating` (`ratingAverage >= 4 && ratingCount >= 3`), y `needs`/`hair_type` desde `product_attribute_values` tras contracción. Cada incorporación pasa por auditoría de cobertura (DD-CAT-V2 R12) y extensión compatible de `parseCatalogFilters`, **sin cambiar los nombres de parámetros ya publicados**.

**Contrato del enriquecimiento (sin código de producción):**

```ts
// lib/catalog-plp.ts (server-only) — forma del contrato, no implementación
export type PlpData = {
  items: ProductCardData[];          // listos para <ProductCard showPrice />
  total: number | null;              // count real, o null si se omite
  nextCursor: string | null;         // de loadCatalogPage
  facets: PlpFacetGroup[];           // opciones + conteos o countsAvailable: false
  activeChips: PlpActiveChip[];      // etiqueta + href para quitarla
  zeroResultRecovery: PlpSuggestion | null; // solo productos reales, etiquetados
  canonicalPath: string;
  isIndexable: boolean;
};

// Enriquecimiento por lote (cero N+1):
// page = await loadCatalogPage(prisma, searchParams);
// galleries = await loadProductGalleries(prisma, page.items.map(i => i.slug));
// items = page.items.map(i => buildProductCardData({
//   ...i,
//   image: coverImageUrl(galleries.get(i.slug)),
//   hoverImage: hoverImageUrl(galleries.get(i.slug)),
// }));
```

### 4.5 Comportamiento «dinámico que llame a la compra» (dentro del alcance real)

| Palanca | Implementación con datos reales | Qué NO se hace |
|---|---|---|
| **Descubrimiento por necesidad** | Bloque editorial superior con enlaces a facetas reales (`?usage=DAILY`, `?skin=DRY`, `?line=<slug>`), generados desde las opciones con ≥1 producto | Enlaces a «Sequedad», «Frizz» o «Protección solar» de la maqueta sin atributo que los sustente |
| **Resultados instantáneos** | GET form + RSC; conteo `aria-live`; «Aplicar (N)» móvil; sin spinner de carga de catálogo completo | Filtrado client-side de un JSON gigante |
| **Merchandising editorial** | Cabecera por ruta (`/cabello`, `/piel`, `/marcas`, `/catalogo`), bloque SEO al pie (`catalogo.html:369-372`), «Explora por línea» solo con líneas activas con productos | Banners de campaña, «Bestseller», «−14 %» ni «84 productos» inventados |
| **Prueba social veraz** | `ratingAverage` + `ratingCount` solo si `count>=3 && average>=4` (`buildProductCardData:1068-1081`); badge único (`resolveProductBadge:984-1003`) | Estrellas con 1 opinión, promedios bajos disfrazados o badges de stock falsos |
| **Precio y confianza** | `showPrice={true}`, «IVA incluido» en cabecera, chip `Disponible`/`Agotado`, `compareAtPrice` solo si existe | Precio desde `priceLabel` para filtrar, ni «envío mañana» sin logística |
| **Urge de conversión** | Stretched link a `/productos/[slug]` + hover image swap + texto «Compra asesorada por WhatsApp en la ficha»; en la PDP ya existe `WhatsAppOrderCta` | Botón «Agregar al carrito» funcional ni cuenta regresiva de escasez |
| **Recuperación** | Cero resultados con chips, «Limpiar filtros» y sugerencias etiquetadas como «No coinciden con tus filtros» | Dejar al usuario en una página vacía sin salida |

> Nota sobre la maqueta: `docs/03-disenos/maquetas/catalogo.html` incluye «Agregar al carrito», saldos y badges ilustrativos. Se conservan **layout, tokens y patrones de interacción**; los datos y CTAs se sustituyen por los reales del alcance vigente.

### 4.6 Diagrama de estados de interacción

```mermaid
stateDiagram-v2
  [*] --> Limpia: GET /catalogo
  Limpia --> Facetada: checkbox / precio / available / q
  Facetada --> Facetada: multi-select OR / añadir faceta AND / sort
  Facetada --> Limpia: quitar chip / Limpiar todo
  Facetada --> CeroResultados: 0 productos
  CeroResultados --> Facetada: quitar filtro más restrictivo
  Facetada --> MasPaginas: Cargar más (cursor)
  MasPaginas --> PDP: click tarjeta (guarda scroll)
  PDP --> MasPaginas: Atrás (restaura scroll)
  PDP --> WhatsApp: CTA en ficha (cierre real)
```

---

## 5. Alternativas evaluadas

### 5.1 A. SPA / filtrado JavaScript en cliente (rechazada)

- **Pros:** transiciones instantáneas sin round-trip; reutiliza `loadPublishedCatalog` (`lib/product-catalog.ts:1123-1174`) en un único payload.
- **Contras:** envía todo el catálogo al navegador (crece con los 103→800 SKUs); duplica en cliente las reglas de `parseCatalogFilters`; obliga a sincronizar URL manualmente; empeora LCP/INP y el presupuesto de bundle (<300 KB gzip); URLs facetadas no renderizan contenido en HTML para crawlers.
- **Motivo de rechazo:** pierde en correctitud (dos motores de filtro) y SEO, y rompe RNF-PLP-01/03. **Gana la opción RSC + URL (elegida).**

### 5.2 B. Infinite scroll auto-cargado (rechazada)

- **Pros:** sensación de fluidez continua en móvil.
- **Contras:** el footer queda inalcanzable; CLS al insertar tarjetas; manejo de foco y lectores de pantalla complejo; no hay un «final» claro que anime a entrar a una ficha; es más difícil medir dónde se detuvo el usuario; Baymard y Suplex recomiendan «Load More» para PLP de e-commerce.
- **Motivo de rechazo:** **«Cargar más» con cursor (elegida)** es más accesible, preserva la posición al volver del PDP y mantiene una URL reproducible por tramo.

### 5.3 C. Nuevo endpoint público `GET /api/v1/catalog` + fetch desde cliente (rechazada)

- **Pros:** contrato JSON reutilizable por futuras apps; separación UI/datos.
- **Contras:** exige ampliar la allowlist exacta `lib/admin-guard.ts:36-38` (superficie pública nueva bajo `forge-sentinel`), diseñar rate limiting/caché/headers, mantener un segundo contrato de respuesta y una capa de renderizado cliente; la PLP actual no tiene consumidores externos.
- **Motivo de rechazo:** coste de seguridad y mantenimiento sin beneficio funcional. **RSC + `searchParams` (elegida)** reutiliza `loadCatalogPage` sin tocar el guard.

### 5.4 D. Meilisearch / Postgres FTS con fallback (diferida a F4)

- **Pros:** tolerancia a errores y sinónimos en español; escala a catálogos grandes; es la intención original de CAT-02.
- **Contras:** no hay servicio desplegado ni presupuesto operativo en este release; `loadCatalogPage` ya hace `ILIKE` parametrizado sobre `name`/`brand`/`slug` y cubre ≤800 SKUs; añadir un motor externo retrasa la estantería y añade un modo de fallo (CAT-02 pide fallback a FTS si Meilisearch no responde en 300 ms).
- **Motivo de rechazo / desviación documentada del stack y de CAT-02:** se entrega Postgres hoy y se deja la decisión abierta (Q-PLP-6) para F4 con datos reales de búsqueda.

### 5.5 E. Server Actions para aplicar filtros (rechazada)

- **Pros:** API idiomática en Next 15 para mutaciones.
- **Contras:** un filtro es una **lectura** idempotente; POST/Server Action no produce URLs nativamente compartibles ni funciona sin JS, y añade superficie de mutación que requiere defensas CSRF.
- **Motivo de rechazo:** **GET form + `<Link>` (elegida)** es progressive enhancement puro y comparte la URL sin código adicional.

---

## 6. Riesgos y mitigaciones

| # | Riesgo | Impacto | Mitigación |
|---|---|---|---|
| R-PLP-1 | **Catálogo vacío** hoy (`db:fixtures` solo carga 5 filas de `app_config`): la estantería se publica sin productos | Alto | Empty-state honesto («Estamos preparando el catálogo», enlace a WhatsApp/tiendas) + E2E con fixtures de integración + Q-PLP-4 define el umbral de productos para activar `STORE_INDEXABLE` |
| R-PLP-2 | **Datos parciales** (`skinTypes`/`usageTypes` vacíos, `priceCents=null` con `priceLabel`): facetas con conteo 0 o filtro de precio que excluye productos con precio visible | Alto | Ocultar facetas sin opciones con datos; texto de ayuda en precio; auditoría de cobertura antes de habilitar cada faceta (DD-CAT-V2 R12) |
| R-PLP-3 | **N+1 en imágenes de galería** al enriquecer tarjetas | Medio | `loadProductGalleries` en lote (1 query + fallback condicional); test de conteo de queries ≤7 en integración |
| R-PLP-4 | **Explosión de URLs facetadas indexables** | Alto | D-PLP-09: canonical base + `noindex, follow` en todo estado + `sitemap.ts` solo rutas limpias |
| R-PLP-5 | **Regresión de paginación** con `sort=price_asc|price_desc` y `priceCents=null` | Medio | No reimplementar cursor: reutilizar `lib/catalog-filters.ts:235-273` ya testeado en `product-lines.integration.test.ts:599-780`; añadir caso E2E de «Cargar más» |
| R-PLP-6 | **Deuda E2E activa** (`producto-pdp.spec.ts:179,517`) bloquea CI | Alto | Tarea T0.1 en el plan: resolver en PR aislado **antes** de integrar PRs de PLP; gate `test:e2e:admin` en verde |
| R-PLP-7 | **LCP degradado** por lazy-load de la primera imagen o por `<ProductCard>` sin `priority` | Medio | D-PLP-05: `priority` en la primera fila; eager solo para portadas above-the-fold; `loading="lazy"` en hover e below-the-fold; presupuesto `check:bundle` |
| R-PLP-8 | **Analítica sin consentimiento** o métricas sin fuente | Alto | `plp_view` server-log (sin PII) como fuente de verdad hasta GA4/Consent Mode v2; `forge-sentinel` revisa F3; 0 tags antes de consentimiento |
| R-PLP-9 | **Coste de `force-dynamic`** en layout + PLP (homeContent + getHomeMedia + ≤7 queries por request) | Medio | Reutilizar cliente Prisma; ≤7 queries medido en CI; si p95 >800 ms con 800 SKUs, evaluar `React.cache` para deduplicar `loadHomeContent` entre layout y página (decisión reversible) |
| R-PLP-10 | **Confusión del `<AddToBagButton />` decorativo** en la PLP (Suplex/Baymard desaconsejan CTA de compra falso) | Medio | Copy de PLP aclara cierre por WhatsApp en ficha; Q-PLP-3 decide si se oculta con prop opcional en `ProductCard` |
| R-PLP-11 | **Abuso de parámetros** (`limit=100`, `q` amplio, cursor manipulado) | Medio | `parseCatalogFilters` ya valida allowlists, longitudes y rangos y lanza `400 INVALID_REQUEST`; la página degrade a estado limpio/400 controlado sin exponer stack trace; monitoreo de 4xx y p95 |

---

## 7. Estrategia de testing (`forge-qualis` valida)

| Nivel | Casos exigidos | Ubicación |
|---|---|---|
| **Unitaria (Vitest)** | Helpers puros de `lib/catalog-plp.ts`: `buildPlpHref` (preserva multi-select, elimina un chip, resetea `cursor`), `computeFacetCounts` (cross-facet, multi-select OR), `resolveCanonicalAndRobots`, `buildZeroResultRecovery`, `mapToProductCardData`; extensión `view_item_list`/`search`/`plp_filter_apply` en `lib/analytics-events.ts` (sin PII, sin `utm_*`); regresión `parseCatalogFilters`. | `tests/unit/catalog-plp.test.ts`, `tests/unit/analytics-events.test.ts`, `tests/unit/catalog-filters.test.ts` |
| **Integración (harness Postgres real)** | `loadPlpData` con combinación AND/OR completa + galerías (`cover`/`hover`) sin N+1 (**assert ≤7 queries**); conteos dinámicos por opción y ocultamiento de facetas vacías; `q` parametrizado; cero resultados con recuperación; `nextCursor` en los 3 órdenes incluyendo `priceCents=null`; catálogo vacío; `generateMetadata` canonical/robots/JSON-LD en página limpia vs. facetada vs. `cursor`; `sitemap.ts` sin URLs facetadas. | `tests/integration/catalog-plp.integration.test.ts` (reutiliza `product-lines.integration.test.ts:599-780`) |
| **E2E (Playwright)** | Desktop: rail 280px, multi-select, chips removibles, «Limpiar todo», orden, «Cargar más», conteo `aria-live`; móvil: bottom-sheet con «Aplicar (N)» sticky, tap targets ≥44 px, `Escape` y retorno de foco; `/buscar?q=…` desde `HeaderSearch`; volver del PDP restaura scroll; `prefers-reduced-motion`; 0 tags de analítica antes del consentimiento; regresión Home y PDP (incluidos L179 y L517 en verde). | `tests/e2e/catalogo-plp.spec.ts`, `tests/admin-e2e/producto-pdp.spec.ts` |
| **Accesibilidad** | axe-core AA en PLP desktop y móvil, bottom-sheet abierto y estado de cero resultados; `fieldset`/`legend`, foco visible, contraste con tokens aprobados (`--color-accent` no para texto pequeño, `sistema-diseno.md:70`). | `npm run test:a11y` |
| **Rendimiento / gate** | LCP <2,5 s (4G móvil, una sola imagen `priority` en la primera fila), CLS <0,1, INP <200 ms, TTFB p75 <800 ms, `npm run check:bundle` (<300 KB gzip global), `npm run check:images`, `npm run typecheck`, `npm run lint`, `npm run build`. | `forge-qualis` + `forge-infra` |
| **Cobertura** | ≥80 % en lógica nueva de `lib/catalog-plp.ts` y `lib/analytics-events.ts`; **sin descenso de cobertura global**; `forge-sentinel` aprueba F3 (analytics/consentimiento). | CI + `forge-reviewer` |

---

## 8. Rollout y rollback

**Liberación gradual (sin flag de usuario; el mecanismo es por fases + `STORE_INDEXABLE`):**

1. **Pre-flight (T0):** CI en verde incluyendo los 2 fallos E2E conocidos resueltos; snapshot de BD (aunque F1–F3 no escriben); revisión `forge-reviewer`; `forge-sentinel` en F3.
2. **F1 — Base navegable:** desplegar `/catalogo` y conectar `/buscar`, `/piel`, `/cabello`, `/marcas` con `STORE_INDEXABLE=false` (el header global `X-Robots-Tag: noindex, nofollow` de `next.config.ts:58-60` contiene cualquier riesgo SEO). Verificar p95, ≤7 queries y LCP en preview.
3. **F2 — Facetas + móvil:** activar rail, conteos, chips y bottom-sheet; verificar E2E móvil y axe; mantener `noindex` global.
4. **F3 — Merchandising + medición:** bloques editoriales con datos reales, restauración de scroll, `plp_view` + contrato `view_item_list`, `sitemap.ts`. Revisión `forge-sentinel` antes de instrumentar GA4/Consent Mode v2.
5. **Apertura SEO (decisión del Comandante, Q-PLP-4):** solo cuando exista volumen real de productos publicados, activar `STORE_INDEXABLE=true` (un cambio de env, sin rebuild según `next.config.ts:53-56`) y monitorizar 48 h: 5xx, p95 HTML, zero-results rate, canonics en Search Console.
6. **F4 — Datos curados:** tras auditoría de cobertura, activar facetas de marca/categoría y `/lineas/[slug]` (Q-PL-3/Q-PL-5), con expand/contract si hace falta esquema.

**Monitoreo continuo:** 5xx y 400 de `parseCatalogFilters`, p95 HTML, número de queries por request, `plp_view` (con `result_count`, `filters` sin PII), LCP/CLS/INP p75, tasa de clics a PDP y de cero resultados.

**Rollback:**

- **F1–F3:** revert del deploy en Vercel (o `git revert` + redeploy). No hay migraciones, ni escrituras, ni cambios en `lib/admin-guard.ts`: los placeholders y el estado anterior vuelven de inmediato. Si se activó `STORE_INDEXABLE=true` y aparece un problema SEO, volver a `false` es la primera acción (segundos, sin deploy).
- **F4:** seguirá las reglas de expand/contract y `down.sql` de DD-CAT-03 / DD-PROD-LINE-01 con aprobación del Comandante si ya hay datos de negocio.

---

## 9. Métricas de éxito

> Todas son **hipótesis a calibrar** con datos reales; no se reportan resultados garantizados. Fuentes canónicas: `docs/05-scrum/metricas-exito.md` y https://suplex.design/blog/product-listing-page-best-practices (BDR / filter interaction / zero-results rate).

| Métrica | Definición / fórmula | Fuente de datos | Meta / umbral | Responsable |
|---|---|---|---|---|
| **BDR (Browse-to-Detail Rate)** | sesiones con clic a PDP desde PLP ÷ sesiones con PLP vista (`view_item_list`) | GA4 (`select_item` con `source=plp` + `view_item_list`, post-consent); mientras no haya GA4, cruce de logs `plp_view` → `pdp_view` por `requestId` anónimo de sesión | Establecer baseline a los 14 días; revisar tendencia quincenal | `forge-qualis` + PO |
| **Filter interaction rate** | sesiones con ≥1 aplicación de filtro/orden/búsqueda ÷ sesiones con `view_item_list` | GA4 `plp_filter_apply` / `plp_sort_change` / `search`; fallback: `plp_view` con `filters` no vacío | ≥25 % como hipótesis inicial (calibrar) | PO + Frontend |
| **Zero-results rate** | respuestas PLP con `result_count = 0` ÷ total de respuestas PLP | Log estructurado PII-free `plp_view` (`result_count=0`) | <5 %; alerta si >10 % en 24 h (indica facetas desalineadas con los datos) | `forge-qualis` |
| **`view_item_list` coverage** | eventos `view_item_list` válidos ÷ PLP renderizadas con consentimiento | GA4 + `tests/unit/analytics-events.test.ts` | ≥99 %; 0 tags antes del consentimiento | `forge-sentinel` |
| **Cobertura de facetas** | % de productos publicados con `skinTypes`, `usageTypes` y `priceCents` no nulos | `SELECT` de auditoría sobre `products WHERE published AND deletedAt IS NULL` | 100 % antes de habilitar una faceta en F4 (DD-CAT-V2 R12) | Backend + PO |
| **LCP / CLS / INP p75** | Core Web Vitals de las rutas PLP | CrUX + Vercel Speed Insights + GA4 | LCP <2,5 s · CLS <0,1 · INP <200 ms | Frontend + `forge-infra` |
| **p95 HTML y presupuesto de queries** | latencia p95 de PLP y máximo de queries por request | APM / logs estructurados + test de conteo en CI | p95 <800 ms con 800 SKUs · ≤7 queries | Backend + `forge-infra` |
| **Clics PLP → WhatsApp** | `whatsapp_click` originating en PDP alcanzada desde PLP ÷ `view_item_list` | GA4 (`source=plp` propagado por query de orientación no indexable) + PDP `whatsapp_click` | Monitorear junto con BDR; sin promesa de lift | PO + ATLAS |
| **Accesibilidad** | violaciones críticas/serias de axe en PLP desktop y móvil | CI `test:a11y` | 0 | Frontend + `forge-qualis` |

---

## 10. Preguntas abiertas

| # | Pregunta | Quién responde | Impacto si cambia |
|---|---|---|---|
| **Q-PLP-1** | ¿Ruta canónica principal: **`/catalogo`** (recomendada, coherente con `plan-catalogo-f3.md` y la maqueta; `/productos/[slug]` queda reservado a fichas) o `/productos`? | Comandante | Solo rutas y canonical; no cambia el motor ni los componentes |
| **Q-PLP-2** | ¿Qué deben mostrar `/piel` y `/cabello` mientras no haya categorías curadas? Recomendación: **mismo shell sin preset inventado** y copy editorial propio, activando presets reales en F4. | Cliente + Comandante | Si se exige un preset hoy, es necesario curar primero el dato en `products`/`categories` (F4 adelantada) |
| **Q-PLP-3** | ¿Se **oculta `<AddToBagButton />`** en la PLP mediante una prop opcional de `ProductCard`? Recomendación técnica: ocultarlo en descubrimiento (Baymard/Suplex), manteniendo la tarjeta intacta en Home y cross-sell. | Comandante | Extensión mínima adicional a `ProductCard` + actualización de E2E; requiere aprobación visual |
| **Q-PLP-4** | ¿Cuál es el **umbral de productos publicados** para activar `STORE_INDEXABLE=true` y abrir SEO? Recomendación: ≥20 productos reales con galería y `priceCents` válido, o decisión explícita al completar la primera tanda de la carga de 103. | Cliente + Comandante | Define cuándo se libera canonical/indexación; no bloquea F1–F3 |
| **Q-PLP-5** | ¿Orden por defecto: **`newest`** (recomendado hoy, no hay dato de ventas) o «Bestselling» (Suplex)? | Comandante | Cambiar a Bestselling exige una señal real de popularidad (pedidos/WhatsApp) en F4 |
| **Q-PLP-6** | ¿Se autoriza **Meilisearch o Postgres FTS** en F4 y quién cura `skinTypes`, `usageTypes`, `priceCents`, `brandId` y `categoryIds` antes de habilitar esas facetas? | Comandante + Cliente | Define el alcance de F4 y la fecha de activación de filtros de marca/categoría/necesidad |
| **Q-PLP-7** | Confirmación de **Q-PL-3 y Q-PL-5** (`/lineas/[slug]` y fecha de la Fase 2 de líneas) para acoplar `/lineas/[slug]` sin duplicar trabajo. | Comandante | Cambia el calendario de F4, no los contratos de `lib/catalog-filters.ts` |
| **Q-PLP-8** | ¿Cuándo se instrumenta **GA4 + Consent Mode v2** (deuda F3 de DD-CAT-01/02) para que `view_item_list`, `search` y `select_item` tengan fuente real y no solo logs de servidor? | Comandante + `forge-infra` | Determina cuándo las métricas de BDR y filter interaction pasan de hipótesis a datos de producto |

---

## 11. Decisiones del Comandante (26 de diciembre de 2026)

Aprobación condicionada: **F1–F3 quedan Approved y listas para ejecución**; **F4 y la apertura SEO (`STORE_INDEXABLE=true`) quedan gated** a la carga real de catálogo y a las respuestas del cliente.

| Pregunta | Resolución | Tipo |
|---|---|---|
| **Q-PLP-1** | **`/catalogo`** es la ruta canónica principal. `/productos/[slug]` sigue reservado a fichas. | Decisión técnica (Comandante) |
| **Q-PLP-2** | **Sin presets inventados** en `/piel`, `/cabello`, `/marcas` durante F1–F3: mismo shell, copy/SEO propios y `routePreset` vacío. Los presets reales se activan en F4 tras curaduría de datos. | Decisión técnica + honestidad de datos (Comandante) |
| **Q-PLP-3** | **Ocultar `<AddToBagButton />` en la PLP** mediante una prop opcional `showBagButton = true` en `ProductCard` (default `true` conserva Home y cross-sell sin cambio de markup). En descubrimiento no se muestra un botón de compra sin handler. | Decisión técnica/UX (Comandante); actualiza D-PLP-05 y F1.1 |
| **Q-PLP-5** | **`newest`** como orden por defecto hasta que exista una señal real de popularidad. No se etiqueta «Bestselling» sin datos de ventas. | Decisión técnica (Comandante) |
| **Q-PLP-7** | **Namespace `/lineas/[slug]` confirmado** (resuelve Q-PL-3 en sentido afirmativo); la fecha de activación sigue ligada a F4 y a Q-PL-5. | Decisión técnica (Comandante) |
| **Q-PLP-4 / Q-PLP-6 / Q-PLP-8** | **Abiertas al cliente/operación**: umbral de indexación (propuesta: ≥20 productos publicados con galería y `priceCents` válido), responsable de curaduría de atributos y motor de búsqueda para F4, y fecha de GA4 + Consent Mode v2. No bloquean F1–F3. | Dependencia de negocio |
