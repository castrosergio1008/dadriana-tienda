# Design Doc: PDP breadcrumb removal, shared storefront shell, product image collage, and benefits hover

- **Author:** `forge-architect` (APEX FORGE)
- **Status:** Approved
- **Date:** 2026-12-21
- **Decider:** `apex-forge` (Commander)

## Resumen ejecutivo (ES)

Este cambio resuelve cuatro pedidos de UX en la tienda pública (Next.js 15 App Router, React 19, TS strict, Tailwind v4), sin tocar el admin:

1. **Quitar la miga de pan** de la PDP (`app/productos/[slug]/page.tsx`, `<nav aria-label="Miga de pan">`, líneas 264-288). Se elimina solo ese bloque; `ProductCard` no se toca.
2. **Header + Footer + PromoBar en todas las páginas de tienda.** Hoy solo la Home los renderiza. La decisión recomendada es: crear un layout de route group `app/(storefront)/layout.tsx` que renderice el shell compartido (PromoBar + SiteHeader + espaciador de altura fija + Footer) para las páginas estándar de tienda (`productos/[slug]`, `buscar`, `piel`, `cabello`, `marcas`, `tiendas`, `privacidad`), y **mantener `app/page.tsx` (Home) sin mover** con su composición actual (HomeStage ya integra el header en el chrome y el footer fuera). Esto evita romper la geometría del HomeStage, evita duplicar header/footer, no rompe el test que lee `app/page.tsx` por ruta (`tests/e2e/home-highlights.spec.ts:128`) y aísla al admin (`app/admin/*` queda fuera del grupo). Las URLs no cambian.
3. **Collage de todas las imágenes del producto** en lugar del carrusel (`ProductGallery.tsx`, hoy cliente con `useState`). El collage será un componente server (sin estado) que filtra por `isAllowedImageSource`, renderiza todas las imágenes con `next/image` usando `width/height` intrínsecos, `object-contain` (sin recorte ni deformación) y un grid CSS responsive. Con 1 imagen se muestra una sola pieza centrada (caso real: `suet-free-moisturizer-gel`, 288x288). Con N imágenes se distribuyen en un collage de columnas CSS que preserva el aspect ratio de cada una.
4. **Hover en Beneficios**: elevación/realce CSS-only (`hover` + `focus-within` no aplica; son `<li>` estáticos, así que hover/visual only) con transición suave, deshabilitada bajo `prefers-reduced-motion` (bloque global ya existente en `globals.css:132`). Sin cambio de layout (sin scale que altere flujo; se usa `translateY` + sombra/borde) para evitar CLS.

La implementación aprobada ya fue ejecutada y validada (shell del grupo de rutas, traslado de páginas sin cambio de URL, PDP sin miga de pan, collage server y hover de beneficios), con lint, typecheck, tests unitarios y build en verde. Este doc conserva el diseño y los criterios de aceptación.

---

## 1. Context and problem

### User request

- Remove the breadcrumb on the product presentation page (PDP) without affecting the product card.
- Make the site Header and Footer present on every store page during navigation.
- Replace the current product image carousel with a collage showing all available product images, without deforming them ("keep image size/aspect").
- Add a hover effect to the Benefits section so items "stand out / interact".

### Verified context

