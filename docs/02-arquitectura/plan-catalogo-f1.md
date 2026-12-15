# Plan F1 — Catálogo: datos + admin + volcado (DD-CAT-01)

- **Fecha:** 15-dic-2026
- **Origen:** `design-doc-catalogo-f1.md` (Draft — pendiente de aprobación del Comandante).
- **Alcance F1:** entidad `Product`, galería `PRODUCT_GALLERY`, unicidad de
  `MediaAssignment`, API y pantallas de admin, seed idempotente de los 6 y cableado del
  loader de la Home. **No incluye** la PDP ni el botón de WhatsApp (F2) ni métricas ni
  búsqueda/listados (F3).
- **Reglas:** TypeScript strict; código y comentarios en inglés; mensajes a usuario en
  español; secretos solo en variables de entorno; no commitear ni pushear; no romper los
  tests existentes; auto-prueba (typecheck, lint, tests) antes de dar por terminado.
- **Definición de "terminado":** lo de `docs/05-scrum/definicion-terminado.md`, con los
  umbrales de `docs/05-scrum/estrategia-pruebas.md`.

## Tareas y dependencias

| ID | Tarea | Depende de | Criterio de aceptación |
|---|---|---|---|
| C1.1 | Migración `add_product_catalog`: `ALTER TYPE MediaSlot ADD VALUE 'PRODUCT_GALLERY'`; tabla `products`; índices `products_slug_key`, `products_published_available_idx`; unique `media_assignments_scope_slot_refKey_position_key`; índice parcial HOME; `DROP` del unique global. Incluir `down.sql`. | — | `prisma validate`/`generate` OK; la migración no toca columnas de `app_config`; el `down.sql` recrea el unique global; no hay duplicados en HOME. |
| C1.2 | `prisma/schema.prisma`: modelo `Product`, `PRODUCT_GALLERY` en `MediaSlot`, `MediaAssignment @@unique([scope, slot, refKey, position])`. | C1.1 | `prisma format`/`validate` OK; el esquema documenta el índice parcial en un comentario. |
| C1.3 | `lib/media-content.ts`: separar `HOME_SLOTS` (6) de `PRODUCT_SLOTS = ['PRODUCT_GALLERY']`; `parseSlot` acepta la unión; `parsePosition`/`parseRefKey`/`validateRefKeyField` exigen `refKey` para `PRODUCT_GALLERY`; `MEDIA_SLOTS` pasa a ser `HOME_SLOTS` para la UI del admin. | C1.2 | Tests: `PRODUCT_GALLERY` con `refKey` válido OK; sin `refKey` → `INVALID_REF_KEY`; HOME sin cambios. |
| C1.4 | `lib/product-catalog.ts` (nuevo, `server-only`): `parseSlug`, `proposeSlug`, `parseProductPayload`, `toProductDto`, `buildGalleryPayload`, `loadPublishedCatalog`, `resolveSelections`. | C1.3 | Tests unitarios ≥90 %: slug inválido, payload incompleto, galería con duplicados/UUID inválido, resolución con huérfano/no publicado y sin `priceLabel`. |
| C1.5 | `lib/home-content.ts`: `loadHomeContent` resuelve `selections` contra `products` solo si hay slugs; degrada a `selections` vacío con log `catalog_read_failed`; `buildHomeContent` pura intacta. | C1.4 | Test de integración: resuelve productos publicados; omite huérfanos; sin `priceLabel`; sin `DATABASE_URL` → `database_not_configured`. |
| C1.6 | Tipos y códigos de error: `ProductDto`, `GalleryItemDto`, `ProductListResponse`, `ProductGalleryResponse` en `lib/admin-api.ts`; códigos `INVALID_PRODUCT`, `INVALID_SLUG`, `SLUG_CONFLICT`, `SLUG_IMMUTABLE`, `PRODUCT_NOT_FOUND`, `PRODUCT_PUBLISHED`, `INVALID_GALLERY` en `admin-errors.ts` + `ADMIN_ERROR_MESSAGES`. | C1.4 | Tests de `admin-errors`/`admin-api`; mensajes en español. |
| C1.7 | API `GET /api/v1/products` (paginación por cursor, `status`, `q`). | C1.6 | Contrato: `200 {items,nextCursor}`; 401/403/423/429; sin `storageKey`. |
| C1.8 | API `POST /api/v1/products` (slug opcional propuesto; `SLUG_CONFLICT` 409). | C1.7 | Contrato: 201; 422; 409; auditoría `product.create`. |
| C1.9 | API `GET`/`PATCH`/`DELETE /api/v1/products/[id]`: `SLUG_IMMUTABLE` si `published`, `PRODUCT_PUBLISHED` al borrar, reescritura de `refKey` al cambiar slug. | C1.8 | Tests de integración de las tres reglas; transacciones atómicas. |
| C1.10 | API `PUT /api/v1/products/[id]/gallery`: reemplazo completo atómico, positions 1..N, `alt` por ítem. | C1.9 | Contrato: 200 con galería; 422 `INVALID_GALLERY`; 404; auditoría `product.gallery.save`. |
| C1.11 | `middleware.ts` + `lib/admin-guard.ts`: proteger `/api/v1/products` y `/admin/products`; tests de guard. | C1.10 | Sin sesión → redirect/401; mutación sin `x-admin-request` → 403; `MEDIA_ADMIN_ENABLED=false` → 423. |
| C1.12 | Pantalla `/admin/products` (lista: buscador, filtro por estado, publicar/despublicar, eliminar con confirmación, crear). | C1.11 | E2E Playwright: login → lista → crear → publicar → eliminar (borrador) / bloquear (publicado). |
| C1.13 | Pantalla `/admin/products/[id]` (formulario de textos, precio, available, published, SEO, galería con reordenar y alt). | C1.12 | E2E: editar, reordenar galería, guardar; slug deshabilitado si `published`; axe 2.2 AA. |
| C1.14 | `AdminShell`: item `Productos`; `AdminSummary`: tarjeta con conteo de productos. | C1.12 | Navegación visible y `aria-current`. |
| C1.15 | Seed `prisma/seed-products.mjs` + `npm run products:seed`: parseo y validación del CSV, mapeo de columnas, `create-if-missing`, `--force`, `--dry-run`, guard de DB, auditoría `product.seed`. | C1.1 | Tests: idempotente (2 ejecuciones = mismos 6), `--force` actualiza, `--dry-run` no escribe, CSV inválido → error claro. |
| C1.16 | Actualizar tests afectados: `tests/unit/home-content.test.ts` (mock `product.findMany`), `tests/integration/home-content.integration.test.ts` (sembrar `products`), `tests/dynamic-e2e/home-dynamic.spec.ts` (sembrar `products`), `tests/unit/media-content.test.ts`, `tests/unit/media-route-utils.test.ts`, `tests/unit/admin-guard.test.ts`, `tests/integration/middleware.integration.test.ts`. | C1.5, C1.11, C1.15 | Suite completa en verde; sin debilitar aserciones; los tests reflejan el nuevo contrato (huérfanos se omiten). |
| C1.17 | `.env.example`: documentar `PRODUCT_SEED_ENV` (opt-in) y el comando `products:seed`; `README`/docs. | C1.15 | Sin secretos; comandos verificables. |
| C1.18 | Pruebas de F1 (unitaria, integración, E2E admin, E2E storefront) y cobertura. | C1.16 | `lib/product-catalog.ts` ≥90 %; `lib/**` ≥70 %; E2E admin y storefront en verde. |
| C1.19 | Revisión `forge-reviewer` + `forge-sentinel` (toca auth/roles/audit) y CI. | C1.18 | LGTM + OK; CI verde; rollback documentado y probado. |

