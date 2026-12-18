# Design Doc: Tarjeta de producto enriquecida (DD-CAT-03)

- **Estado:** Approved — 17-dic-2026 por `apex-forge` (Comandante).
- **Origen:** DD-CAT-02 (Approved) + revisiones de `forge-frontend` y `forge-marketing`.
- **Alcance:** enriquecer `ProductCard` (carritos de la Home y cross-sell de la PDP) con los datos que ya existen, sin inventarlos.

## 1. Contexto

`ProductCard` muestra hoy imagen, marca, nombre, precio opcional, «Agotado» y «Ver producto». `ProductCardData` (`lib/product-catalog.ts`) **no** incluye beneficios, presentación ni valoraciones, aunque `ProductRow` y `ReviewSummary` sí los tienen. Objetivo: dar más información y camino de compra sin saturar.

## 2. No-objetivos

Carrito, variantes, FAQ, UGC, A/B automático, precio estructurado (sigue `priceLabel`).

## 3. Datos — extensión de `ProductCardData`

| Campo | Tipo | Regla |
|---|---|---|
| `benefit` | `string?` | 1 línea; primer beneficio o `shortDescription` |
| `presentationLabel` | `string?` | `size · skinTypes` (lo que exista) |
| `ratingAverage` | `number?` | solo si `ratingCount >= 3` |
| `ratingCount` | `number` | |
| `badge` | `new` \| `sale` \| `low_stock` \| `out_of_stock` \| `null` | un solo badge |
| `publishedAt` | `string?` | para «Novedad» |
| `compareAtPrice` | `string?` | precio anterior (si existe) |

Sin dato → se omite el bloque. **No se inventa.**

## 4. Modelo (migración nueva)

`Product` gana `ratingAverage Float?`, `ratingCount Int @default(0)`, `compareAtPrice String?`, `stockCount Int?`. Se actualizan al aprobar/rechazar/borrar reseñas y al sembrar. El admin no los edita.

## 5. Cálculo

- `badge`: `out_of_stock` > `sale` (con `compareAtPrice`) > `new` (publicado <30 días) > `low_stock` (`stockCount <= 5`) > `null`.
- `presentationLabel`: `size` + `skinTypes` disponibles.
- El rating se lee de `products` (sin N+1).

## 6. Tarjeta (UI)

- El `<li>` define el ancho; la tarjeta `w-full`.
- Orden: imagen 1:1 → **badge** (absoluto) → marca → nombre (2 líneas) → beneficio (1 línea) → rating (`★ 4,8 (23)`) → precio (+`compareAtPrice` tachado) → presentación → CTA.
- Chip de disponibilidad; agotado con overlay y CTA a ficha.
- Rejilla única (1200 px): 2 col. móvil, 3 tablet, 4 desktop.
- Hover solo `transform + box-shadow`; `prefers-reduced-motion` respetado.
- A11y: **stretched link** (una área de foco), `aria-label` con el nombre, estrellas decorativas + texto.

## 7. CTA

«Ver producto» → ficha (el WhatsApp vive en la ficha). Sin WhatsApp en la tarjeta. Evento `product_card_click`.

## 8. Testing

Unit del mapper/badge/label; integración de loaders; e2e de carrusel y cross-sell; axe AA.

## 9. Rollout / rollback

Cambio visual y de datos; reversible por commit. El precio sigue detrás de `app_config.show_prices_in_home`.

## 10. Decisiones (17-dic-2026)

Precio **sí** en Home; rating **sí** (≥3 y ≥4,0); badges «Novedad»/«Agotado» ya («Oferta»/«Últimas» con los campos nuevos); stretched link **sí**; una sola rejilla.
