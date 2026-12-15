# Plan F2 — PDP + tarjeta conectada + botón de WhatsApp (DD-CAT-01)

- **Fecha:** 15-dic-2026
- **Origen:** `design-doc-catalogo-f1.md` (Draft). **Diseño para ejecutar después de aprobar y cerrar F1.**
- **Alcance F2:** página de producto real (`/productos/[slug]`), `ProductCard` alimentada
  desde `products`, botón "Comprar por WhatsApp" con mensaje prefilled, SEO por producto y
  comportamiento de no publicado / agotado. **No incluye** métricas (F3) ni
  búsqueda/listados (F3).
- **Estado:** pendiente de aprobación de F1; las tareas se estiman, no se ejecutan.

## Objetivo

Que un visitante llegue desde la Home o un listado a una ficha con galería, descripción,
modo de uso, ingredientes, precio y un botón que abra WhatsApp con el pedido escrito, y
que el catálogo sea la fuente de verdad de la tarjeta.

## Tareas y dependencias

| ID | Tarea | Depende de | Criterio de aceptación |
|---|---|---|---|
| C2.1 | `lib/product-catalog.ts`: `loadPublishedProductBySlug`, `loadProductsForCards` (batch por slugs), `toProductDto` con galería ordenada. | F1 | Solo devuelve productos `published=true`; galería ordenada 1..N; sin PII. |
| C2.2 | `/productos/[slug]`: `generateMetadata` (SEO título/descripción, OG, `noindex` si no publicado) y página RSC con galería, textos y estados. | C2.1 | `notFound()` si no existe o no está publicado; `robots` correcto; CLS 0; `prefers-reduced-motion`. |
| C2.3 | `ProductCard` conectado: la Home y los listados usan `products` (nombre, marca, precio, disponibilidad) en lugar del JSON crudo. | C2.1 | Home-E2E-20 intacto (la Home sigue sin precios salvo decisión del cliente); tarjeta con `priceLabel` y "Agotado". |
| C2.4 | Botón "Comprar por WhatsApp": `https://wa.me/<whatsapp_number>?text=<mensaje>` con `target="_blank" rel="noopener noreferrer"`, mensaje prefilled determinista (nombre, marca, precio). | C2.1 | Copia aprobada; sin tracker; el número sale de `app_config.whatsapp_number`; si falta, el botón no se renderiza. |
| C2.5 | Estados: no publicado → `notFound()`; agotado → CTA deshabilitado con "Consulta disponibilidad por WhatsApp" (según `DD-CAT-Q8`). | C2.2, C2.4 | E2E de los tres estados. |
| C2.6 | Imágenes de galería: decidir `DD-CAT-Q3` (librería R2 vs locales) y cablear el loader (`isAllowedImageSource` / `next/image`). | C2.2, `DD-CAT-Q3` | `alt` efectivo; dimensiones; `/_next/image` 200. |
| C2.7 | Actualizar `app_config.selections` / admin para que la curaduría use slugs reales y la Home herede precio/disponibilidad. | C2.3 | HOME-E2E-20 y E2E dinámicos en verde. |
| C2.8 | Tests: unitarios (maquetado de ficha, mensaje), integración (ficha por slug), E2E (PDP, CTA, agotado, noindex), a11y. | C2.7 | axe 2.2 AA; 0 violaciones críticas/serias; E2E en verde. |
| C2.9 | Revisión `forge-reviewer` + `forge-sentinel` (copy, WhatsApp, SEO) y CI. | C2.8 | LGTM + OK; CI verde. |

## Fuera de F2

- Métricas/eventos (F3), búsqueda/listados (F3), panel de pedidos (no aplica), checkout.

## Definition of Done de F2

1. Ficha publicable y accesible con galería, precio, disponibilidad y CTA de WhatsApp.
2. `HOME-E2E-20` y storefront en verde; E2E nuevos de PDP/CTA.
3. SEO por producto y `noindex` en borrador.
4. LGTM + OK de sentinel; CI verde; rollback documentado.

## Preguntas que F2 hereda

`DD-CAT-Q2` (¿precio en Home?), `DD-CAT-Q3` (¿R2 o locales?), `DD-CAT-Q5` (¿reutilizar
imagen?), `DD-CAT-Q8` (¿"Agotado" vs "Consulta disponibilidad"?).
