# Plan de ejecución — Catálogo dinámico (PLP) de Adriana Tienda

| Campo | Valor |
|---|---|
| **Autor** | `forge-architect` (Staff Engineer, APEX FORGE) |
| **Estado** | **Approved** para F1–F3 (26-dic-2026, `apex-forge`); F4 y apertura SEO condicionadas a datos reales (DD-PLP-01 §11) |
| **Fecha** | 26 de diciembre de 2026 |
| **Origen** | `design-doc-catalogo-plp.md` (DD-PLP-01), `plan-catalogo-f3.md` (CAT-02), `docs/05-scrum/backlog-inicial.md:232-245`, `docs/03-disenos/maquetas/catalogo.html` |
| **Principio** | Cambios pequeños sobre `trunk`, un commit por tarea, CI en verde antes de la siguiente fase; **nunca «todo a la vez»**; sin tocar `ProductCard` más allá de lo decidido en D-PLP-05 |
| **Precedencia** | `decisiones-comandante.md` > DD-PROD-LINE-01 > DD-CAT-03 > DD-PLP-01 > este plan |

---

## 0. Puerta de entrada y deuda de CI (T0)

Antes del primer PR de PLP, el pipeline debe estar en verde. **Hoy no lo está.**

| ID | Tarea | Depende de | Archivos a tocar | Criterio de aceptación verificable |
|---|---|---|---|---|
| **T0.1** | Resolver los 2 fallos E2E activos en `producto-pdp.spec.ts`: L517 (espera `30 ml · Mixta` en un solo nodo, pero `ProductCard.tsx:226-233` separa `size` y `skinTypeLabel` en dos `<p>`) y L179 (strict-mode `getByText("D'Adriana", { exact: true })` frente al texto del header/aria-label). PR **aislado**, sin funcionalidad nueva. | — | `tests/admin-e2e/producto-pdp.spec.ts:179,517`; solo si el análisis demuestra defecto de producto, `components/ProductCard.tsx:226-233` con aprobación de `forge-reviewer` | `npm run test:e2e:admin` en verde, 0 fallos, sin debilitar aserciones de contenido (se corrige el selector/Expect, no se borra la comprobación) |
| **T0.2** | ✅ **Resuelta:** `apex-forge` aprobó DD-PLP-01 el 26-dic-2026 (§11): `/catalogo` canónica, sin presets inventados, `showBagButton` opcional en `ProductCard`, `newest` por defecto, namespace `/lineas/[slug]` confirmado. | T0.1 | `docs/02-arquitectura/design-doc-catalogo-plp.md:381-405` | Documento congelado en `Approved` para F1–F3; F4 y SEO gated a datos reales |

> **Gate G0:** `typecheck` + `lint` + `test` + `test:e2e:admin` + `test:a11y` verdes. Si T0.1 no pasa, **no se inicia F1** (la Constitución exige CI siempre en verde).

---

## Fases incrementales

```mermaid
flowchart LR
  T0[T0: CI en verde<br/>2 E2E de deuda] --> F1[F1: base navegable<br/>RSC + URL + tarjetas]
  F1 --> F2[F2: facetas + conteos<br/>rail + bottom-sheet + chips]
  F2 --> F3[F3: merchandising real<br/>+ scroll restore + medición + sitemap]
  F3 --> F4[F4: datos curados<br/>marca/categoría + /lineas/slug]
```

Cada fase termina con un PR pequeño, `LGTM` de `forge-reviewer` y, en F3, visto bueno de `forge-sentinel`. Ninguna fase F1–F3 toca `prisma/schema.prisma` ni `lib/admin-guard.ts`.

---

## F1 — Base navegable (URL → tarjetas reales)

**Objetivo:** que `/catalogo` y las cuatro rutas placeholder muestren productos publicados con la tarjeta aprobada, orden y «Cargar más», sin inventar nada.