- **PDP:** `app/productos/[slug]/page.tsx` (server component, `force-dynamic`). Breadcrumb is `<nav aria-label="Miga de pan">` at lines 264-288 ("Inicio / Productos / {name}"). `ProductCard` (`components/ProductCard.tsx`) does not render a breadcrumb and must remain unchanged.
- **Current shell:** `PromoBar` (`components/PromoBar.tsx`), `SiteHeader` (`components/SiteHeader.tsx`, fixed, `top-[var(--promo-bar-h)]`, uses `HeaderShell` client component for scroll state), `SiteFooter` (`components/SiteFooter.tsx`) are composed only in `app/page.tsx` (Home). `HomeStage` (`components/HomeStage.tsx`, client) receives `chrome={<SiteHeader .../>}` and reserves space with `.home-stage__chrome` (`min-height: calc(73px + var(--promo-bar-h))`). Home renders hero as `<section id="main">` inside `HomeStage` and a `<main id="contenido">` for children.
- **Root layout:** `app/layout.tsx` renders only `<SkipLink />` + `{children}` (no store chrome). It is intentionally static/light (no Postgres) and owns the site-wide metadata/robots.
- **Admin isolation:** `app/admin/(dashboard)/layout.tsx` renders `<AdminShell>{children}</AdminShell>` and must not inherit store header/footer.
- **Store pages lacking chrome:** `app/buscar/page.tsx`, `app/piel/page.tsx`, `app/cabello/page.tsx`, `app/marcas/page.tsx`, `app/tiendas/page.tsx`, `app/privacidad/page.tsx`, `app/productos/[slug]/page.tsx`. All render their own `<main id="main" tabIndex={-1}>`.
- **Gallery:** `app/productos/[slug]/ProductGallery.tsx` is a client component (`'use client'`) using `useState`/`useCallback` for active index, renders one active image (`fill`, `object-cover`, fixed `aspect-[4/5]`) plus thumbnail buttons. It filters sources with `isAllowedImageSource`.
- **Data shape:** `GalleryItemDto` (`lib/admin-api.ts:77-86`) = `{ mediaId, url, position, alt, mimeType, width, height, bytes }`.
- **Real data case:** product `suet-free-moisturizer-gel` ("Suet Free Moisturizer Gel") has exactly 1 image (288x288 PNG, alt "Moisterizer Gel verde"). The collage must degrade gracefully for 1 image and scale for N.
- **Benefits:** PDP lines 362-384 render `<ul className="grid gap-2 sm:grid-cols-2">` with `<li>` cards (`rounded-card border border-surface-alt bg-white p-4 text-sm text-ink shadow-soft`). No hover today.
- **A11y/motion:** global `prefers-reduced-motion: reduce` block in `app/globals.css:132` disables animation/transition and neutralizes specific transform hover utilities. Any new hover effect must be CSS-first and compatible with this.
- **Tests:** `tests/e2e/home-highlights.spec.ts:128` reads `app/page.tsx` source by path and asserts component ordering (`PrototypeHighlights`, `EditorialBanner`, `CategoryCards`, `SectionFrame`). `tests/e2e/home-header-layout.spec.ts` and `tests/e2e/home-promo-bar.spec.ts` assert Home stage geometry (`.home-stage__chrome`, `section.hero`, promo bar above fixed header). No existing tests reference `ProductGallery`, breadcrumb, or PDP benefits.

## 2. Non-goals

- No redesign of the Home hero/stage, no changes to `HomeStage` behavior.
- No changes to admin routes, `AdminShell`, or admin API.
- No new product data fields, no DB migration, no changes to image upload/processing.
- No new carousel/lightbox/zoom library; no JS animation library.
- No change to `ProductCard` markup/behavior.
- No change to SEO metadata, JSON-LD, WhatsApp CTA, reviews, or cross-sell logic.
- No refactor of static page content beyond the shell wrapper needed for consistent chrome.
- No "related products" or catalog behavior changes.

## 3. Requirements

### Functional
- FR-1: PDP renders no breadcrumb nav (`aria-label="Miga de pan"` absent). Product name, brand, price, CTA, details, benefits, description, reviews, cross-sell remain.
- FR-2: Store pages `/`, `/productos/[slug]`, `/buscar`, `/piel`, `/cabello`, `/marcas`, `/tiendas`, `/privacidad` all display PromoBar + SiteHeader + SiteFooter.
- FR-3: `/admin/*` pages display only the admin shell (no store PromoBar/Header/Footer).
- FR-4: PDP gallery shows all product images in a collage (no single-image carousel, no thumbnails, no prev/next state). Every image keeps its intrinsic aspect ratio (no crop, no deformation).
- FR-5: Gallery degrades to a single-image layout when only 1 image exists; shows nothing when 0 allowed images exist (current behavior preserved).
- FR-6: Benefits list items have a visible hover/focus-relevant interaction that makes them stand out.