## Fuera de F1

- PDP `/productos/[slug]` (F2), botón de WhatsApp (F2), métricas/eventos (F3),
  búsqueda/listados (F3), imágenes de producto en R2/backfill (F3).
- Precio estructurado, variantes, inventario, reseñas, categorías, `Brand` como entidad.

## Definition of Done de F1

1. `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:integration`,
   `npm run build`, `npm run check:bundle` en verde.
2. CRUD + galería + seed funcionando y con tests; 6 productos volcados.
3. Home: `selections` resueltas contra `products`, sin precios; `HOME-E2E-20` intacto.
4. Cobertura sin descenso; `lib/product-catalog.ts` ≥90 %.
5. LGTM de `forge-reviewer` y OK de `forge-sentinel` (cambio sensible: admin/audit).
6. Migración expand/contract con `down.sql` probado; rollback < 2 min.
7. Sin commits ni pushes.

## Criterios de aceptación de negocio (para el cliente)

- [ ] Los 6 productos aparecen en el panel con sus datos y se pueden editar sin código.
- [ ] Cada producto tiene su galería ordenada con `alt` descriptivo.
- [ ] Publicar/despublicar y marcar availability funciona.
- [ ] No se puede cambiar el slug de un producto publicado.
- [ ] La Home no muestra precios y no se rompe.