| ID | Tarea | Depende de | Archivos a tocar | Criterio de aceptación verificable |
|---|---|---|---|---|
| **F1.1** | Exportar los helpers puros `coverImageUrl` y `hoverImageUrl` desde el dominio (hoy privados en `lib/product-catalog.ts:1279,1286`) y añadir a `ProductCard` `priority?: boolean` (default `false`, solo `<Image>` de portada en `components/ProductCard.tsx:141-151`) y `showBagButton?: boolean` (default `true`, decisión Q-PLP-3 para ocultar el botón decorativo en PLP). **Sin otro cambio en el contrato.** | T0.2 | `lib/product-catalog.ts`, `components/ProductCard.tsx`, `tests/unit/product-card.test.ts`, `tests/integration/product-card.integration.test.ts` | Sin props → markup idéntico al actual (Home y cross-sell intactos); con `priority` → `fetchPriority="high"`/`loading="eager"` solo en portada; con `showBagButton={false}` → `<AddToBagButton />` ausente; E2E de Home y PDP en verde |
| **F1.2** | Crear `lib/catalog-plp.ts` (`server-only`) con `loadPlpData`: `loadCatalogPage` + `loadProductGalleries` en lote + `buildProductCardData`, además de los helpers puros `buildPlpHref`, `resolveCanonicalAndRobots` y `buildBreadcrumbJsonLd`/`buildItemListJsonLd`. | F1.1 | `lib/catalog-plp.ts` (nuevo), `tests/unit/catalog-plp.test.ts`, `tests/integration/catalog-plp.integration.test.ts` | Con 3 productos y galerías de 2 imágenes: `items` incluye `image` (`position=1`) y `hoverImage`; `badge`, `rating` y `priceLabel` coinciden con `buildProductCardData`; **≤7 queries** (assert en harness); catálogo vacío devuelve `items: []`, `total: 0`, sin error |
| **F1.3** | Crear el shell RSC compartido `components/catalog/CatalogShell.tsx`: breadcrumb, cabecera con total veraz + «IVA incluido», grid `grid-cols-2 md:grid-cols-3 xl:grid-cols-4`, `ProductCard` con `showPrice` y `priority` en la primera fila, «Cargar más productos» (`<Link scroll={false}>` con `cursor`), `aria-live` y bloque SEO al pie. Estado vacío honesto. | F1.2 | `components/catalog/CatalogShell.tsx` (nuevo) | HTML servidor contiene las tarjetas sin JS; `Cargar más` ausente cuando `nextCursor === null`; primera fila `priority`, resto `loading="lazy"`; empty state no inventa productos; tokens de `sistema-diseno.md` |
| **F1.4** | Conectar `/catalogo` (nuevo) y sustituir los placeholders de `/buscar`, `/piel`, `/cabello`, `/marcas` por `CatalogShell` + `generateMetadata` (canonical base + `robots` + JSON-LD limpio). `/buscar` lee `?q=`; `routePreset` vacío en las rutas de categoría/marcas (D-PLP-10). | F1.3, Q-PLP-1, Q-PLP-2 | `app/(storefront)/catalogo/page.tsx` (nuevo), `app/(storefront)/buscar/page.tsx`, `/piel/page.tsx`, `/cabello/page.tsx`, `/marcas/page.tsx`, `tests/integration/catalog-plp.integration.test.ts` | `GET /catalogo` 200 con productos reales; `GET /buscar?q=<término>` filtra por `name`/`brand`/`slug`; `?line=inexistente` → 0 resultados sin 500; facetada → canonical base + `noindex,follow`; limpia + `STORE_INDEXABLE=true` → `index,follow` + `BreadcrumbList` + `ItemList`; `/buscar` siempre `noindex,follow`; 0 inyección SQL |
| **F1.5** | Selector nativo de orden (`sort`) y E2E + a11y + performance de F1. | F1.4 | `components/catalog/CatalogSort.tsx` (client island mínimo o GET form), `tests/e2e/catalogo-plp.spec.ts` (nuevo) | `sort=price_asc`/`price_desc`/`newest` cambia la URL y el orden; «Cargar más» preserva el orden; axe AA 0 violaciones; LCP <2,5 s en 4G simulada, CLS <0,1 |

**Definition of Done F1:** estantería navegable y compartible, sin API pública nueva, sin migración, ≤7 queries, CI verde, `forge-reviewer` LGTM.

---

## F2 — Facetas, conteos y experiencia móvil

**Objetivo:** cumplir Baymard (conteos, multi-select, chips, recuperación) y la maqueta móvil (bottom-sheet «Aplicar (N)»).

