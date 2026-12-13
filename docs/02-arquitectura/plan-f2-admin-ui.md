# Plan F2 — Panel del admin + cableado en el storefront (DD-MEDIA-01)

- **Fecha:** 11-dic-2026
- **Origen:** `design-doc-media-admin-r2.md` (Approved — 11-dic-2026) y `plan-f1-media-admin.md` (F1 cerrada).
- **Alcance F2:** interfaz del admin (login, galería, asignaciones) y cableado de las imágenes administrables en el Home/storefront. No incluye backfill (F3) ni rollout (F4).
- **Reglas:** TypeScript strict; código/comentarios en inglés; secretos solo en env; no commitear/pushear; no romper tests existentes; auto-prueba antes de dar por terminado.
- **Enmienda vigente:** DD-MEDIA-01 **v1.3** (11-dic-2026). El loader de imágenes es `images.loader: 'default'` + resolve alias a `lib/next-image-loader.ts`, **no** `loader: 'custom'`: Next 15 desactiva el optimizador cuando `loader !== 'default'` y todas las URLs `/_next/image` devuelven `404`.

## Tareas y dependencias

| ID | Tarea | Depende de | Criterio de aceptación |
|---|---|---|---|
| B2.1 | `GET /api/v1/media` (paginación por cursor, filtro por slot, DTO sin `storageKey`) | F1 | Tests de contrato; no expone `storageKey`. |
| B2.2 | `middleware.ts`: protege `/admin/*` (excepto login) y `/api/v1/{media,home,admin}`; verifica cookie de sesión, CSRF y `MEDIA_ADMIN_ENABLED` | F1 | Tests: sin sesión → redirect/401; con sesión → OK; mutación sin `x-admin-request` → 403. |
| B2.3 | `next.config.ts`: `images.loader: 'default'` + resolve alias a `lib/next-image-loader.ts` (enmienda v1.3: Next 15 desactiva el optimizador con `loader: 'custom'`) + `formats` + host CDN permitido; espejo `NEXT_PUBLIC_MEDIA_DELIVERY_MODE`; CSP `img-src 'self' https://${NEXT_PUBLIC_MEDIA_CDN_HOST} data:` (report-only) | F1 | Build OK; `img-src` == host; `/_next/image` responde 200; test del loader. |
| B2.4 | `lib/next-image-loader.ts`: local → optimizador Next; CDN canónico `/media/<uuid>/original.<ext>` → origen (`origin`) o transformación (`resized`) con allowlist exacta | B2.3 | Tests: local, CDN origin, CDN resized, origen no permitido → rechazo; rutas no canónicas (codificadas/travestidas) → rechazo. |
| F2.5 | Cableado storefront: logo (header **y** footer), OG absoluta, `ProductCard` acepta URLs CDN, héroes/destacados leen la fuente vigente (`local`/`db`) | B2.4 | Home idéntica en `local`; en `db` usa URLs CDN; CLS < 0,1. |
| F2.6 | UI `/admin/login`, `/admin` (resumen), `/admin/media` (galería, upload, editar `alt`, eliminar), `/admin/home` (héroes desktop/móvil, logo, OG, destacados; reordenar) | B2.1, B2.2, F2.5 | E2E: login, upload, reemplazar, reordenar, editar `alt`, eliminar; axe 2.2 AA. |
| F2.7 | Tests unit/integración/e2e/a11y de F2 | F2.6 | Cobertura sin caída; E2E en verde. |

## Fuera de F2

- Backfill de 16 assets, corrección de los specs E2E rotos, `check:images`: **F3**.
- Preflight R2/DNS/WAF, rollout, monitoreo y limpieza: **F4**.

## Definition of Done de F2

1. `typecheck`, `lint`, `test:unit`, `test:integration`, `build`, `check:bundle` verdes.
2. UI usable por la clienta: subir, reemplazar, reordenar, editar `alt`, eliminar (con sus validaciones).
3. Home y admin con `alt` correctos y axe 2.2 AA.
4. LGTM de `forge-reviewer` + OK de `forge-sentinel`.
5. Sin commits ni pushes.

## Cierre

- **Fecha:** 11-dic-2026
- **Estado:** **Cerrada**. `forge-reviewer` → LGTM; `forge-sentinel` → OK; `forge-qualis` → DoD cerrable.
- Suites en verde: 370 unit · 83 integración · E2E 111 · smoke 92 · a11y 38 · dynamic 5 · admin 22 · build y bundle.
- Deuda de go-live (F4): grant append-only de `admin_audit`, exportación WORM, preflight R2/DNS/WAF, y el CDN propio cuando exista dominio.
- Prerrequisitos para F3/F4: bucket de R2 (modo temporal `r2.dev` si no hay dominio), `DATABASE_URL` de staging y producción, y secretos (`R2_*`, `TURNSTILE_*`, admin).
