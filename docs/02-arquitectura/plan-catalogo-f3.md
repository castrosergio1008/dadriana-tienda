# Plan F3 — Métricas/eventos + búsqueda y listados (DD-CAT-01)

- **Fecha:** 15-dic-2026
- **Origen:** `design-doc-catalogo-f1.md` (Draft). **Diseño para ejecutar después de cerrar F2.**
- **Alcance F3:** instrumentación de eventos de catálogo (GA4 + Consent Mode v2), búsqueda
  (`/buscar`) y listados/PLP (`/piel`, `/cabello`, `/marcas`) sobre `products`. **No
  incluye** checkout ni panel de pedidos.
- **Estado:** pendiente de aprobación de F1 y cierre de F2.

## Objetivo

Medir qué productos generan interés y permitir encontrarlos sin depender de la curaduría
manual, cerrando el ciclo catálogo → ficha → WhatsApp con datos.

## Tareas y dependencias

| ID | Tarea | Depende de | Criterio de aceptación |
|---|---|---|---|
| C3.1 | Modelo de categorías (decidir `Category` mínima + `ProductCategory` o `categoryKey` en `Product`) y `Brand` como entidad (`DD-CAT-Q4`). | F2, `DD-CAT-Q4` | Migración expand/contract; no rompe F1/F2. |
| C3.2 | Admin de categorías/marcas (si aplica) o configuración por producto. | C3.1 | UI usable; tests. |
| C3.3 | Búsqueda `/buscar?q=…`: `ILIKE`/`tsvector` sobre `name`, `brand`, `description`; sin resultados vacíos inventados; paginación. | F2, C3.1 | `GET /buscar` sin XHR; resultado → ficha; 0 inyecciones (consultas parametrizadas). |
| C3.4 | Listados/PLP `/piel`, `/cabello`, `/marcas`: tarjetas conectadas, `generateMetadata`, `noindex` si no hay productos. | C3.3 | Home-E2E-20 intacto; PDP en verde; CLS < 0,1. |
| C3.5 | Eventos: `view_item`, `view_item_list`, `search`, `click_whatsapp` con Consent Mode v2 (ningún tag antes del consentimiento). | C3.4, F2 | Contrato GA4 con fixtures; E2E de consentimiento. |
| C3.6 | Backfill de imágenes de los 6 a `Media`/R2 (`PRODUCT_GALLERY`) y cierre de `DD-CAT-Q3`. | F2 | `check:images` en verde; galerías 100 %. |
| C3.7 | Panel: contador de productos y de eventos (o enlace al dashboard). | C3.5 | Señal con fuente y responsable. |
| C3.8 | Tests: unitarios (búsqueda, categorías), integración, E2E (búsqueda, listado, evento), a11y. | C3.7 | Cobertura sin descenso; axe AA. |
| C3.9 | Revisión `forge-reviewer` + `forge-sentinel` (analytics/consentimiento) y CI. | C3.8 | LGTM + OK; CI verde. |

## Fuera de F3

- Checkout, pagos, inventario, reseñas, POS. Precio estructurado si no llega checkout.

## Definition of Done de F3

1. Búsqueda y listados funcionando sobre `products` publicados.
2. Eventos de catálogo instrumentados y verificables con consentimiento.
3. Galerías de producto completas (R2 o locales, según `DD-CAT-Q3`).
4. LGTM + OK de sentinel; CI verde; métricas con fuente en `metricas-exito.md`.

## Preguntas que F3 hereda

`DD-CAT-Q4` (`Brand` como entidad), `DD-CAT-Q6` (borrado lógico), `DD-CAT-Q3` (R2 vs
locales), `DD-CAT-Q2` (precio en Home).