| ID | Tarea | Depende de | Archivos a tocar | Criterio de aceptación verificable |
|---|---|---|---|---|
| **F2.1** | Implementar `loadPlpFacets` en `lib/catalog-plp.ts`: conteos cross-facet (excluye la propia dimensión), guardián de 1000 filas (`countsAvailable: false`), `activeChips` (etiqueta + `href` de remoción) y `zeroResultRecovery` (solo productos reales, etiquetados «No coinciden con tus filtros»). | F1.2 | `lib/catalog-plp.ts`, `tests/unit/catalog-plp.test.ts`, `tests/integration/catalog-plp.integration.test.ts` | Marcar `skin=DRY` + `skin=OILY` suma OR y muestra conteos con `usage`/precio aplicados; opciones con 0 se ocultan salvo la seleccionada; combinación imposible → 0 resultados con chips + «Limpiar filtros» + sugerencias **no** mezcladas con resultados; `≤7 queries` se mantiene |
| **F2.2** | Rail desktop 280px sticky (`<form method="get">`, `fieldset`/`legend`, checkboxes con conteo, rango `minPriceCents`/`maxPriceCents` con conversión COP→centavos, `available`). Ocultar faceta si no tiene datos (D-PLP-06). | F2.1 | `components/catalog/CatalogFilterRail.tsx`, `components/catalog/CatalogChips.tsx`, `components/catalog/CatalogShell.tsx` | Funciona sin JS (GET form); multi-select conserva valores al aplicar otra faceta; chips muestran **todos** los filtros activos (incluido `q`) y cada uno elimina solo su valor; «Limpiar todo» vuelve a ruta base; texto aclara filtro sobre `priceCents` (IVA incluido) |
| **F2.3** | Bottom-sheet móvil con borrador local, CTA sticky «Aplicar (N)», tap targets ≥44 px, cierre con `Escape`, foco confinado y devuelto al disparador, `prefers-reduced-motion` CSS-first. | F2.2 | `components/catalog/CatalogFilterSheet.tsx` (client island), `app/globals.css` si requiere utilidades CSS | En viewport 375px: botón «Filtros (N)» abre sheet; «Aplicar (N)» refleja cambios pendientes y navega a la URL resultante; `Escape` cierra y devuelve foco; 0 elementos interactivos <44 px; axe AA 0 violaciones |
| **F2.4** | E2E de facetas desktop/móvil, conteos y cero resultados; regresión de `parseCatalogFilters`. | F2.3 | `tests/e2e/catalogo-plp.spec.ts`, `tests/unit/catalog-filters.test.ts` | Casos: multi-select, combinación AND, precio invertido → 400 controlado sin stack trace, cero resultados con recuperación, móvil «Aplicar (N)», sin lazy-load de la imagen LCP |

**Definition of Done F2:** descubrimiento guiado completo sin inventar datos; 0 trampas de cero resultados; axe AA; `forge-reviewer` LGTM.

---

## F3 — Merchandising dinámico, scroll y medición

**Objetivo:** que la estantería «llame a la compra» con contenido veraz y que cada interacción sea medible con fuente y consentimiento.

