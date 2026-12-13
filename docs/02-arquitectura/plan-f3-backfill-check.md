# Plan F3 — Backfill, control de peso y preflight (DD-MEDIA-01)

- **Fecha:** 11-dic-2026
- **Origen:** `design-doc-media-admin-r2.md` (v1.3) y `plan-f2-admin-ui.md` (F2 cerrada).
- **Alcance F3:** dejar las 16 imágenes actuales en R2, crear el control de peso/duplicados en CI, preparar el preflight de Cloudflare y limpiar el desorden de assets. No incluye el rollout (F4).
- **Reglas:** TypeScript/JS estricto; código/comentarios en inglés; secretos solo en env; no commitear/pushear; no romper tests.

## Tareas y dependencias

| ID | Tarea | Depende de | Criterio de aceptación |
|---|---|---|---|
| B3.1 | `prisma/backfill-home-media.mjs`: sube y sanea los 16 assets (4 héroes + 4 móviles + 6 destacados + logo + OG) con UUIDv5 determinista, upsert de `Media`/`MediaAssignment` e idempotencia | F2 | Reporte por slot; repetir no duplica; no imprime secretos. |
| B3.2 | `scripts/check-images.mjs` + `npm run check:images`: en `db` verifica asignaciones obligatorias y peso por slot; en `local` verifica duplicados/no referenciados; job CI mode-aware (reusa PG efímero + backfill) | B3.1 | Gate requerido en CI; falla con duplicados/slots vacíos. |
| B3.3 | `scripts/preflight-media.mjs`: verifica bucket R2, dominio (`assets.<dominio>` si aplica), Image Resizing, `r2.dev` bloqueado, token mínimo, headers de caché | — | Checklist con evidencia; lo ejecuta el cliente con sus credenciales. |
| B3.4 | `scripts/reconcile-media.mjs`: detecta huérfanos en R2 con el token operativo (`R2_API_TOKEN`, con `ListBucket`) | B3.1 | Reporte de huérfanos; no usa el token de la app. |
| B3.5 | Limpieza de assets: borra duplicados y no referenciados en `public/` y raíz; **conserva** los 10 canónicos, `Imagenes/`, `prototipo/` y el `.zip` | B3.1 | `git grep`/`check:images` sin no referenciados; tests en verde. |
| B3.6 | `.env.example` y documentación de ejecución (backfill/preflight) | B3.1-B3.4 | Variables completas y comandos documentados. |
| B3.7 | Tests de los scripts (backfill idempotente, `check-images`, reconcile) | B3.1-B3.4 | Unit/integración en verde. |

**Desviación declarada (B3.5):** los `hero-1.jpg` … `hero-4.jpg` de la raíz se
conservan. No son un duplicado ni un huérfano: `tests/e2e/home-slide.spec.ts` y
`tests/unit/hero-slides.test.ts` los usan como fuente del fixture que restaura
`public/slides/hero-*.jpg`, y `check-images` los detecta como referenciados por
`isRootFileReferenced`. Borrarlos rompería la suite E2E.

## Prerrequisitos del cliente (para ejecutar, no para construir)

- Cuenta Cloudflare con bucket R2 (modo temporal `r2.dev` si no hay dominio) y token S3 mínimo.
- `TURNSTILE_SECRET_KEY` + `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (el sitio ya está integrado).
- `DATABASE_URL` de staging y producción.
- Opcional: dominio propio (`assets.<dominio>`) e Image Resizing habilitado.

## Ejecución con las credenciales del cliente

Todos los valores viven en el entorno (nunca en el código). Los scripts no
imprimen credenciales.

```bash
# 1) Preflight: checklist con evidencia (bucket, r2.dev, dominio, Image
#    Resizing, token mínimo, headers de caché, CSP). Falla si algo crítico está
#    mal; el admin no se habilita sin este checklist (M8).
export R2_ACCOUNT_ID=<VALUE>
export R2_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
export R2_REGION=auto
export R2_BUCKET=adriana-media-staging
export R2_ACCESS_KEY_ID=<VALUE>
export R2_SECRET_ACCESS_KEY=<VALUE>
export R2_API_TOKEN=<VALUE>              # token operativo (listado), solo scripts
export NEXT_PUBLIC_MEDIA_CDN_HOST=pub-<hash>.r2.dev
export MEDIA_DELIVERY_MODE=origin         # o `resized` cuando exista assets.<dominio>
npm run media:preflight

# 2) Backfill de los 16 assets: sanea con sharp, sube con ChecksumSHA256 y
#    hace upsert idempotente de Media + MediaAssignment. Es repetible.
export DATABASE_URL=postgresql://<staging>
node prisma/backfill-home-media.mjs
#   --dry-run  sanea y reporta sin tocar R2 ni la base de datos

# 3) Gate mode-aware (en local: duplicados/no referenciados; en db: slots y peso)
npm run check:images -- --mode=db
npm run check:images -- --mode=local

# 4) Reconcile de huérfanos (reporte; --delete --yes borra objetos huérfanos)
npm run media:reconcile
npm run media:reconcile -- --delete --yes
```

El job `check-images` de CI aplica las migraciones a un PostgreSQL efímero, ejecuta el
backfill con `BACKFILL_STORAGE=memory` (sin credenciales R2) y corre el gate en ambos
modos. Es un **required check**.

**Nota (M4, R2):** R2/S3 no permite fijar `X-Content-Type-Options` en el objeto.
El preflight verifica `Content-Type`, `Cache-Control` y `Content-Disposition`, y
reporta `nosniff` como `warn` (pendiente) sin hacer fallar el checklist; la
cabecera debe añadirse en el dominio custom o en un Worker.

## Fuera de F3

- Rollout a staging/producción, monitoreo, canario y limpieza final: **F4**.

## Definition of Done de F3

1. Scripts construidos y con tests; `check:images` como required check en CI.
2. Limpieza aplicada sin romper tests ni el fallback local.
3. Preflight documentado y listo para ejecutar con las credenciales del cliente.
4. LGTM de `forge-reviewer` + OK de `forge-sentinel` (si toca secretos/CI).
5. Sin commits ni pushes.

## Cierre

- **Fecha:** 11-dic-2026
- **Estado:** **Cerrada**. `forge-reviewer` → LGTM; `forge-sentinel` → OK.
- Suites: 459 unit · 87 integración · build/bundle · `check:images` (local y db) · E2E admin 22.
- Deuda menor (no bloqueante): sanear en `preflight` las evidencias remotas (`ownership`, `ssl`, `content-type`, `cache-control`, `content-disposition`) con `sanitizeLogValue`.
- Pendiente de F4: ejecutar el preflight y el backfill con las credenciales reales; grant append-only de `admin_audit` + exportación WORM; CDN propio cuando exista dominio.