### Non-functional
- NFR-A11Y: Preserve landmarks and skip link. Exactly one `main` landmark per page (existing pattern). Gallery images keep meaningful alt (`item.alt?.trim() || productName`). Decorative icon remains `aria-hidden`. Hover effect must not rely on color alone; it must keep contrast. Respect `prefers-reduced-motion: reduce` (no motion/transition when reduced).
- NFR-PERF/CLS: Gallery images declare intrinsic size (`width`/`height`) to prevent CLS. First gallery image is `priority` (LCP candidate on PDP). No new client JS for the gallery if it becomes server-rendered.
- NFR-SEC: Gallery continues to filter URLs through `isAllowedImageSource` (single allowlist authority). No open image proxy.
- NFR-COMPAT: No raw color values; use existing tokens. CSS-first; no new dependencies. TypeScript strict.
- NFR-MAINT: Minimal migration; no route URL changes; admin isolation by construction.

## 4. Proposed solution

### 4.1 (a) Shared storefront shell — architectural decision

#### Options evaluated

| Option | Description | Pros | Cons | Verdict |
|---|---|---|---|---|
| A. Root layout shell with admin exclusion | Render PromoBar/Header/Footer in `app/layout.tsx` for all routes except admin. | Single place. | App Router root layout cannot exclude a child segment by path; would require hacky pathname detection (not available in server layout) or client wrapper. Root layout is intentionally static/no-DB; Header needs `loadHomeContent()` + `getHomeMedia()` (async/DB-capable). Would force all routes (including admin) under the same layout tree and risks double shell on Home. High coupling/risk. | **Reject** |
| B. Route group `(storefront)` layout for standard store pages + keep Home as-is | Move standard store pages into `app/(storefront)/` with a server layout that renders the store chrome; keep `app/page.tsx` outside the group; keep `app/admin/*` outside. | Structural isolation (admin never inherits). Single shell for the 6+ standard pages. URLs unchanged (route groups don't affect URL). No Home geometry breakage. No breakage of `tests/e2e/home-highlights.spec.ts` (reads `app/page.tsx` path, which stays). Server layout can load data. | File moves for 7 page files (no logic change). Two compositions exist (Home special, group layout standard) — but both use the same components and Home is *already* correct. Small data-loading duplication (layout loads content/media; Home already does). | **RECOMMEND** |
| C. `StorefrontShell` component used per page | Create a component and manually wrap each store page. | No file moves. Very explicit. | Easy to forget on future pages; duplicates wrapper markup across pages; Home would still be special (cannot be wrapped the same way because its header lives inside `HomeStage` chrome and its landmark structure differs). Does not structurally guarantee "all store pages". | **Reject as primary** (acceptable as internal implementation detail inside option B's layout) |

#### Recommended decision: Option B

**Structure (target):**

```
app/
  layout.tsx                         # unchanged (SkipLink + children, metadata/robots)
  page.tsx                           # HOME - unchanged composition (special stage)
  admin/                             # unchanged, outside storefront group
    (dashboard)/layout.tsx           # AdminShell only
  (storefront)/
    layout.tsx                       # NEW: StorefrontShellLayout (server)
    productos/[slug]/page.tsx        # moved (URL: /productos/[slug])
    productos/[slug]/ProductGallery.tsx
    productos/[slug]/ReviewEmptyCta.tsx
    productos/[slug]/ReviewForm.tsx
    productos/[slug]/WhatsAppOrderCta.tsx
    buscar/page.tsx                  # moved (URL: /buscar)
    piel/page.tsx
    cabello/page.tsx
    marcas/page.tsx
    tiendas/page.tsx
    privacidad/page.tsx
```

Notes:
- Route groups `(name)` do not affect the URL path. `/productos/[slug]` remains identical.
- `app/page.tsx` stays at root so `tests/e2e/home-highlights.spec.ts` (which reads `app/page.tsx` by path) is unaffected.
- Admin stays under `app/admin`, outside `(storefront)`, so it never renders store chrome.

#### Layout contract (`app/(storefront)/layout.tsx`)

The layout is an async **server component** (no `'use client'`). It:
1. Loads store chrome data in parallel: `loadHomeContent()` and `getHomeMedia()` (same sources Home already uses; both handle DB/local fallback per existing runtime rules).
2. Renders:
   - `<PromoBar />`
   - `<SiteHeader navigation={content.navigation} whatsappUrl={content.whatsappUrl} logo={media.logo} />`
   - a **main-offset spacer** that reserves the fixed chrome height so page content is not hidden under the fixed promo+header.
   - `{children}` (the page, which keeps owning its own `<main id="main" ...>`)
   - `<SiteFooter navigation={content.navigation} socials={content.socials} legalLinks={content.legalLinks} logo={media.logo} />`

#### Spacer / fixed-header offset (critical)

`PromoBar` is `fixed top-0 z-[60] min-h-[var(--promo-bar-h)]` (44px token). `HeaderShell` is `fixed top-[var(--promo-bar-h)] z-50`. Neither occupies flow space. Home solves this with `.home-stage__chrome { min-height: calc(73px + var(--promo-bar-h)); background-color: var(--color-white); }`.

The storefront layout must reserve the same space. Recommended: render a spacer element using the same class (`home-stage__chrome`) or an equivalent utility `min-h-[calc(73px+var(--promo-bar-h))] bg-white` to keep one visual source of truth. The spacer is `aria-hidden="true"` (pure layout). 

**Impact on page spacing:** standard pages currently start at viewport top with their own `py-10`/`py-16`. After the spacer, content begins below the fixed chrome (correct) and keeps its existing internal padding. This increases top whitespace relative to today's headerless pages, which is the intended/expected result of adding a fixed header. The PDP's `py-10 md:py-14` and static pages' `py-16` remain.

**Skip link:** remains in root `app/layout.tsx` targeting `#main`. Each store page (and Home hero section) continues to provide `id="main"`, so skip-link behavior is preserved with no change.

#### Home compatibility

Home (`app/page.tsx`) stays outside `(storefront)` and keeps its exact current composition: `PromoBar + HomeStage(chrome=SiteHeader) + ... + SiteFooter`. This preserves:
- `.home-stage__chrome` geometry asserted by `home-promo-bar.spec.ts` and `home-header-layout.spec.ts`.
- `section.hero#main` as the skip target inside HomeStage.
- `main#contenido` inside HomeStage for the content slot.
- The source-order assertions in `home-highlights.spec.ts` (reads `app/page.tsx`).

The home-header-layout and home-promo-bar e2e tests are Home-specific and remain valid.

#### Data/loading consideration

The storefront layout will call `loadHomeContent()` and `getHomeMedia()`. This matches Home's existing pattern. Both are cached/DB-aware per existing implementation (`force-dynamic` is already used where needed). The layout should mirror the Home page's dynamic stance: export `dynamic = 'force-dynamic'` and `revalidate = 0` in the storefront layout only if required by `loadHomeContent/getHomeMedia` freshness semantics (Home already declares them; the layout should follow the same contract to avoid stale nav/logo/whatsapp). This is a design constraint for implementation: keep cache behavior consistent with Home.

#### Minimal migration plan (implementation order)

1. Create `app/(storefront)/layout.tsx` with the shell (PromoBar/Header/spacer/Footer) and data loading.
2. Move the 7 standard store page files/directories into `app/(storefront)/` (git mv). No URL changes.
3. Remove the now-redundant breadcrumb block from PDP (separate concern, same PR/commit series as agreed).
4. Run typecheck/tests/build; verify admin routes still render without store chrome.
5. Do NOT move `app/page.tsx`.

Risk control: move files first, confirm routes resolve, then adjust PDP content.

### 4.2 (1) PDP breadcrumb removal

**Decision:** delete the `<nav aria-label="Miga de pan"> ... </nav>` block (lines 264-288) from `app/productos/[slug]/page.tsx`. No replacement.

Rationale:
- User asked to remove it; it is redundant with browser back / header navigation once the shell is present.
- Keeps the PDP top cleaner and gives the gallery/title more prominence.
- `Link` import remains used? Check: after removal, `Link` is still used? Search shows Link used only for breadcrumb in this file. Implementation must remove the unused import if it becomes unused (lint/type hygiene). (Design note; implementation will confirm.)
- `ProductCard` is untouched.

A11y: removing a breadcrumb nav is acceptable; it was a convenience landmark, not the only navigation. The global header provides primary navigation.

### 4.3 (3) Product image collage (replaces carousel)

#### Decision

Replace the carousel with a server-rendered **collage grid** that displays all allowed images, preserving intrinsic aspect ratio and never cropping.

#### Component shape

- **File:** `app/(storefront)/productos/[slug]/ProductGallery.tsx` (moved with PDP).
- **Type:** Server Component (remove `'use client'`, remove `useState`/`useCallback`). The gallery has no interactive state after removing carousel/thumbnails/keyboard navigation.
- **Props (unchanged):** `{ items: readonly GalleryItemDto[]; productName: string }`.
- **Filter:** keep `allowed = items.filter((item) => isAllowedImageSource(item.url))` as the first step. `isAllowedImageSource` is pure and client-safe; it is also safe to call from a server component.
- **Empty:** if `allowed.length === 0`, return `null` (unchanged).

#### Layout (responsive, no crop, no deformation)

Use a CSS grid that adapts to count. Each image is rendered with `next/image` using the DTO's real `width` and `height` so the browser reserves space (CLS = 0) and the intrinsic ratio is known.

Recommended structure:

```
<section aria-label="Galería del producto" className="...">
  <ul className={gridClassByCount} aria-label={`Imágenes de ${productName}`}>
    {allowed.map((item, index) => (
      <li key={item.mediaId} className="...">
        <figure className="...">
          <Image
            src={item.url}
            alt={item.alt?.trim() || productName}
            width={item.width}
            height={item.height}
            sizes={sizesByCount}
            priority={index === 0}
            className="h-auto w-full object-contain"
          />
        </figure>
      </li>
    ))}
  </ul>
</section>
```

Key rules:
- **No `fill` + fixed aspect container** for the collage items (that was the crop mechanism). Use intrinsic `width`/`height` + `h-auto w-full object-contain` so the image scales down to its cell but never crops and never distorts.
- **Preserve "image size"**: cap the rendered box to the image's natural width when the image is small (e.g. 288x288) so it doesn't upscale blurry. Implementation should use `max-w-full` and a container max-width that does not force upscale beyond intrinsic width (`style={{ maxWidth: item.width }}` on the image or its wrapper, combined with `w-full h-auto`). Also center small images within their cell.
- **No distortion:** never set both fixed width and fixed height that conflict with ratio; use `width`/`height` props (intrinsic) and `h-auto`.
- **CLS:** `width`/`height` props provided by DTO => Next/Image reserves aspect ratio. No layout shift.
- **Alt:** `item.alt?.trim() || productName`. For multiple images, same fallback is acceptable (matches current behavior); do not invent index-based alt text that adds noise.
- **LCP:** `priority={index === 0}` on the first image only.
- **`sizes`:** explicit per layout so Next serves an appropriate srcset:
  - 1 image: `(min-width: 1024px) 45vw, 100vw` (matches PDP left column).
  - 2 images: `(min-width: 1024px) 25vw, (min-width: 640px) 45vw, 100vw`.
  - 3+ images: `(min-width: 1024px) 22vw, (min-width: 768px) 30vw, 50vw`.

#### Grid by count (collage behavior)

- **N = 0:** return `null`.
- **N = 1:** single-column container, image centered. Max width constrained by intrinsic width; on small images (288px) it will render at natural size (capped by container). This directly satisfies the reported product case.
- **N = 2:** 2-column grid (`grid-cols-2`), items aligned start/center with gap.
- **N = 3:** 2 columns on mobile, 3 on `sm`/`md` (or 2+1 natural flow) — simple grid, no masonry JS. 
- **N >= 4:** 2 columns mobile, 3 columns desktop (`grid-cols-2 md:grid-cols-3`), natural row flow.

The grid is "collage" in the sense that all images are visible at once (no hidden active state). We deliberately avoid JS masonry to keep it server-rendered, deterministic, and accessible. Row heights will vary by intrinsic ratio, which is acceptable and truthful to the images; `object-contain` + intrinsic sizing ensures no deformation. If a uniform-row look is later desired, it would be a follow-up design (not this scope).

#### Security

`isAllowedImageSource(item.url)` remains mandatory before render. The existing `next/image` loader remains the delivery authority.

#### Removed behavior

- No active-index state, no arrow-key handler, no "1 / N" counter, no thumbnail strip, no `aria-current` toggle.
- No `role="group"` keyboard region needed (no interactive carousel). The section landmark with label is sufficient.

### 4.4 (4) Benefits hover effect

#### Decision

Add a CSS-first hover interaction to each benefit `<li>` in `app/productos/[slug]/page.tsx` (lines 370-381) that makes the card "lift" slightly and strengthen its surface/border/shadow, without layout shift.

#### Implementation design (no code here; spec for implementation)

Add Tailwind/CSS classes on the `<li>`:
- Base (existing): `rounded-card border border-surface-alt bg-white p-4 text-sm text-ink shadow-soft`
- Add: `transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-1 hover:shadow-[0_12px_28px_rgba(18,63,51,0.12)] hover:border-accent/40`
- Optional subtle affordance: keep the existing `◆` accent marker; no text changes.

**Why this is safe:**
- `translateY` does not affect layout flow (no CLS). The element's box size/position in flow remains; only the painted transform moves.
- Shadow/border-color changes do not affect layout.
- The global `prefers-reduced-motion: reduce` block (`globals.css:132-155`) already sets `transition: none !important` and neutralizes `.hover:-translate-y-0\.5:hover { transform: none !important; }`. Implementation must ensure the reduced-motion rule also neutralizes the chosen hover transform. Two compliant options: (a) use the existing `hover:-translate-y-0.5` utility (already neutralized by globals) instead of `-translate-y-1`, OR (b) add the new transform selector to the existing reduced-motion block. Option (a) is preferred because it requires no global CSS change and is already covered. Design recommendation: use `hover:-translate-y-0.5` (or equivalent) that is already covered by the reduced-motion reset.
- No JS, no new dependency.

**Accessibility:**
- Cards are static list items (not links/buttons); hover is a visual enhancement only. No keyboard focus trap/behavior change.
- Contrast remains: text stays `text-ink` on `bg-white`; border becomes slightly more accent-tinted but text contrast unaffected.
- Motion is suppressed for reduced-motion users.

**Non-regression:** no test references benefits markup. The section structure/ARIA (`aria-labelledby="benefits-title"`, `h2`, `ul>li`) remains unchanged.

## 5. Alternatives evaluated

### A1 — Shell: root layout conditional
Rejected (see 4.1). Not idiomatic, cannot detect segment in server root layout cleanly, couples admin.

### A2 — Shell: move Home into `(storefront)` too
Rejected because Home's composition is structurally different (header inside `HomeStage` chrome, hero is `id="main"`, `main#contenido` inside stage). Forcing Home into the standard layout would either duplicate chrome or require invasive HomeStage refactor. Also `tests/e2e/home-highlights.spec.ts` reads `app/page.tsx` by path; moving would break it. Keeping Home at `app/page.tsx` is zero-risk.

### A3 — Gallery: CSS masonry / JS masonry library
Rejected. JS masonry adds dependency and runtime complexity; CSS masonry (`grid-template-rows: masonry`) has insufficient cross-browser support. A responsive CSS grid with intrinsic image sizing is robust, server-renderable, and meets "all images visible, no deformation".

### A4 — Gallery: keep client carousel but add "show all" mode
Rejected. User explicitly asked to substitute the carousel with a collage showing all images. More state, more JS, worse fit.

### A5 — Gallery: `fill` + `object-contain` inside fixed-aspect cells
Considered but not preferred as primary. It would produce uniform boxes but would letterbox images and make small images (288x288) look lost inside large cells; it also conflicts with "keep image size". The intrinsic-size approach respects the real image size.

### A6 — Benefits hover: scale transform
Rejected. `scale` can cause visual overlap/paint artifacts and feels less stable; `translateY` is the established pattern in the codebase (`hover:-translate-y-0.5` is already used and already handled by reduced-motion reset).

## 6. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| R1. Fixed header covers content on standard pages if spacer is missing/wrong | High UX/accessibility | Use the same chrome height token (`calc(73px + var(--promo-bar-h))`) as Home; verify manually at 320/375/768/1440; add/adjust e2e assertion if needed. |
| R2. Double header/footer on Home | High | Keep `app/page.tsx` outside `(storefront)` group; do not add shell there. |
| R3. Admin inherits store shell | High | Admin remains under `app/admin` outside the group; layout isolation by route tree. Verify `/admin/login` and dashboard render no PromoBar/SiteHeader store nav. |
| R4. Route-group file move breaks imports/paths | Medium | Moves are path-preserving for URL; internal relative imports in moved PDP client components stay valid (they move with the folder). Run `tsc --noEmit` and `next build`. |
| R5. `app/page.tsx` path-based test breaks | Medium | Do not move `app/page.tsx`. Confirmed: only `home-highlights.spec.ts` reads it. |
| R6. Small image (288x288) looks too small or gets upscaled blurry | Medium | Cap render to intrinsic width (`max-width: item.width`), center it, use `object-contain`, no forced stretch. Accept natural size as truthful. |
| R7. Many images create long PDP / large LCP | Low-Medium | All images are already published assets; first image gets `priority`, others lazy by default. Grid is simple. No new fetches beyond existing gallery data. |
| R8. `isAllowedImageSource` filters all images | Low | Preserve existing filter; empty result returns `null` as today. |
| R9. Hover effect causes layout shift | Low | Use transform/shadow/border-color only (no size/margin/padding changes). |
| R10. Reduced-motion users see motion | Low | Reuse existing `hover:-translate-y-0.5` utility already neutralized in `globals.css` reduced-motion block, or extend the block. Verify with reduced-motion emulation. |
| R11. Storefront layout data loading fails / slows pages | Medium | Reuse existing resilient loaders (`loadHomeContent`/`getHomeMedia`) which already have fallbacks; keep layout server-side; handle errors the same way Home does (existing pattern). |
| R12. Static pages gain header but their top padding feels excessive | Low | Expected consequence of fixed chrome; spacer is structural. Can be tuned in implementation within token system if visually off, but not a blocker. |

## 7. Testing strategy

### Unit / integration (Vitest)
- **ProductGallery (new/updated tests):** render with 0 items -> `null`; 1 allowed item -> renders one image, no thumbnail buttons, no counter, no arrow controls; N items -> renders N images; filters disallowed URLs; uses `alt` fallback to `productName`; preserves intrinsic width/height attributes. (Server component test via React render / Testing Library as used in repo.)
- **PDP breadcrumb:** unit/render test for PDP (or source-level assertion) confirms no `aria-label="Miga de pan"` / no "Inicio / Productos" breadcrumb nav. Confirm `ProductCard` unchanged (no test change needed).
- **Benefits hover:** source/markup assertion that benefit `<li>` keeps section structure and carries the hover class token (non-fragile: assert class contains `hover:-translate-y` or the agreed utility). Prefer behavior/structure over snapshot.
- **Storefront layout:** if practical, a render test that layout outputs PromoBar/Header/Footer and children; admin layout test confirms no store chrome (may be covered by existing admin tests).

### E2E (Playwright)
- **Home regression (existing, must stay green):** `home-header-layout.spec.ts`, `home-promo-bar.spec.ts`, `home-highlights.spec.ts`, `home.spec.ts`, `home-slide.spec.ts`, `home-brand.spec.ts`. No changes expected.
- **New/updated PDP e2e:** navigate to a product with 1 image -> no breadcrumb, gallery shows image (not carousel controls), header/footer visible. Navigate to product with multiple images (fixture) -> all images visible.
- **Store pages chrome:** for `/buscar`, `/piel`, `/cabello`, `/marcas`, `/tiendas`, `/privacidad` assert PromoBar (`role=region name=Anuncio`), header (`header`), footer (`footer`) present.
- **Admin isolation:** `/admin/login` has no store promo bar / no store nav links header (or specifically absent store chrome markers).
- **A11y smoke:** skip link targets `#main` on PDP/static page; one `main` landmark.

### Manual / verification checklist
- Viewport widths 320, 375, 768, 1024, 1440.
- Reduced-motion emulation: no hover lift animation, no transition.
- Keyboard: skip link works on PDP/static pages.
- 1-image product (`suet-free-moisturizer-gel`) renders centered, not cropped, not blurry-upscaled.
- Product with multiple images shows all.
- Admin login/dashboard unaffected.

### Verification commands (CI parity)
- `npm run lint` (or project lint script)
- `npm run typecheck` (or `tsc --noEmit`)
- `npm run test` / `npm run test:unit` as defined
- `npm run build`
- `npm run test:e2e` (or targeted Playwright specs) as environment allows

Note: confirm exact script names in `package.json` during implementation; do not guess.

## 8. Rollout and rollback

### Rollout
- Single small PR/commit set (but only when user asks to commit). Order: layout + file moves + PDP breadcrumb removal + gallery refactor + benefits hover + tests.
- Deploy as normal Next.js/Vercel build. No feature flag needed (pure UI; no data migration).
- Verify on preview: home, one PDP with 1 image, one PDP with multiple images, one static page, admin login.

### Rollback
- Revert the commit(s). No DB migration, no data shape change, no stored config change.
- Route group move is fully reversible by moving files back.

## 9. Success metrics

- All acceptance criteria pass.
- Existing Home e2e tests pass unchanged.
- Admin pages show no store chrome.
- PDP for `suet-free-moisturizer-gel` shows the single image without crop/deformation.
- No CLS regression on PDP gallery (intrinsic image sizing).
- No new console errors; build/lint/typecheck green.

## 10. Open questions

- **Q1 (resolved by recommendation):** Shell architecture — Option B recommended. Commander confirms.
- **Q2:** Should the storefront layout also export `dynamic = 'force-dynamic'` / `revalidate = 0` like Home, to keep nav/logo/whatsapp fresh? **Recommendation:** yes, mirror Home's data-freshness contract because it uses the same loaders; confirm with existing `loadHomeContent/getHomeMedia` caching behavior.
- **Q3:** For very small images (288px wide), should the collage cell have a minimum visual size or render at intrinsic size? **Recommendation:** render at intrinsic size capped by container (`max-w-full`, no upscale), centered; this honors "mantén el tamaño de las imágenes".
- **Q4:** The PDP `Link` import becomes unused after breadcrumb removal — remove it during implementation (lint). (Minor, not a product decision.)
- **Q5:** Should static pages also get a small content refresh now that they have nav/footer? **Out of scope** (non-goal); shell only.

## 11. Acceptance criteria (numbered)

1. **AC-01 (breadcrumb removed):** `app/productos/[slug]/page.tsx` contains no `<nav aria-label="Miga de pan">` and no "Inicio / Productos" breadcrumb markup. The PDP renders without breadcrumb.
2. **AC-02 (ProductCard untouched):** `components/ProductCard.tsx` has no functional/markup changes related to this work.
3. **AC-03 (store chrome on PDP):** A PDP route (`/productos/[slug]`) renders PromoBar, SiteHeader, and SiteFooter.
4. **AC-04 (store chrome on static pages):** `/buscar`, `/piel`, `/cabello`, `/marcas`, `/tiendas`, `/privacidad` each render PromoBar, SiteHeader, and SiteFooter.
5. **AC-05 (admin isolation):** `/admin/*` routes render no store PromoBar, no store SiteHeader, no store SiteFooter; AdminShell remains intact.
6. **AC-06 (Home unchanged):** Home (`/`) keeps PromoBar, SiteHeader, SiteFooter and existing stage geometry; `home-header-layout.spec.ts`, `home-promo-bar.spec.ts`, `home-highlights.spec.ts` pass without modification.
7. **AC-07 (collage shows all images):** PDP gallery renders all allowed product images at once (no active-image state, no thumbnails, no prev/next controls, no "N / M" counter).
8. **AC-08 (no deformation/crop):** Gallery images render with intrinsic aspect ratio preserved (`object-contain` or equivalent; no `object-cover` crop; no distorted dimensions). Small images are not upscaled beyond intrinsic width.
9. **AC-09 (1-image case):** A product with exactly 1 image (e.g. `suet-free-moisturizer-gel`, 288x288) renders that image correctly, centered, not cropped, not deformed.
10. **AC-10 (0-image case):** A product with 0 allowed images renders no broken gallery (null/empty as today).
11. **AC-11 (security):** Gallery continues to filter sources via `isAllowedImageSource`; disallowed URLs are not rendered.
12. **AC-12 (CLS/perf):** Gallery images have intrinsic `width`/`height`; first image is priority; no layout shift caused by image loading.
13. **AC-13 (benefits hover):** Benefit items have a visible hover interaction (lift/shadow/border emphasis) that does not cause layout shift.
14. **AC-14 (reduced motion):** Under `prefers-reduced-motion: reduce`, benefit hover produces no animated motion/transition (existing global rule respected/covered).
15. **AC-15 (a11y landmarks):** Skip link still targets `#main`; each affected page has one main landmark; gallery has an accessible name; image alts remain meaningful.
16. **AC-16 (quality gates):** `lint`, `typecheck`, unit tests, and `build` pass. Relevant e2e specs pass.
17. **AC-17 (implementation executed, no commit):** The approved design was implemented in the application source and validated with lint, typecheck, unit tests and build; no commit or push was created.