| ID | Tarea | Depende de | Archivos a tocar | Criterio de aceptación verificable |
|---|---|---|---|---|
| **F3.1** | Bloques editoriales generados desde datos reales: «Compra por necesidad» (enlaces `?usage=`/`?skin=` solo para opciones con ≥1 producto), «Explora por línea» (solo líneas activas con productos publicados), bloque SEO de cabecera/pie por ruta. Copy que aclara cierre por WhatsApp en la ficha. | F2.4 | `components/catalog/CatalogEditorial.tsx`, `components/catalog/CatalogShell.tsx` | Ningún enlace apunta a una faceta con 0 productos; no aparecen «Bestseller», «−14 %», «84 productos» ni existencias inventadas; todos los enlaces son URLs limpias y compartibles |
| **F3.2** | Preservación de posición al volver del PDP: client island guarda `scrollY` por `pathname+search` en `sessionStorage` y restaura en vuelta (`popstate`), con respeto a `prefers-reduced-motion` (sin animación). | F3.1 | `components/catalog/CatalogScrollRestore.tsx` (client island), `tests/e2e/catalogo-plp.spec.ts` | E2E: hacer scroll hasta la tarjeta 12, abrir PDP, `page.goBack()` → scroll dentro de ±50 px y mismos ítems cargados |
| **F3.3** | Extender `lib/analytics-events.ts` con contratos puros y sin PII: `view_item_list` (`category`, `filters`, `result_count`), `plp_filter_apply`, `plp_sort_change`, `search` (`term` sin PII, `result_count`, `latency_ms`), `select_item` (`source=plp`); y `trackPlpView` server-log PII-free como fuente de verdad hasta GA4. | F3.2 | `lib/analytics-events.ts`, `tests/unit/analytics-events.test.ts` | Payloads validados y acotados; rechaza `utm_*` y caracteres de control; 0 tags antes de `dataLayer`/Consent Mode v2; `trackPlpView` emite 1 línea JSON por request con `result_count` |
| **F3.4** | Cablear `components/catalog/CatalogAnalytics.tsx` (solo tras consentimiento) y `app/sitemap.ts` (rutas limpias + fichas publicadas solo si `STORE_INDEXABLE=true`). | F3.3, `forge-sentinel` | `components/catalog/CatalogAnalytics.tsx`, `app/sitemap.ts` (nuevo), `tests/integration/catalog-plp.integration.test.ts`, `tests/e2e/catalogo-plp.spec.ts` | Con consentimiento: `view_item_list` exactamente 1 por PLP y `search` en `/buscar`; sin consentimiento: 0 tags; `/sitemap.xml` **no** incluye ninguna URL con `?`, `cursor`, `sort` ni facetas; rollback comprobado por revert |
| **F3.5** | Verificación de métricas y presupuestos: dashboard/consulta de BDR, filter interaction rate, zero-results rate; validación de LCP/CLS/INP, `check:bundle` y `check:images`. | F3.4 | `docs/05-scrum/metricas-exito.md` (sección PLP), reporte `forge-qualis` | Fuentes de las 9 métricas de DD-PLP-01 §9 documentadas con consulta o evento; presupuestos de rendimiento en verde; `forge-sentinel` OK; `forge-qualis` valida |

**Definition of Done F3:** estantería dinámica y medible, sin datos falsos, `noindex` global todavía activo hasta decisión de apertura (Q-PLP-4), `forge-reviewer` LGTM + `forge-sentinel` OK.

---

## F4 — Datos curados, categorías, marcas y líneas (condicionada a datos reales)

**Dependencia dura:** carga real de catálogo (33 líneas / 103 productos en operación) + resolución de Q-PL-3, Q-PL-5, Q-PLP-6. **No iniciar con tablas vacías.**

| ID | Tarea | Depende de | Archivos a tocar | Criterio de aceptación verificable |
|---|---|---|---|---|
| **F4.1** | Auditoría de cobertura de datos publicados (`skinTypes`, `usageTypes`, `priceCents`, `brandId`, `categoryIds`, galerías) y backfill por lotes antes de activar facetas nuevas (DD-CAT-V2 R12). | Carga real + F3 | `scripts/` (auditoría), `docs/02-arquitectura/` (reporte) | 100 % de cobertura en la faceta que se va a activar; 0 facetas publicadas con >5 % de opciones vacías |
| **F4.2** | Extensión compatible de `parseCatalogFilters` + `loadCatalogPage` con `brand`, `category`, `rating` (y `needs`/`hair_type` desde `product_attribute_values` tras contracción M8), manteniendo los parámetros existentes sin cambio de nombre. | F4.1 | `lib/catalog-filters.ts`, `lib/catalog-plp.ts`, `components/catalog/CatalogFilterRail.tsx`, `CatalogFilterSheet.tsx`, tests | Misma URL base y canonics; conteos correctos; preset real de `/piel`, `/cabello` y faceta `/marcas` activada solo si hay datos curados; ≤7 queries o presupuesto revisado y aprobado |
| **F4.3** | Landing `/lineas/[slug]` (DD-PROD-LINE-01 Fase 2, Q-PL-3/Q-PL-5) reutilizando `CatalogShell` con `routePreset: { line: slug }`, banner/descripción/SEO de `product_lines`, `404` para slug inexistente. | F4.1, Q-PL-3, Q-PL-5 | `app/(storefront)/lineas/[slug]/page.tsx` (nuevo), `lib/catalog-plp.ts`, tests | Slug activo → 200 + banner + productos de la línea; slug inexistente/inactivo → 404; canonical `/lineas/[slug]` + `BreadcrumbList`; filtros combinables |
| **F4.4** | Opcional: etiqueta de línea en `ProductCard` (extensión mínima de `ProductCardDisplay`) y decisión Q-PLP-3 sobre `<AddToBagButton />`; evaluar orden «Bestselling» (Q-PLP-5) y Meilisearch/FTS (Q-PLP-6). | F4.2, decisiones del Comandante | `components/ProductCard.tsx`, `lib/product-catalog.ts`, tests | Solo tras aprobación explícita; E2E Home/PDP/PLP en verde; sin regresión de contrato |
| **F4.5** | Apertura SEO: `STORE_INDEXABLE=true` tras Q-PLP-4, con revisión de Search Console a 48 h. | F4.2, Q-PLP-4 | Variable de entorno (sin código), `app/sitemap.ts` | 0 URLs facetadas/cursor indexadas; canonics correctos; 5xx y p95 en umbral |

---

## Gate de CI (obligatorio en cada PR de F1–F4)

| Orden | Comando / revisión | Umbral | Responsable |
|---|---|---|---|
| 1 | `npm run typecheck` | 0 errores, TypeScript strict, sin `any` nuevo | `forge-reviewer` |
| 2 | `npm run lint` | 0 errores / 0 warnings nuevos | `forge-reviewer` |
| 3 | `npm test` (unit + integración) | 0 fallos; cobertura global sin descenso >2 pts y ≥80 % en código nuevo; assert ≤7 queries en PLP | `forge-qualis` |
| 4 | `npm run build` | build limpio; rutas `force-dynamic` según contrato | `forge-infra` |
| 5 | `npm run check:bundle` y `npm run check:images` | <300 KB gzip global; imágenes dentro del presupuesto | `forge-infra` |
| 6 | `npm run test:e2e` (incl. F1/F2/F3) + `npm run test:e2e:admin` | 0 fallos — **incluye T0.1 (`producto-pdp.spec.ts:179,517`)** | `forge-qualis` |
| 7 | `npm run test:a11y` | 0 violaciones críticas/serias (axe WCAG 2.2 AA) | `forge-qualis` |
| 8 | `prisma migrate diff` (solo F4 si hay migración) | sin divergencia | `forge-infra` |
| 9 | `forge-reviewer` LGTM + `forge-sentinel` OK en F3 (analytics/consentimiento) y en cualquier cambio de superficie pública | LGTM + OK registrados | `apex-forge` |

---

## Trazabilidad con artefactos previos

| Documento / historia | Cómo se cierra en este plan |
|---|---|
| `backlog-inicial.md:232-245` **CAT-02** | URLs limpias/compartibles (F1/F2), canonical/breadcrumb/sitemap/JSON-LD sin páginas infinitas indexables (F1/F3), bottom-sheet con «Aplicar (N)» y orden nativo (F2). **Desviación documentada:** Meilisearch con fallback FTS se difiere a F4 (Q-PLP-6, DD-PLP-01 §5.4); las facetas de marca/necesidad/tipo de cabello/tono dependen de datos curados (F4.1/F4.2). |
| `plan-catalogo-f3.md` **C3.3 / C3.4 / C3.5 / C3.8 / C3.9** | `/buscar?q=` (F1.4), PLPs conectadas (F1.4), eventos con Consent Mode v2 (F3.3/F3.4), tests y LGTM/sentinel (gate de CI). C3.1/C3.2 (categorías/marcas) se abordan en F4.1/F4.2; C3.6 (backfill de imágenes) es prerequisito de F4.1. |
| `design-doc-product-lines.md` **Fase 2** | Contrato `?line=` ya existente consumido en F1.2/F2.1; `/lineas/[slug]` y etiqueta de línea diferidos a F4.3/F4.4 tras Q-PL-3/Q-PL-5. |
| `docs/05-scrum/metricas-exito.md:143-159` | `view_item_list`, `select_item`, `search` y `whatsapp_click` contratados en F3.3/F3.4; BDR, filter interaction y zero-results con fuente en DD-PLP-01 §9. |
