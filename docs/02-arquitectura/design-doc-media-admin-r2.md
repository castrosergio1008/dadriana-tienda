# Design Doc: DD-MEDIA-01 — Admin de imágenes del Home + Cloudflare R2 (v1.3)

- **ID:** DD-MEDIA-01
- **Autor:** `forge-architect` (APEX FORGE)
- **Estado:** **Approved — 11-dic-2026**. Diseño congelado; cualquier cambio exige enmienda o DD nuevo. No autoriza por sí solo commit, push ni despliegue (siguen los gates de construcción).
- **Fecha:** v1.0 11-dic-2026 · v1.1 11-dic-2026 · v1.2 11-dic-2026 · v1.3 11-dic-2026 (enmienda técnica del loader de imágenes)
- **Decisor final:** `apex-forge` (Comandante)
- **Relación:** extiende `design-doc.md` (§7.1 Media: Cloudflare R2 + Image Resizing), `docs/04-datos/modelo-prisma-documental.md` (§Media/ProductMedia), `DESIGN_DOC.md:1765-1798` (`Media`/`ProductMedia`), `docs/07-infra/arquitectura-despliegue.md` (§6 pipeline de imágenes), `docs/06-seguridad/requisitos-seguridad.md` (SEC-001/004/011/017/028), `ADR-005-autenticacion-sesiones.md`, `design-doc-home-20.md`, `design-doc-mvp.md` (§5.2) y `ADR-MVP-002`. No deroga A2 (`noindex` + Deployment Protection), C-HOME-01 (CSP report-only) ni el presupuesto de JS.
- **Idioma:** español (el cliente lo lee). Código, comentarios y mensajes de commit en inglés, según `AGENTS.md`.

## Registro de enmiendas

| Versión | Fecha | Cambios |
|---|---|---|
| v1.0 | 11-dic-2026 | Diseño inicial. |
| v1.1 | 11-dic-2026 | Aplica las decisiones del cliente (OB-1…OB-10) y los cierres de `forge-sentinel`, `forge-qualis`, `forge-infra` y `forge-reviewer`. Arquitectura preservada; cambios en §0.1, §1.3, §3, §4.2-§4.10, §5-§13. |
| v1.2 | 11-dic-2026 | Enmienda menor de cierre: condiciones C1 (Turnstile), C2 (reconciliación con `R2_API_TOKEN`) y C3 (nits de sentinel) + nits de infra y revisor. No reabre el diseño. Ver §13. |
| v1.3 | 11-dic-2026 | **Enmienda técnica del loader de imágenes (defecto de diseño).** Next 15 desactiva el optimizador si `images.loader !== 'default'`; el diseño v1.2 combinaba `loader: 'custom'` con un loader que emitía `/_next/image`, por lo que **todas** las imágenes optimizadas daban `404`. Se mantiene `images.loader: 'default'` y el loader se instala con un resolve alias; se añade el espejo `NEXT_PUBLIC_MEDIA_DELIVERY_MODE` para consistencia SSR/hidratación. Ver §4.5.1, §4.5.2, §5.1, §6 (R-14) y §12. |

**Índice de cierres por hallazgo**

| Hallazgo | Cierre | Sección |
|---|---|---|
| Cliente OB-1…OB-10 | Decisiones aplicadas | §0.1, §11 |
| Sec H1 (10 MB inviable) | Límite 4 MiB + E2E 4,5 MB sin `Content-Length` | §3.2, §4.4.1, §4.4.2, §7 |
| Sec H2 (rate limit) | Cloudflare WAF + contador Postgres + Turnstile + `429`/`Retry-After` | §3.2, §4.6.1, §4.9, §8.3 |
| Sec H3 (revocación) | Tabla `admin_sessions` + revocación servidor | §4.2.2, §4.6.1 |
| Sec H4 (deps) | `sharp` y `@aws-sdk/client-s3` directas y fijadas + fail-closed | §3.2, §4.3.2, §4.4.2, §12 |
| Sec H5 (MFA) | Exención escrita y acotada del Comandante | §0.1, §4.6.1 |
| Sec M1 (Origin) | `Origin`/`Sec-Fetch-Site` en login y mutaciones + test | §4.6.1, §4.9, §7 |
| Sec M2 (cookie) | `__Host-admin_session` | §4.6.1 |
| Sec M3 (caché) | `private, no-store` + bypass Cloudflare | §4.6.1, §8.3 |
| Sec M4 (auditoría) | `AdminAudit` SEC-017 + IP hasheada | §4.2.2, §4.6.1 |
| Sec M5 (KDF) | bcrypt coste 12 (SEC-001) + tope 1000 + antienumeración | §4.6.1 |
| Sec M6 (host) | Una sola variable `NEXT_PUBLIC_MEDIA_CDN_HOST` + test `img-src` | §4.3.2, §4.5.2, §7 |
| Sec M7 (borrado) | Orden DB↔objeto con compensación + `ChecksumSHA256` + `reconcile-media.mjs` | §4.3.3, §4.4.4, §4.4.5, §12 |
| Sec M8 (WAF bloqueo) | Prerrequisito de habilitación del admin | §4.9, §8.1 |
| Sec Lows | AVIF `mif1`/`msf1`, UUID idempotencia, `ADMIN_DEV_BYPASS`, `return_to`, gitleaks, DTO, CORS, R2 sin listado | §4.4.1-§4.4.3, §4.6.1, §4.9, §12 |
| Qualis H1/H2 (specs) | Inventario completo + helper compartido + PR separado | §1.3, §7 |
| Qualis H3 (`check:images`) | Script + job CI mode-aware + required check | §4.5.3, §7, §8.1 |
| Qualis H4 (rollback drill) | Drill real en staging antes del flip | §8.1, §8.4 |
| Qualis H5 (cobertura) | ≥90 % por módulo | §7 |
| Qualis H6/H7 (tests) | Tests auth/CSRF/rate + seguridad de imágenes | §7 |
| Qualis H8-H10 | Baseline lcov, modo local redefinido, gate E2E+axe+check:images | §7, §8.1 |
| Infra (prerrequisitos, variables, costos, preflight, rollback) | §0.1, §4.3, §8, §9, §12 |
| Rev B1/B2 (plan tests) | §7 |
| Rev B3 (logo/OG/ProductCard) | §4.6.2, §4.7.2 |
| Rev M1 (commit) | Atribución `abf647a` | §1.3 |
| Rev M2 (global-setup) | 10 assets | §4.7.3, §7 |
| Rev M3 (4 MB) | §3.2, §4.4 |
| Rev M4 (loader/host) | §4.5.2 |
| Rev M5 (IP/PII) | §4.6.1 |
| Rev M6 (job) | §8.1 |
| Rev M7 (`ProductMedia`) | §4.2.1, §11 |
| Rev M8 (unidades/hashes) | §4.3.4, §4.7.2 |
| Rev N1 (retirada de manifiestos) | Se aclaran como fallback; retirada opcional y diferida | §2 (N-11), §4.7.1, §11 (OP-3) |
| Rev N2 (login SEC-011) | 5/15 min, backoff, Turnstile, `429`/`Retry-After`, respuesta uniforme | §4.6.1 |
| Rev N3 (códigos HTTP) | Tabla unificada 401/403/409/413/415/422/423/429/500 | §4.4.1 |
| Rev N4 (`connect-src`) | Declarado `connect-src 'self'` | §4.5.2 |
| Rev N5 (recuento `prototipo/assets`) | 21 archivos (19 fotos + `logo.jpg` + `portada.jpg`) | §1.2 |
| Rev N6 (índice redundante) | Se evalúa: no se añade `@@index([mediaId])` redundante | §4.2.2 |

---

## 0. Resumen ejecutivo (cliente)

Hoy las imágenes del Home son archivos estáticos que solo se pueden cambiar tocando código y redeployando. Este diseño convierte esas imágenes en **contenido administrable**: la clienta podrá subir, reemplazar, reordenar y describir (`alt`) las imágenes globales del Home (héroes/slides, logo, imagen OG, banners editoriales) y las **6 tarjetas destacadas**, sin tocar código, desde un panel protegido en `/admin`.

La primera iteración **no** construye el catálogo completo (`Product`/`ProductImage`); deja la capa de medios lista para eso sin rehacerla. Incluye la **limpieza conservadora** de assets (duplicados y no referenciados de `public/` y raíz; **no** se tocan `Imagenes/` ni el `.zip`).

Decisiones clave (actualizadas en v1.1):

1. **Modo temporal sin dominio (OB-1):** R2 con endpoint público `r2.dev`, claves UUID no enumerables, originales servidos y optimizados con `next/image` en Vercel. Cuando exista dominio, un flag (`MEDIA_DELIVERY_MODE=resized`) cambia a Image Resizing + `assets.<dominio>` sin cambiar código. Se recomienda registrar el dominio, pero no se da por hecho.
2. **R2 + Cloudflare Image Resizing** para la entrega en modo definitivo; `sharp` solo en la subida (validación, magic bytes, EXIF, metadatos).
3. **Un solo panel admin propio**, con login simple (sin MFA, exención escrita y acotada) + cookie `__Host-` + tabla `admin_sessions` + auditoría SEC-017.
4. **Migración reversible:** la Home sigue leyendo los manifiestos locales hasta que un flag (`HOME_MEDIA_SOURCE=db`, en `AppConfig`) demuestre en staging que la fuente de datos funciona. Rollback de contenido < 2 min sin redeploy.
5. **Límite de subida 4 MiB** (Vercel no soporta 10 MB), rate limiting alineado a SEC-011 (WAF + Turnstile + contador Postgres) y dependencias `sharp`/`@aws-sdk/client-s3` directas y fijadas.
6. **Hallazgo crítico:** la suite E2E está **hoy roja** (espera 5 slides y `hero-1.png`/`hero-5/6.jpg`, pero la app renderiza 4 slides `hero-1..4.jpg`). Este documento lo corrige; no se asume una línea base verde.

Costo estimado honesto: **USD 0/mes** en esta iteración (16 imágenes × 7 anchos = ~112 transformaciones únicas, por debajo de las 5.000 gratis de Cloudflare, y ~3,7 MB de almacenamiento, por debajo de los 10 GB gratis de R2; techo teórico USD 3/mes si se consumieran otros servicios de la cuenta). Escenario de 5.000 imágenes con 7 anchos (`deviceSizes`) → **~35.000 transformaciones únicas → USD 15–16/mes**, y **requiere Images Paid** (el plan Free corta con `9422` en 5.000). La cuota de 5.000 es **por cuenta**. Detalle en §4.3.4.

Esfuerzo estimado: **19–29 días FTE** (1–1.5 ingenieros), **4–6 semanas naturales** con reviews y gates. Detalle en §9.

---

## 0.1 Decisiones del cliente (11-dic-2026) — aplicadas

| ID | Decisión | Aplicación en este documento |
|---|---|---|
| **OB-1** | No hay dominio definitivo. Modo temporal sin dominio + migración automática. | §4.3.1 (modo `origin` con `r2.dev`), §4.5.1 (modo `resized`), §4.5.2 (loader con flag), §8.1 (preflight), §11 (recomendación de registrar dominio). |
| **OB-2** | Login simple (sin MFA) + exención escrita. | §4.6.1 (exención acotada y controles compensatorios). |
| **OB-3** | Backfill de **16 assets**. | §4.7.2. |
| **OB-6** | Limpieza conservadora: duplicados y no referenciados de `public/` y raíz; **no** tocar `Imagenes/` ni el `.zip`; conservar `prototipo/`. | §4.8. |
| **OB-7** | Las selecciones `mas_vendidos`/`mas_referenciados` no entran. | §2 (N-02), §4.6.2. |
| **OB-8** | Desasignar + eliminar solo si no está asignado. | §3.1 (RF-M07), §4.4.5. |
| **OB-9** | No SVG. | §3.2, §4.4.2, §4.9. |
| **OB-10** | AVIF si `sharp` lo soporta. | §4.4.2, §7. |

---

## 1. Contexto y problema

### 1.1 Pedido

El cliente quiere administrar sin deploy:

- Imágenes globales del Home: héroes/slides (desktop y móvil), logo, imagen OG y banners editoriales.
- Las 6 tarjetas destacadas de producto.
- Limpiar el desorden de assets (duplicados, `.zip`, no referenciados, nomenclatura), con la acotación de OB-6.

Decisiones ya tomadas por el cliente (no se reabren salvo hallazgo de riesgo):

| # | Decisión |
|---|---|
| 1 | Admin propio + **Cloudflare R2** + CDN de Cloudflare (no Cloudinary/Sanity/Payload). |
| 2 | Alcance: imágenes globales del Home + 6 tarjetas destacadas. Catálogo completo fuera, pero sin rehacer la capa de medios. |
| 3 | Limpieza de assets incluida, con la acotación conservadora de OB-6. |

### 1.2 Estado verificado (no asumido)

- **Imágenes estáticas versionadas a mano.** No hay `app/admin`, ni `route.ts`, ni `<input type="file">`, ni modelo de productos. `prisma/schema.prisma:12` solo tiene `AppConfig` (key/value JSON).
- **Contenido configurable hoy** = `AppConfig` vía `lib/home-content.ts:294-317`: WhatsApp, redes, tiendas y dos selecciones (`mas_vendidos`, `mas_referenciados`) con productos que solo tienen `slug`, `name`, `availability`, `brand`, `priceLabel` e `image`. `parseImage` (`lib/home-content.ts:204-211`) solo acepta rutas locales (`SAFE_LOCAL_IMAGE_PATH`), sin URLs remotas.
- **Héroes fijos** en `lib/hero-slides.ts:20-25`: 4 slides desktop + 4 móviles, rutas literales `/slides/hero-1..4.jpg` y `/slides/responsive/hero-1..4.jpg`.
- **6 productos destacados fijos** en `lib/prototype-highlights.ts:12-49`: rutas `/products/*.jpg`.
- **Logo** en `components/SiteHeader.tsx:13` (`/brand/logo.png`, `priority`) y en `components/SiteFooter.tsx` (logo con `alt="D'Adriana Tienda"`). **OG** en `app/layout.tsx:41` (`/brand/og-image.png`, ruta relativa; debe volverse absoluta para el modo `db`).
- **`next/image` se usa bien**: `fill` + `sizes` en `ProductCard.tsx:23`; `getImageProps` desktop/móvil en `HomeStage.tsx:108-150`; `priority` solo en el primer slide y el logo. `next.config.ts` no tiene `images.*` y la CSP es `img-src 'self' data:` (`next.config.ts:10-22`). `.env.example` no tiene variables de storage. `scripts/check-bundle.mjs:16` solo mide JS (300 KB global / 150 KB Home).
- **`ProductCard.tsx:17` filtra `product.image?.startsWith('/')`**: en modo `db` los destacados quedarían **sin imagen** si no se adapta. Es un punto de cableado obligatorio (§4.6.2).
- **Desorden real**: ~27 MB / 117 imágenes; ~15 grupos de duplicados byte a byte; `public/slides/` con ~8,4 MB no referenciados (`hero-5.jpg` 2,8 MB, `hero-6.jpg` 2,9 MB, 4 PNG, `hero-01/02/03`); raíz con duplicados (`hero-2/22`, `hero-3/33`, `hero-4/44`, `hero-1.jpg`, `logo.png`, `hero-11.png`); `.zip` de 9,1 MB no versionado; `Imagenes/` con nombres de Facebook/Instagram; `responsive/` duplica `public/slides/responsive/`. `.gitignore:18-20` dice intencionalmente que `docs/`, `prototipo/`, `Imagenes/`, `cotizacion/` y `presentacion/` no se ignoran.
- **`prototipo/assets/` tiene 21 archivos**: 19 fotos de producto `*_n.jpg` + `logo.jpg` + `portada.jpg`. El test `prototype-highlights.test.ts` los lee; `brand-logo.test.ts` lee `logo_dadriana.png`, `public/brand/logo.png` y `app/icon.png`.

### 1.3 Hallazgo: la suite E2E está roja hoy (preexistente)

Ejecutado el 11-dic-2026:

```
npx playwright test tests/e2e/home-slide.spec.ts --grep "HOME-E2E-36" --project=chromium
→ 1 failed
  Expected: 5 imágenes en section[aria-labelledby="hero-title"] img
  Received: 4
```

**Atribución corregida (Rev M1):** el defecto lo originó el commit **`abf647a` (28-nov)**, que dejó los specs con 5 slides mientras el manifiesto tenía 4. `49ffa84` solo dejó **stale un hash** (`hero-4`), no es la causa del desajuste de conteo.

**Inventario completo de puntos que asumen 5 slides / assets inexistentes (Qualis H1/H2):**

| Spec | Líneas | Contenido |
|---|---|---|
| `tests/e2e/home-slide.spec.ts` | 340 | `expect(band.images).toHaveLength(5)` |
| | 366 | bucle `[2,3,4,5,1]` |
| | 549 | `Ir a la diapositiva 2 de 5` |
| | 563-567 | lista de nombres `1 de 5 … 5 de 5` |
| | 594 | `name: 'Ir a la diapositiva 1 de 5'` |
| | 678-680 | bucle `[2,3,4,5,1]` + `de 5` |
| | 730 | `de 5` |
| | 831-835 | preloads `hero-1.png`, `hero-2.png`, `hero-3.png`, `hero-5.jpg`, `hero-6.jpg` |
| | 847 | `/_next/image?url=%2Fslides%2Fhero-1.png` |
| | 958 | `de 5` |
| | 1035-1039 | lista de nombres `1 de 5 … 5 de 5` |
| | 1047 | `de 5` |
| | 1123 | `Ir a la diapositiva 1 de 5` |
| | 1130-1131 | bucle `[2,3,4,5,1]` + `de 5` |
| | 1162-1164 | mapeo `hero-5.jpg`/`hero-6.jpg`, `sourceCap` |
| | 1214 | `Ir a la diapositiva 4 de 5` |
| | 1282 | `Ir a la diapositiva 1 de 5` |
| `tests/e2e/home-brand.spec.ts` | 96-98 | bucle `[2,3,4,5,1]` + `de 5` |
| `tests/e2e/home.spec.ts` | 118-133 | **ya alineado**: “four local slides”, `hero-[1-4]`; se añade al inventario como referencia. |
| `tests/e2e/home-header-layout.spec.ts` | — | no asume conteo de slides; se añade al inventario. |
| `tests/unit/brand-logo.test.ts` | 30-35 | fija `logo_dadriana.png`, `public/brand/logo.png`, `app/icon.png`; es sensible a la limpieza. |
| `tests/global-setup.ts` | 9 | calienta 5 assets que la app no usa; debe calentar **10** (4 desktop + 4 móviles + logo + OG). |

**Plan (Qualis H1/H2):** extraer el conteo y los nombres a un **helper compartido** derivado del manifiesto (`tests/helpers/home-media-fixture.ts`), en lugar de hardcodear `5` en cada spec. Corregir **todo** el spec, no una aserción. La corrección del defecto preexistente se separa en un **PR propio** (`fix(tests): align hero specs to the 4-slide manifest`) antes del PR de la feature, para que la migración no enmascare la causa.

**Consecuencia:** no existe una línea base E2E verde. La definición de “terminado” exige E2E verde (§7).

### 1.4 Problema que se resuelve

Sin admin, cambiar una imagen requiere: editar un manifiesto o reemplazar un archivo, hacer commit, PR, review, merge, deploy. Eso es lento, acopla contenido a código y mantiene duplicados. Necesitamos una fuente de contenido administrable, auditable, segura y reversible, que no degrave el rendimiento (Core Web Vitals) ni la accesibilidad.

### 1.5 Objetivos y KPIs medibles

| ID | Objetivo medible | Verificación |
|---|---|---|
| K1 | El cliente reemplaza una imagen del Home **sin deploy ni tocar código**, en ≤ 5 min. | E2E admin + auditoría `home.assignments.save`. |
| K2 | El cliente sube una imagen válida y la ve publicada en ≤ 2 min. | E2E `POST /api/v1/media` + `PUT /api/v1/home/assignments` + recarga. |
| K3 | 100 % de las imágenes del Home y de las 6 tarjetas usan `next/image`, `sizes` y `srcset`; 0 URLs remotas fuera de la allowlist. | E2E `HOME-E2E-38` (extendido) + `check:images`. |
| K4 | 0 imágenes informativas con `alt` vacío; 100 % con `alt` descriptivo. | E2E a11y + revisión admin. |
| K5 | AVIF/WebP negociado; peso por slot dentro del presupuesto de CI. | `check:images` + content-type E2E. |
| K6 | CLS del Home < 0,1 y LCP p75 < 2,5 s en móvil emulado. | E2E `HOME-E2E-36/44` + presupuesto. |
| K7 | 0 fugas de secretos; 0 uploads de SVG/HTML/`.php`; 0 CSRF; 0 `429` sin `Retry-After`. | Tests de validación + `forge-sentinel`. |
| K8 | Rollback del contenido a local < 2 min; rollback de flags de seguridad 2–5 min. | Drill §8.4 + flags. |
| K9 | 0 duplicados byte a byte en `public/`; 0 `.zip` versionado; 0 no referenciados. | `check:images` + limpieza. |
| K10 | El catálogo (`ProductMedia`) puede añadirse sin migrar `Media`. | Revisión del modelo §4.2.1. |
| K11 | 0 errores `9422` de Image Resizing. | Alerta Sev-3 + runbook §8.3. |

---

## 2. No-objetivos

| ID | Fuera de alcance | Motivo |
|---|---|---|
| N-01 | Catálogo completo: `Product`, `ProductVariant`, `ProductImage`, precios, stock, PDP real. | Diferido; no existe. `MediaAssignment.scope=PRODUCT` deja la puerta abierta. |
| N-02 | Editar nombres, marcas, slugs, precios o disponibilidad de las 6 tarjetas. | DD-HOME-20 congeló esos facts; solo imagen y `alt`. Las selecciones `mas_vendidos`/`mas_referenciados` tampoco entran (OB-7). |
| N-03 | CMS de páginas, blog, legales, menús o banners con copy editable. | Solo imágenes globales y 6 tarjetas. |
| N-04 | Auth completo de ADR-005 (JWT access/refresh, RBAC por sede, MFA TOTP, login social, denylist Redis). | No hay panel transaccional ni PII; se propone login simple con exención escrita. |
| N-05 | Versionado de imágenes (historial de reversiones) y papelera. | No pedido; el reemplazo crea clave nueva. |
| N-06 | Escaneo antivirus en worker. | SEC-028 lo marca como opcional; no hay worker. |
| N-07 | Soporte de SVG. | SEC-028 lo prohíbe (OB-9). |
| N-08 | Cambiar el stack de imágenes del storefront ni el diseño aprobado. | Solo cambian las fuentes de `src`. |
| N-09 | CDN distinto de Cloudflare ni storage distinto de R2. | Decisión del cliente. |
| N-10 | Commit, push, despliegue, creación de buckets o compras. | Requiere aprobación y `forge-infra`. |
| N-11 | Retirar los manifiestos locales (`hero-slides.ts`, `prototype-highlights.ts`) en esta iteración. | N-11 (Rev N1): se conservan como **fallback** y como fuente de verdad del modo `local`; su retirada es opcional y se decide tras 30 días de modo `db` estable. |
| N-12 | Promover la CSP a `enforce`. | C-HOME-01 la mantiene report-only; solo se añade el host CDN. |
| N-13 | Tocar `Imagenes/` o el `.zip`. | OB-6: son originales del cliente. |
| N-14 | Implementar MFA. | OB-2: exención escrita; se reevalúa con ADR-005. |
| N-15 | Asumir dominio definitivo. | OB-1: modo temporal con `r2.dev`. |

---

## 3. Requerimientos y restricciones

### 3.1 Funcionales

- **RF-M01** El admin puede subir una imagen (JPEG/PNG/WebP/AVIF) con `alt` opcional.
- **RF-M02** El admin ve una galería de medios con miniatura, `alt`, dimensiones, peso, tipo y asignaciones.
- **RF-M03** El admin puede editar el `alt` de un medio.
- **RF-M04** El admin puede asignar un medio a un slot: héroe desktop, héroe móvil, logo, OG, banner editorial, destacado (1–6).
- **RF-M05** El admin puede reordenar héroes y banners y sustituir el medio de un slot sin tocar código.
- **RF-M06** El admin puede retirar un medio de un slot. El medio no se borra de la librería.
- **RF-M07** El admin puede eliminar un medio **solo si no está asignado**; si está asignado, el sistema exige retirarlo antes (OB-8).
- **RF-M08** El Home y las 6 tarjetas leen las imágenes desde la fuente vigente (`local` o `db`) sin rebuild.
- **RF-M09** El `alt` del slot sobrescribe al del medio; se propaga al `img` y al `link` accesible.
- **RF-M10** Todo cambio de asignación queda auditado (actor, acción, entidad, antes/después, userAgent, IP hasheada).
- **RF-M11** El logo se administra en **header y footer**, y la imagen OG con URL **absoluta** en `app/layout.tsx`.
- **RF-M12** `ProductCard` acepta URLs CDN (no solo `startsWith('/')`).

### 3.2 No funcionales

- **Seguridad (SEC-028):** magic bytes, MIME allowlist, tamaño máximo, resolución mínima/máxima, limpieza de EXIF, nombre UUID, prefijo controlado, `nosniff`, `Content-Disposition`, sin ejecución, sin dominio de usuario.
- **Límites:** archivo ≤ **4 MiB (4.194.304 B)**; lado ≤ 8.000 px; píxeles totales ≤ 24 MP; lado mínimo 200 px; 1 archivo por petición; ≤ 20 subidas/hora por sesión; login **5 intentos / 15 min por IP+cuenta** con backoff exponencial y CAPTCHA tras el 5.º (SEC-011).
- **Rate limiting (SEC-011):** Cloudflare WAF (cuando haya dominio) + contador compartido en Postgres (modo temporal) + Turnstile. Respuesta `429` con `Retry-After`; respuesta uniforme antienumeración.
- **Sesiones (SEC-004):** tabla `admin_sessions` con `jti`, `adminId`, `expiresAt`, `revokedAt`, `userAgent`; logout y rotación revocan en servidor; middleware y handlers la verifican.
- **Dependencias:** `sharp` y `@aws-sdk/client-s3` son **directas y fijadas**; el runtime de Vercel se verifica en CI/staging con un upload real; si `sharp` no puede decodificar, se rechaza (`UNSUPPORTED_TYPE`/`INVALID_FILE`) — fail-closed.
- **Rendimiento:** `check:images` en CI; la lectura no hace cómputo de imagen en la función serverless.
- **Accesibilidad:** `alt` descriptivo en contenido informativo; `alt=""` solo en decorativas (los héroes actuales son decorativos y se mantienen `alt=""`). axe 2.2 AA en Home y admin.
- **Privacidad:** no se sube PII ni datos de clientes; no se guardan nombres de archivo originales; la auditoría no registra datos de clientes. Las imágenes de producto son contenido público.
- **Compatibilidad:** Next.js 15.5.29, React 19, TS strict, Tailwind v4, Prisma 6, Node 20.20.2 (CI). No se evalúa una versión mayor: no se añade tecnología mayor.
- **Caché:** `Cache-Control: private, no-store` en `/admin/*` y `/api/v1/{media,home,admin}`; Cloudflare no debe cachearlas (M3).
- **CSP:** `img-src 'self' https://${NEXT_PUBLIC_MEDIA_CDN_HOST} data:`; `connect-src 'self'` (mutaciones mismo origen). Report-only hoy (N-12).
- **Unidades:** bytes en **MiB** (1 MiB = 1.048.576 B); costos en USD.
- **Costo:** §4.3.4.

---

## 4. Solución propuesta

### 4.1 Arquitectura

```mermaid
flowchart TB
  subgraph CLIENT["Navegador del cliente"]
    ADMIN["Panel /admin (RSC + formas)"]
    STORE["Home /"]
  end

  subgraph EDGE["Cloudflare"]
    CDN["CDN + Image Resizing (modo definitivo)<br/>assets.dominio/cdn-cgi/image/*"]
    WAF["WAF + rate limit + Turnstile"]
  end

  subgraph APP["Vercel · Next.js 15"]
    MW["middleware.ts<br/>sesión admin + CSRF + Origin"]
    RSC["Server Components<br/>loadHomeMedia()"]
    API["Route Handlers<br/>/api/v1/media · /api/v1/home · /api/v1/admin"]
    IMG["next/image<br/>MediaLoader"]
    STORE["Home /"]
  end

  subgraph DATA["Datos y storage"]
    PG[("PostgreSQL<br/>media · media_assignments · admin_sessions · admin_audit")]
    R2[("Cloudflare R2<br/>media/uuid/original.ext")]
  end

  ADMIN -->|mutaciones| MW --> API
  API -->|valida + sanea| SHARP["sharp: magic bytes + EXIF + metadatos"]
  API -->|put/get/delete + ChecksumSHA256| R2
  API -->|transacción| PG
  RSC --> PG
  RSC --> IMG
  STORE --> IMG
  IMG -->|modo resized| WAF --> CDN
  CDN -->|cache miss| R2
  IMG -->|modo temporal| NEXTOPT["next/image optimizer (Vercel)"] --> R2
  STORE -.->|modo local| PUB["public/ (fallback)"]
```

**Principio:** la escritura es rara y la lectura es frecuente. Se sanea una vez (subida) y se sirve muchas (edge u optimizador de Next). El modo `local` sigue existiendo como fallback y como ruta de rollback.

**Dos modos de entrega (OB-1):**

| Modo | Flag | Host | Loader | Ventaja | Desventaja |
|---|---|---|---|---|---|
| **Temporal** | `MEDIA_DELIVERY_MODE=origin` | `https://pub-<hash>.r2.dev` | `/_next/image?url=<orig>&w=&q=` (Next optimiza) | Funciona sin dominio; sin addon. | `r2.dev` tiene rate limit y **sin WAF/caché** (Cloudflare docs); la optimización corre en Vercel. |
| **Definitivo** | `MEDIA_DELIVERY_MODE=resized` | `https://assets.<dominio>` | `https://assets.<dominio>/cdn-cgi/image/width=,quality=,format=auto,onerror=redirect/<key>` | Edge, AVIF/WebP, WAF/caché, costo bajo. | Requiere dominio en Cloudflare. |

El cambio de modo es **solo flag + variable de host**, sin cambiar código. Se recomienda registrar el dominio (§11).

### 4.2 Modelo de datos

#### 4.2.1 Decisión: `Media` + `MediaAssignment`, sin `Product`/`ProductImage` todavía

- **`Media`** es la librería canónica (storageKey, url, mime, width, height, bytes, alt, checksum). Reutiliza los campos de `modelo-prisma-documental.md:694-725`, excepto `blurhash` (no hay placeholder borroso) y las relaciones `productMedia`/`reviewMedia` (no existen esos modelos).
- **`MediaAssignment`** vincula un medio a un slot del Home (o, en el futuro, a un producto) con `position` y `alt`.
- **Referencia del catálogo futuro (Rev M7):** el modelo canónico es **`ProductMedia`** (`docs/04-datos/modelo-prisma-documental.md:712`, `DESIGN_DOC.md:1784`). `product_images` en `design-doc-mvp.md:227` es un esbozo anterior del MVP, superado por el modelo documental. Este documento se alinea con **`ProductMedia`**. Cuando exista `Product`, se añade `ProductMedia` y `MediaAssignment.scope=PRODUCT` puede retirarse o convivir. `Media` no cambia.
- **Se difiere `Product`/`ProductImage`.** No existe catálogo ni consumidor; crear tablas ahora sería esquema especulativo. `forge-reviewer` verifica que no haya que cambiar `Media`.
- **Se mantiene `AppConfig`** para WhatsApp, redes, tiendas y las dos selecciones curadas. Las selecciones no entran (N-02).

#### 4.2.2 Schema Prisma propuesto

```prisma
// Añadir a prisma/schema.prisma. El resto del archivo queda intacto.

enum MediaScope {
  HOME
  PRODUCT // reservado para el catálogo futuro; sin consumidor hoy
}

enum MediaSlot {
  HERO_DESKTOP
  HERO_MOBILE
  LOGO
  OG_IMAGE
  EDITORIAL_BANNER
  HIGHLIGHT
}

model Media {
  id             String   @id @default(uuid()) @db.Uuid
  storageKey     String   @unique @db.VarChar(400) // "media/<uuid>/original.jpg"
  url            String   @db.VarChar(600)         // "https://<host>/media/<uuid>/original.jpg"
  mimeType       String   @db.VarChar(100)         // image/jpeg | image/png | image/webp | image/avif
  width          Int
  height         Int
  bytes          Int
  alt            String?  @db.VarChar(255)
  checksum       String   @db.VarChar(64)          // sha256 hex de los bytes saneados
  idempotencyKey String?  @unique @db.VarChar(36)  // UUID validado; devuelve 200 si se repite
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  assignments    MediaAssignment[]

  @@index([bytes]) // soporta el presupuesto de imágenes
  @@map("media")
}

model MediaAssignment {
  id        String      @id @default(uuid()) @db.Uuid
  mediaId   String      @db.Uuid
  scope     MediaScope  @default(HOME)
  slot      MediaSlot
  refKey    String?     @db.VarChar(200) // slug del destacado, clave del banner
  position  Int         @default(0)
  alt       String?     @db.VarChar(255)  // sobrescribe a Media.alt
  createdAt DateTime    @default(now())
  updatedAt DateTime    @updatedAt

  media     Media       @relation(fields: [mediaId], references: [id], onDelete: Cascade)

  @@unique([scope, slot, position])   // una imagen por posición
  @@unique([mediaId, scope, slot])    // un medio no se repite en el mismo slot (ya indexa mediaId)
  @@index([slot, position])
  @@map("media_assignments")
}

model AdminSession {
  jti        String   @id @db.Uuid
  adminId    String   @db.VarChar(120)
  expiresAt  DateTime
  revokedAt  DateTime?
  userAgent  String?  @db.VarChar(255)
  createdAt  DateTime @default(now())

  @@index([adminId])
  @@map("admin_sessions")
}

model AdminAudit {
  id         String   @id @default(uuid()) @db.Uuid
  actorId    String   @db.VarChar(120)   // "admin" o nombre de usuario
  actorType  String   @db.VarChar(40)    // ADMIN | SYSTEM
  action     String   @db.VarChar(80)    // media.upload, media.delete, home.assignments.save, auth.login...
  entityType String   @db.VarChar(80)    // media, media_assignment, home
  entityId   String?  @db.VarChar(200)
  before     Json?                         // nunca datos de clientes
  after      Json?                         // nunca datos de clientes
  userAgent  String?  @db.VarChar(255)
  ipHash     String?  @db.VarChar(64)     // sha256(ip + salt) truncado; no la IP en claro
  createdAt  DateTime @default(now())

  @@index([entityType, entityId])
  @@index([actorId, createdAt])
  @@map("admin_audit")
}

model RateLimitEvent {
  key       String   @id @db.VarChar(200) // p. ej. "login:<ipHash>:<username>"
  count     Int      @default(0)
  windowEnd DateTime
  updatedAt DateTime @updatedAt

  @@map("rate_limit_events")
}
```

**Reglas de definición:**

- `Media.url` es una **vista materializada** de `https://${host}/${storageKey}`. El loader es la autoridad: usa el **host vigente** + el `pathname` de `src`. Si cambia el host, `scripts/refresh-media-urls.mjs` regenera `url` (M6).
- El `alt` vigente es `assignment.alt ?? media.alt`.
- Héroe desktop/móvil se emparejan por `position` (1–N). El admin edita “slide i” como una unidad; el backend valida que ambas posiciones existan o las crea/retira juntas.
- `LOGO` y `OG_IMAGE` usan `position=0`. `EDITORIAL_BANNER` y `HIGHLIGHT` usan `position` 1–N. `HIGHLIGHT.refKey` es el `slug` del fact estático.
- **Auditoría SEC-017:** `actorId`, `actorType`, `action`, `entityType`, `entityId`, `before`, `after`, `userAgent`, `ipHash`, `createdAt`. Es **append-only** (sin `UPDATE`/`DELETE` para la app; el rol de mantenimiento sí). La IP se hashea con sal y se trunca; si el cliente require la IP en claro, se documenta base legal y retención (M4). Se reformula “sin PII” a **“sin datos de clientes”**: el userAgent y el user-id del admin no son datos de clientes.
- **Índices (Rev N6):** `@@index([bytes])` alimenta `check:images`; `@@unique([mediaId, scope, slot])` ya sirve de índice por `mediaId` (no se añade un `@@index([mediaId])` redundante); `@@index([slot, position])` cubre el listado por slot. No hay índices redundantes.

#### 4.2.3 Migración

- `prisma/migrations/<timestamp>_add_media_admin/migration.sql`, expansión pura (5 tablas nuevas, 0 cambios en `app_config`). Sin `down` destructivo: el `down.sql` documentado elimina las tablas solo si están vacías; si tienen datos, el rollback es forward-fix (§8.4).
- `prisma migrate deploy` en staging y producción. Prohibido `db push` (estrategia-datos.md §1).
- Backfill idempotente en `prisma/backfill-home-media.mjs` (§4.7.2).

### 4.3 Storage R2

#### 4.3.1 Bucket, claves y modos

| Elemento | Valor |
|---|---|
| Buckets | `adriana-media-prod`, `adriana-media-staging`, `adriana-media-dev`. |
| Clave | `media/<uuid>/original.<ext>` (`ext` derivado del MIME validado: `jpg`/`png`/`webp`/`avif`). Nunca nombre de usuario. |
| Modo temporal (OB-1) | Endpoint público `https://pub-<hash>.r2.dev` (ruta = clave, sin nombre de bucket). `r2.dev` es **rate-limited y sin WAF/caché**; es no production. |
| Modo definitivo | Dominio custom `https://assets.<dominio>` (misma ruta). WAF + caché + Image Resizing. |
| URL de origen | `https://${host}/media/<uuid>/original.<ext>` |
| URL de entrega (resized) | `https://assets.<dominio>/cdn-cgi/image/width=<w>,quality=<q>,format=auto,onerror=redirect/media/<uuid>/original.<ext>` |
| Visibilidad | Acceso público **solo** por el host vigente; `r2.dev` se deshabilita en cuanto exista dominio. La raíz del bucket **no lista** objetos (Cloudflare no permite listar). |
| Cabeceras | `Content-Type` del allowlist, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, `Cache-Control: public, max-age=31536000, immutable`. |
| Token S3 | `Object Read/Write` sobre **un solo bucket**; sin `ListBucket`; sin `DeleteBucket`; sin otros buckets. |
| Cifrado de integridad | `PutObject` con `ChecksumSHA256` (base64) y verificación de respuesta; también se registra `checksum` (sha256 hex) en `Media`. |

**Preflight (Infra):** `scripts/preflight-media.mjs` versionado, con checklist de evidencia: DNS, cert, transformaciones on, `r2.dev` off (modo definitivo), token mínimo, caché, bucket como Source, `img-src` correcto. No se habilita el admin sin este preflight (M8).

#### 4.3.2 Variables de entorno (propuesta para `.env.example`)

```dotenv
# --- Media / R2 (nuevo) ---
# Público: el loader y el allowlist lo usan; nunca una clave secreta.
# Preview de Vercel: host del bucket dev (pub-<hash>.r2.dev).
NEXT_PUBLIC_MEDIA_CDN_HOST=<assets.dominio | pub-<hash>.r2.dev>
# Modo de entrega: origin (temporal, r2.dev) | resized (Image Resizing + dominio).
# Default: origin (OB-1). Solo cambia a resized cuando exista dominio en Cloudflare.
MEDIA_DELIVERY_MODE=origin
# Servidor: credenciales S3 de R2 (token mínimo, un solo bucket, sin ListBucket).
R2_ACCOUNT_ID=<VALUE>
R2_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
R2_REGION=auto
R2_BUCKET=<VALUE>
R2_ACCESS_KEY_ID=<VALUE>
R2_SECRET_ACCESS_KEY=<VALUE>
# Solo para scripts/reconcile-media.mjs (token operativo con ListBucket). Nunca la app.
R2_API_TOKEN=<VALUE>

# --- Admin / auth (nuevo) ---
ADMIN_USERNAME=<VALUE>
# Contraseña de admin: mínimo 12 caracteres y no común (C3).
ADMIN_PASSWORD_HASH=<bcrypt-cost-12>
# Sesión de 8 h (C3); secreto de firma.
ADMIN_SESSION_SECRET=<32+ bytes>
# Sal secreta para ipHash (C3). No exponer.
ADMIN_IP_HASH_SALT=<32+ bytes>
# Dev únicamente; ignorado en producción (con test).
ADMIN_DEV_BYPASS=false

# --- Cloudflare Turnstile (C1) ---
NEXT_PUBLIC_TURNSTILE_SITE_KEY=<VALUE>
TURNSTILE_SECRET_KEY=<VALUE>

# --- Flags (nuevo) ---
# Default del contenido; AppConfig.home_media_source puede sobrescribirlo sin redeploy.
HOME_MEDIA_SOURCE=local
MEDIA_ADMIN_ENABLED=false
MEDIA_UPLOAD_ENABLED=false
```

- **Una sola variable de host (M6):** `NEXT_PUBLIC_MEDIA_CDN_HOST`. Se fusionan `MEDIA_CDN_HOST` y `R2_PUBLIC_BASE_URL`. El loader, el allowlist de `parseImage`, el CSP y el backfill usan **la misma** variable.
- `NEXT_PUBLIC_` es seguro: el host es público por naturaleza (el navegador verá las URLs). Ninguna clave secreta lleva `NEXT_PUBLIC_`.
- **Previews de Vercel (Infra):** valores por defecto en el entorno Preview (`MEDIA_DELIVERY_MODE=origin`, `NEXT_PUBLIC_MEDIA_CDN_HOST=pub-<hash>.r2.dev` del bucket dev, `R2_BUCKET=adriana-media-dev`, `MEDIA_ADMIN_ENABLED=false`, `MEDIA_UPLOAD_ENABLED=false`, `HOME_MEDIA_SOURCE=local`, `ADMIN_DEV_BYPASS=false`) para que el build no rompa. No hay secretos reales en Preview.

#### 4.3.3 Permisos, ciclo de vida y borrado

- Token S3 con `Object Read/Write` sobre un solo bucket; sin `ListBucket` ni `ListObjects` (baja R2). El bucket no permite listado público. **Excepción única (C2):** el **token operativo `R2_API_TOKEN`** (más privilegiado, con `ListBucket`) se usa **solo** en `scripts/reconcile-media.mjs`, nunca en la app ni en el backfill de carga.
- **Ciclo de vida:** los originales publicados nunca se borran automáticamente. Retirar de un slot no borra el objeto. Eliminar de la librería (solo si no está asignado) ejecuta el borrado de §4.4.5.
- **Orden de borrado con compensación en ambos sentidos (M7):**
  1. `DELETE /api/v1/media/[id]`: valida sesión + CSRF + Origin; verifica que no haya asignaciones.
  2. **Transacción DB:** marca/elimina `Media` (y sus asignaciones, que no debería haber).
  3. **Objeto:** `DeleteObject`; si falla, reintenta y registra en `admin_audit` + log; el medio queda marcado para `reconcile-media.mjs`.
  4. Si el objeto no existe (`404`), se considera borrado idempotente.
- **`scripts/reconcile-media.mjs` (misma release, M7, C2):** usa el **token operativo `R2_API_TOKEN`** (con `ListBucket`) para listar objetos y compararlos con las filas `Media`; detecta huérfanos (objeto sin fila) y huérfanos de fila (fila sin objeto), y los concilia (borra objetos huérfanos con confirmación; marca filas rotas). También purga `admin_sessions` expiradas y `rate_limit_events` vencidas. Se ejecuta en staging/producción con `forge-infra`. El token de la app **no** tiene `ListBucket`, por lo que esta vía queda confinada al script.

#### 4.3.4 Costo estimado (honesto, con rangos)

Precios de referencia verificados el 11-dic-2026. R2 Standard: USD 0,015/GB-mes (sube a 0,0185 el 01-ene-2027 para nuevas suscripciones; 15-mar-2027 para las existentes). Free: 10 GB-mes, 1 M Class A, 10 M Class B. Egress gratis. Class A USD 4,50/M, Class B USD 0,36/M. Cloudflare Images: **5.000 transformaciones únicas gratis/mes por cuenta**; luego USD 0,50/1.000. `format`/`quality` no cuentan para la unicidad.

| Concepto | Esta iteración (16 imágenes) | Escenario 5.000 imágenes, 7 anchos (`deviceSizes`) |
|---|---|---|
| R2 storage | 0–10 GB gratis → **USD 0** | 25 GB − 10 GB = 15 GB → **USD 0,23–0,28/mes** |
| R2 Class A | 16 → **USD 0** | 5.000 → **USD 0** |
| R2 Class B | < 2 M → **USD 0** | ~5 M → **USD 0** |
| R2 egress | **USD 0** | **USD 0** |
| Image Resizing | 16 × 7 ≈ **112 únicas** → **USD 0** | 5.000 × 7 = **35.000 únicas** → 30.000 por encima de 5.000 → **USD 15/mes** |
| **Total** | **USD 0/mes** (techo teórico USD 3/mes) | **USD 15–16/mes** |

**Consecuencias declaradas (Infra):**

- El escenario de 5.000 imágenes **requiere Images Paid**: el plan Free corta con `9422` al superar 5.000 transformaciones únicas/mes. La cuota de 5.000 es **por cuenta**, no por bucket ni por sitio.
- `docs/07-infra/presupuesto.md` ya lista R2 (USD 3–8/mes). Este documento **no** vuelve a contar R2; añade una línea nueva para “Cloudflare Images transformaciones” (USD 0–15/mes) y elimina cualquier solape. Responsable: `forge-infra`.
- **Alerta `9422`:** Sev-3 + runbook (§8.3). Un pico de `9422` significa que el plan Free se agotó o que Image Resizing está mal configurado.

**Una línea sobre R2 vs alternativas:** R2 gana a S3 porque el egress es gratis y la CDN de Cloudflare está integrada; con S3, el egress (USD ~0,09/GB) dominaría el costo.

### 4.4 Subida (upload)

#### 4.4.1 Contrato

`POST /api/v1/media` — `multipart/form-data`.

| Campo | Tipo | Regla |
|---|---|---|
| `file` | binario | obligatorio; ≤ **4 MiB**; JPEG/PNG/WebP/AVIF. |
| `slot` | string | opcional; uno de `MediaSlot`. |
| `refKey` | string | opcional; slug del destacado o clave del banner. |
| `position` | int | opcional; ≥ 0. |
| `alt` | string | opcional; ≤ 255. |

Cabeceras: cookie `__Host-admin_session`, `x-admin-request: 1`, `Origin` (validada), `Sec-Fetch-Site`, `Idempotency-Key` (**UUID válido**, opcional). `export const runtime = 'nodejs'`, `export const maxDuration = 30`.

**Respuesta 201 (DTO sin `storageKey`, Low):**

```json
{
  "ok": true,
  "data": {
    "id": "uuid",
    "url": "https://<host>/media/uuid/original.jpg",
    "mimeType": "image/jpeg",
    "width": 2880,
    "height": 1100,
    "bytes": 123456,
    "checksum": "sha256…",
    "assignment": { "slot": "HERO_DESKTOP", "position": 1, "refKey": null }
  }
}
```

**Sobre de error:** `{ "ok": false, "error": { "code", "message", "details?" } }`.

| HTTP | `code` | Cuándo |
|---|---|---|
| 401 | `UNAUTHORIZED` | Sin sesión, `jti` revocado/expirado o cookie inválida. |
| 403 | `FORBIDDEN` | CSRF (`Origin`/`Sec-Fetch-Site`/`x-admin-request`). |
| 409 | `IDEMPOTENCY_CONFLICT` | `Idempotency-Key` reusado con un archivo distinto. |
| 409 | `SLOT_CONFLICT` | `position` ya ocupada en ese slot. |
| 413 | `TOO_LARGE` | `Content-Length` o bytes leídos > 4 MiB. |
| 415 | `UNSUPPORTED_TYPE` | MIME o magic bytes fuera del allowlist, o SVG/XML/HTML. |
| 422 | `INVALID_FILE` | Magic bytes válidos pero decodificación fallida. |
| 422 | `INVALID_DIMENSIONS` | Lado < 200 o > 8.000 px, o > 24 MP. |
| 422 | `INVALID_IDEMPOTENCY_KEY` | `Idempotency-Key` ausente cuando es obligatorio o no es un UUID válido. |
| 423 | `ADMIN_DISABLED` | `MEDIA_ADMIN_ENABLED=false`. |
| 423 | `UPLOAD_DISABLED` | `MEDIA_UPLOAD_ENABLED=false`. |
| 429 | `RATE_LIMITED` | Límite de upload o login; **siempre** con `Retry-After`. |
| 500 | `STORAGE_FAILED` / `INTERNAL` | R2/DB. Sin stack, sin rutas, sin claves. |

#### 4.4.2 Validación (SEC-028)

1. **Tamaño:** rechazar si `Content-Length` > 4 MiB; además, leer con un tope de 4 MiB + 1 byte (por si no hay `Content-Length`, H1). E2E con un archivo de **4,5 MB** y sin `Content-Length` → 413.
2. **Magic bytes** (no solo `Content-Type` ni extensión):
   - JPEG: `FF D8 FF`
   - PNG: `89 50 4E 47 0D 0A 1A 0A`
   - WebP: `RIFF` … `WEBP` en offset 8
   - AVIF: `ftypavif`, `ftypavis`, **`ftypmif1`**, **`ftypmsf1`** (Low)
   - **Rechazo explícito de SVG/XML/HTML:** si los primeros 1 KB contienen `<svg`, `<?xml`, `<!DOCTYPE`, rechazar.
3. **MIME allowlist:** `image/jpeg`, `image/png`, `image/webp`, `image/avif`. La extensión se deriva del MIME, nunca del nombre del usuario.
4. **Decodificación con `sharp` (fail-closed, H4):** si `sharp` no puede decodificar, rechazar (`INVALID_FILE`). `limitInputPixels` + timeout. **Si `sharp` no soporta AVIF en el runtime**, rechazar AVIF con `UNSUPPORTED_TYPE` (o transcodificar a WebP si el cliente lo aprueba). Se verifica en CI/staging con un upload real.
5. **Dimensiones:** 200 px ≤ lado ≤ 8.000 px; ≤ 24 MP. Menor que el límite de Cloudflare (12.000 px / 100 MB).
6. **EXIF y normalización:** `sharp(buffer).rotate()` y re-codificación al mismo formato con metadatos desactivados. Se eliminan EXIF, XMP, IPTC, GPS. Salida sRGB.
7. **Escaneo antivirus:** opcional, fuera de alcance (N-06).

#### 4.4.3 Nomenclatura e idempotencia

- Clave `media/<uuid v4>/original.<ext>`. El `Media.id` es el mismo UUID.
- `Idempotency-Key` debe ser un **UUID válido** (Low); se guarda en `Media.idempotencyKey` (único). Si se repite con el mismo checksum → **200** con el `data` original; con distinto → **409**. Un valor no UUID → **422** `INVALID_IDEMPOTENCY_KEY`.
- El backfill usa **UUIDv5 determinista** por asset lógico (namespace + slot/posición), idempotente.

#### 4.4.4 Transacción con `Media`

```mermaid
sequenceDiagram
  participant A as Admin
  participant R as Route Handler
  participant S as sharp
  participant R2 as Cloudflare R2
  participant D as PostgreSQL

  A->>R: POST /api/v1/media (multipart)
  R->>R: tamaño + Origin/CSRF + magic bytes + MIME
  R->>S: decode + rotate + strip EXIF
  S-->>R: bytes saneados + width/height
  R->>R2: PutObject(key, ChecksumSHA256)
  R2-->>R: OK (checksum verificado)
  R->>D: $transaction { create Media (+ Assignment) + AdminAudit }
  D-->>R: OK
  R-->>A: 201 data
  Note over R,D: Si el INSERT falla → DeleteObject compensatorio + AdminAudit
```

- `Media` y `MediaAssignment` se crean en una **transacción**; el `AdminAudit` se escribe en la misma transacción (fail-closed).
- Si el `INSERT` falla tras el `PutObject`, se ejecuta `DeleteObject` compensatorio (M7).

#### 4.4.5 Respuestas y envelopes

- Nunca se devuelven `storageKey`, rutas de bucket, claves, tokens, trazas ni mensajes internos (Low: DTO sin `storageKey`).
- Logs estructurados sin datos de clientes (`component`, `event`, `requestId`, `errorType`), siguiendo `lib/home-content.ts:116-131`.
- `requestId = crypto.randomUUID()` por petición.

### 4.5 Optimización y derivados

#### 4.5.1 Decisión: dos modos, un loader (enmienda v1.3)

- **Modo temporal (`origin`):** Next optimiza. El loader devuelve `/_next/image?url=<URL absoluta>&w=&q=`. `images.remotePatterns` incluye el host `r2.dev`. Cero addon; la optimización corre en Vercel.
- **Modo definitivo (`resized`):** Cloudflare Image Resizing. El loader devuelve `https://<host>/cdn-cgi/image/width=<w>,quality=<q>,format=auto,onerror=redirect/<key>`. AVIF/WebP negociado, caché edge, egress gratis, `onerror=redirect` como respaldo (Infra/Rev).

El loader sigue siendo la **única autoridad de entrega**, pero se instala con
`images.loader: 'default'` + resolve alias (§4.5.2), no con `loader: 'custom'`,
porque Next 15 desactiva el optimizador en ese caso.

`sharp` **solo** sanea en la subida (validación + EXIF + metadatos). No genera derivados.

**Por qué gana el modo definitivo:** cero cómputo en lectura, una `srcset` con `format=auto`, costo despreciable, reversible con `origin`/`local`.

#### 4.5.2 `next/image`, CSP y una sola variable de host (enmienda v1.3)

**Defecto corregido.** En Next 15 el optimizador incorporado se desactiva cuando
`images.loader !== 'default'`: `next/dist/server/next-server.js` hace
`if (imagesConfig.loader !== 'default' || imagesConfig.unoptimized) render404`.
El diseño v1.2 combinaba `loader: 'custom'` con un loader que devolvía
`/_next/image?...`; por tanto **todas** las peticiones de optimización
respondían `404` (el E2E admin solo asercionaba la forma del `src`, no la
entrega). No era un error de implementación: era un defecto de diseño.

**Decisión adoptada.** `images.loader` permanece `default` (optimizador activo)
y `lib/next-image-loader.ts` se instala como loader de `next/image` mediante un
**resolve alias** al mismo módulo que Next aliasa para `images.loaderFile`
(`next/dist/shared/lib/image-loader`). El loader sigue siendo la única autoridad
de entrega y puede emitir ambos formatos:

```ts
images: {
  loader: 'default', // mantiene el optimizador de Next 15 activo
  formats: ['image/avif', 'image/webp'],
  remotePatterns: [
    { protocol: 'https', hostname: process.env.NEXT_PUBLIC_MEDIA_CDN_HOST ?? '' },
  ],
  deviceSizes: [320, 640, 768, 1024, 1280, 1440, 1920], // 7 anchos → 7 transformaciones únicas por imagen
},
webpack: (config) => {
  config.resolve.alias = {
    ...config.resolve.alias,
    'next/dist/shared/lib/image-loader': path.resolve(__dirname, 'lib/next-image-loader.ts'),
  };
  return config;
},
turbopack: {
  resolveAlias: { 'next/dist/shared/lib/image-loader': './lib/next-image-loader.ts' },
},
```

Loader (`lib/next-image-loader.ts`):

- `src` empieza con `/` → `/_next/image?url=<enc>&w=<w>&q=<q>` (fallback local).
- `src` es absoluto y su host es `NEXT_PUBLIC_MEDIA_CDN_HOST`:
  - `origin` → `/_next/image?url=<enc src>&w=<w>&q=<q>` (Next optimiza; requiere `remotePatterns`).
  - `resized` → `https://<host>/cdn-cgi/image/width=<w>,quality=<q>,format=auto,onerror=redirect<pathname>` (directo, sin doble optimización).
- Cualquier otro host → **rechazo** (no se genera URL). Allowlist exacta: host permitido + prefijo `/media/`.
- **El loader usa el host vigente + el `pathname` de `src`**, por lo que un cambio de host no requiere reescribir `Media.url` para renderizar (M6).

**Consistencia SSR/hidratación.** El loader se ejecuta también en el cliente
(Next calcula el `srcset` al hidratar). `MEDIA_DELIVERY_MODE` es solo de
servidor, por lo que `next.config.ts` lo refleja en
`NEXT_PUBLIC_MEDIA_DELIVERY_MODE` (inlineado por DefinePlugin) y el loader lo
lee como expresión literal. Sin eso, el SSR emitía URLs de Cloudflare y el
cliente `/_next/image?url=<origen>`, con discrepancia de hidratación.

**Compensación / riesgo.** El alias depende de un specifier interno de Next
(`next/dist/shared/lib/image-loader`). Queda acotado por `package.json`
(`next >=15.5.29 <16`) y cubierto por el humo de imágenes; si un `minor` lo
cambia, `next/image` degrada al loader por defecto (local/`origin` siguen
funcionando; `resized` exigiría una nueva enmienda). Ver R-14.

CSP (`next.config.ts:10-22`):

```ts
"img-src 'self' https://${process.env.NEXT_PUBLIC_MEDIA_CDN_HOST} data:",
"connect-src 'self'",
```

Sigue siendo `Content-Security-Policy-Report-Only`. `connect-src 'self'` se declara explícitamente (Rev N4): las mutaciones admin son mismo origen. **Test (M6):** el CSP generado contiene exactamente `https://${NEXT_PUBLIC_MEDIA_CDN_HOST}`; el loader nunca emite un host distinto.

`priority` solo en el primer slide y el logo. El resto `loading="lazy"`. `width`/`height` o `fill` + `aspect-*` para CLS 0.

#### 4.5.3 Presupuesto de peso de imágenes en CI

`scripts/check-images.mjs` + `npm run check:images`, como **check requerido** (Qualis H3; se añade a los required checks al implementarlo en F3). Mode-aware: lee la **fuente efectiva** `AppConfig.home_media_source` (no solo el env); si es `local` (o no hay asignaciones), el gate de asignaciones se **omite con aviso**; el gate de duplicados/no referenciados de `public/` sigue activo. Si es `db`, comprueba `Media.bytes` por slot.

| Slot | Presupuesto de origen | Dim. recomendada |
|---|---|---|
| `HERO_DESKTOP` | ≤ 2,5 MiB | 1920×1080 (16:9) |
| `HERO_MOBILE` | ≤ 1,5 MiB | 767×767 (1:1) — el marco responsivo es cuadrado (15-dic-2026) |
| `LOGO` | ≤ 250 KiB | 512×512 PNG |
| `OG_IMAGE` | ≤ 500 KiB | 1200×630 |
| `EDITORIAL_BANNER` | ≤ 1,5 MiB | 1200×900 (4:3) |
| `HIGHLIGHT` | ≤ 1 MiB | 800×1000 (4:5) |

También falla si: un slot obligatorio no tiene asignación; hay duplicados byte a byte en `public/`; queda un `.zip` o no referenciados (fase de limpieza). Sube el reporte como artefacto.

### 4.6 Admin y autenticación

#### 4.6.1 Auth simple + exención de MFA (OB-2) + sesiones (H3)

**Exención de MFA — exención escrita y acotada (H5).**

> **Exención otorgada por `apex-forge` (Comandante) el 11-dic-2026.** El panel `/admin` de esta iteración **no** exige MFA. **Alcance:** únicamente administración de imágenes (subir, reemplazar, reordenar, `alt`, eliminar no asignado). **Excluye:** PII, transacciones, pagos, reembolsos, roles, inventario, pedidos y cualquier dato de clientes. **Controles compensatorios:** login simple con bcrypt coste 12; rate limit 5/15 min por IP+cuenta con backoff y Turnstile; cookie `__Host-` `httpOnly/Secure/SameSite=Strict`; tabla `admin_sessions` con revocación servidor; auditoría SEC-017; `noindex`; WAF bloqueo (cuando haya dominio). **Caducidad:** la exención caduca automáticamente cuando el panel incorpore PII, transacciones o roles, o cuando se active ADR-005. **Restablecimiento:** MFA TOTP para Admin/Superadmin.

| Aspecto | Regla |
|---|---|
| Usuario | Un único admin (`ADMIN_USERNAME`). |
| Password | `ADMIN_PASSWORD_HASH` **bcrypt coste 12** (SEC-001 compliant; evita la desviación de Argon2id). Contraseña de admin: **mínimo 12 caracteres** y **verificada contra una lista de contraseñas comunes** (SEC-001). Tope de longitud **1000 caracteres** antes del KDF. |
| Comparación | `timingSafeEqual` sobre el hash **y** sobre el nombre de usuario; respuesta uniforme antienumeración (`401` genérico, sin “usuario no existe”). |
| Login | `POST /api/v1/admin/login` (JSON). Valida `Origin` y `Sec-Fetch-Site` (M1). **Orden obligatorio (C1):** (1) rate limit, (2) Turnstile si aplica, (3) bcrypt. Es decir, el **rate limit se evalúa antes del coste de bcrypt**. |
| Turnstile (C1) | `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (público) + `TURNSTILE_SECRET_KEY` (servidor). Validación **server-side** con Siteverify: `expectedHostname` = host esperado, `remoteip` = IP del cliente, acción `admin-login`. **Fail-closed:** si Siteverify falla o no está configurado en producción, se rechaza el login con `429`/`503`. Reglas gitleaks para ambos tokens. |
| Sesión | `AdminSession` (`jti`, `adminId`, `expiresAt`, `revokedAt`, `userAgent`). Cookie `__Host-admin_session` = token firmado HMAC con `jti`; `Secure`, `Path=/`, **sin `Domain`** (M2), `SameSite=Strict`, **`Max-Age=8h`** (C3, alineado al precedente de sesión de tablet de 8 h de ADR-005). |
| Revocación | Logout y rotación de secreto hacen `revokedAt`; middleware y handlers consultan `admin_sessions` (jti no revocado y no expirado) (H3). |
| Guarda | `middleware.ts` protege `/admin/:path*` (excepto `/admin/login`), `/api/v1/media`, `/api/v1/home`, `/api/v1/admin`. `ADMIN_DEV_BYPASS` **ignorado en producción** (con test, Low). |
| CSRF | `SameSite=Strict` + `x-admin-request: 1` + `Origin`/`Sec-Fetch-Site` (M1). **Aplica también a `logout`** (C3): sin esa validación, el logout responde `403`. |
| Rate limit (H2/SEC-011) | **Cloudflare WAF** sobre `/api/v1/admin/login` y `/admin/*` (429 + `Retry-After`, backoff exponencial, Turnstile tras el 5.º intento) cuando exista dominio. En el modo temporal sin dominio, un **contador compartido en Postgres** (`rate_limit_events`, upsert atómico) aplica los mismos 5/15 min por IP+cuenta + Turnstile; Turnstile funciona en cualquier dominio. Los límites se extienden a todas las mutaciones: **upload 20/hora por sesión** y **API general 120 por token/IP por minuto** (SEC-011). **Retención/purga (C3):** `rate_limit_events` se purga al vencer `windowEnd` (diario, en `reconcile-media.mjs` o un job programado); no se conserva histórico. |
| `return_to` | Allowlist interna (`/admin...`); se prohíbe `//`, `http(s)://`, `javascript:`, `data:` (SEC-014, Low). |
| CORS | Solo mismo origen; sin `Access-Control-Allow-Origin` cruzado (Low). |
| Caché | `Cache-Control: private, no-store` en `/admin/*` y `/api/v1/{media,home,admin}`; regla Cloudflare que bypassa la caché (M3). |
| Auditoría | `admin_audit` en login, logout, upload, delete y guardado; append-only; `before`/`after` sin datos de clientes; `ipHash` (sal `ADMIN_IP_HASH_SALT`, C3). **Retención (C3):** 365 días; exportación diaria a R2/WORM y **hash chain** por fila, según SEC-017 en su lectura literal. La purga de filas solo la hace el rol de mantenimiento. |
| Gitleaks | Reglas para tokens Cloudflare/R2/Turnstile (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_API_TOKEN`, `TURNSTILE_SECRET_KEY`, patrones `pub-`/API token) en la config inline de CI (C1, Low). |
| Costo | ~2–3 días FTE. El auth completo de ADR-005 (2–3 semanas) se difiere. |

#### 4.6.2 Pantallas, acciones y cableado (Rev B3)

| Ruta | Contenido |
|---|---|
| `/admin/login` | Formulario; `return_to` con allowlist. |
| `/admin` | Resumen: medios, slots, última actividad. |
| `/admin/media` | Galería: filtros, búsqueda, upload (drag/drop + `<input type="file">`), editar `alt`, eliminar (solo no asignado). |
| `/admin/home` | Héroes (desktop+móvil, posición, alt), Logo, OG, Banners, Destacados 1–6. |

| Acción | Implementación |
|---|---|
| Subir | `POST /api/v1/media` |
| Editar `alt` | `PATCH /api/v1/media/[id]` |
| Eliminar | `DELETE /api/v1/media/[id]` (409 si está asignado) |
| Guardar Home | `PUT /api/v1/home/assignments` (transacción). Valida `refKey` de `HIGHLIGHT` contra los **6 slugs estáticos** de `prototype-highlights.ts` (C3); un `refKey` desconocido → `422`. |
| Login / logout | `POST /api/v1/admin/login`, `POST /api/v1/admin/logout` |

**Cableado obligatorio (Rev B3):**

- **Logo:** `SiteHeader.tsx` y `SiteFooter.tsx` deben usar el `logoUrl` cargado por `loadHomeMedia()`, no `/brand/logo.png` hardcodeado. El `alt` del header (`D'Adriana Tienda, ir al inicio`) y del footer (`D'Adriana Tienda`) se conservan; el `alt` del slot logo sobrescribe si el admin lo define.
- **OG:** `app/layout.tsx` debe usar la **URL absoluta** del medio OG (el modo `db` requiere URL absoluta para scrapers). `metadataBase` ya está con `NEXT_PUBLIC_SITE_URL`.
- **`ProductCard.tsx:17`:** sustituir `product.image?.startsWith('/')` por un helper que acepte rutas locales **y** URLs del host CDN permitido. Si no, los 6 destacados quedan sin imagen en modo `db`.
- **Propagación del `alt`:** el loader devuelve `{ src, alt }` por slot; el componente usa `assignment.alt ?? media.alt`. El `alt` se propaga al `img` y, **cuando exista un link accesible**, al nombre accesible del link; el logo del footer no tiene `<a>`, por lo que ahí solo aplica al `img` (Rev). Para los destacados, si el admin no define `alt`, se usa el `name` del producto (coherente con el E2E actual `HOME-E2E-24`).

**Cómo se editan los héroes y las selecciones:** los manifiestos quedan como fallback (N-11). El admin edita “slide i” con dos selectores (desktop/móvil), `alt` y posición; el backend recrea `HERO_DESKTOP` y `HERO_MOBILE` con la misma `position` en una transacción. Los 6 destacados conservan sus facts en `prototype-highlights.ts`; el admin asigna `mediaId` y `alt`. Las selecciones `mas_vendidos`/`mas_referenciados` no se migran (N-02).

### 4.7 Migración del contenido actual

#### 4.7.1 Flag de fuente y fallback

`HOME_MEDIA_SOURCE` (`local` | `db`, default `local`) + sobrescritura en `AppConfig.home_media_source` (sin redeploy, Infra). `loadHomeMedia()`:

- `local`: manifiestos actuales con rutas `/…` (los 4 slides reales).
- `db`: lee `MediaAssignment` + `Media` y devuelve URLs. Si la BD falla o no está configurada, degrada a `local` con log estructurado.

Los manifiestos **no se retiran** en esta iteración (N-11); su retirada es opcional y se decide tras 30 días de modo `db` estable.

#### 4.7.2 Backfill de los 16 assets (OB-3) y hashes (Rev M8)

| Slot | Assets | Bytes aprox. |
|---|---|---|
| `HERO_DESKTOP` 1–4 | `public/slides/hero-1..4.jpg` | 1,82 MB |
| `HERO_MOBILE` 1–4 | `public/slides/responsive/hero-1..4.jpg` | 1,21 MB |
| `HIGHLIGHT` 1–6 | `public/products/*.jpg` | 0,63 MB |
| `LOGO` | `public/brand/logo.png` | 0,015 MB |
| `OG_IMAGE` | `public/brand/og-image.png` | 0,031 MB |
| **Total** | **16** | **≈ 3,71 MB (decimal; 1 MB = 1.000.000 B)** |

**Impacto en los hashes fijos (Rev M8):** los tests `hero-slides.test.ts` y `brand-logo.test.ts` fijan hashes de los archivos **locales**. Esos archivos se conservan **byte a byte** como canónicos del fallback y del modo `local`; por tanto **no se re-fijan hashes**. El backfill sube a R2 una copia **saneada** (sin EXIF, con orientación aplicada y sRGB), cuyo `checksum` se registra en `Media.checksum` y **difiere** del hash local. El diff visual entre modos debe tolerar la re-codificación. Si el cliente prefiere preservar los bytes originales en R2, se puede desactivar la re-codificación solo para assets sin EXIF (los actuales sí pueden tenerlo); se documenta como decisión de implementación.

Script `prisma/backfill-home-media.mjs`: sanea, sube con `ChecksumSHA256`, upsert `Media` + `MediaAssignment` con UUIDv5 determinista, imprime conteo. No imprime secretos.

#### 4.7.3 Tests afectados (inventario completo)

| Test | Impacto | Actualización |
|---|---|---|
| `tests/e2e/home-slide.spec.ts` | **Rojo**: 5 slides y `hero-1.png`/`hero-5/6.jpg` en las líneas del inventario §1.3. | Helper compartido + corrección completa en **PR separado**. |
| `tests/e2e/home-brand.spec.ts` | 5 slides (96-98). | Idem. |
| `tests/e2e/home.spec.ts` | Ya alineado a 4. | Añadir al helper; sin cambios de fondo. |
| `tests/e2e/home-header-layout.spec.ts` | Sin conteo. | Añadir al inventario. |
| `tests/unit/hero-slides.test.ts` | Hashes/rutas de 4 slides. | Se mantiene para el fallback; los hashes **no se re-fijan**. |
| `tests/unit/prototype-highlights.test.ts` | 6 facts y rutas `/products/`. | Se mantiene para los facts. |
| `tests/unit/brand-logo.test.ts` | Hashes de `logo_dadriana.png`, `public/brand/logo.png`, `app/icon.png`. | Se mantiene; la limpieza debe **preservar** esos archivos. |
| `tests/unit/home-content.test.ts:264-285` | `parseImage` solo local. | Ampliar a `https://${host}/media/...` con allowlist exacta. |
| `tests/global-setup.ts:9` | Calienta 5 assets que la app no usa. | Calentar **10**: 4 desktop + 4 móviles + logo + OG, con el `Accept` de los E2E. |
| `tests/integration/home-content.integration.test.ts` | AppConfig. | Añadir `media-content.integration.test.ts`. |
| `scripts/check-bundle.mjs` | Solo JS. | Sin cambios; se añade `check:images`. |

**Criterio de aceptación por historia** (resumen): subida, reemplazo de héroe, reorden, `alt`, eliminación (409), login/logout, modo `local` idéntico a hoy, modo `db` idéntico en facts y imágenes, axe AA, y tests de seguridad (§7).

### 4.8 Limpieza de assets (OB-6, conservadora)

| Acción | Archivos | Riesgo | Validación |
|---|---|---|---|
| Eliminar duplicados raíz | `hero-1.jpg`, `hero-22.jpg`, `hero-33.jpg`, `hero-44.jpg`, `hero-11.png`, `responsive/` | Bajo | `git grep` + tests. |
| Eliminar no referenciados de `public/slides/` | `hero-01.jpg`, `hero-02.jpg`, `hero-03-crema-hidratante.jpg`, `hero-1.png`, `hero-2.png`, `hero-3.png`, `hero-4.png`, `hero-5.jpg`, `hero-6.jpg` | Medio: specs obsoletos los referencian. | Corregir specs primero; `git grep` + `check:images`. |
| Eliminar raíz no referenciado | `logo.png` (raíz) | Bajo: `brand-logo.test.ts` no lo usa. | `git grep`. |
| **Conservar** | 4 `hero-*` + 4 `responsive/hero-*` + 6 `products/*` + `brand/logo.png` + `brand/og-image.png` + **`logo_dadriana.png`** + `app/icon.png` | — | `logo_dadriana.png` lo exige `brand-logo.test.ts`. |
| **No tocar** | `Imagenes/`, `.zip`, `prototipo/` | — | OB-6. |
| `.gitignore` | Añadir `*.zip` | Bajo | No cambia las carpetas históricas. |

**Nomenclatura futura:** `media/<uuid>/original.<ext>` en R2; los originales del cliente se conservan donde están (`Imagenes/`, `prototipo/`) y no se renombran en esta iteración.

**Orden obligatorio:** (1) corregir specs, (2) backfill y verificar `db`, (3) 7 días estable, (4) limpiar, (5) volver a correr `check:images` y E2E.

### 4.9 Seguridad

Revisión obligatoria de `forge-sentinel` antes de habilitar el admin (subida, auth, secretos, CSP, R2).

| Amenaza | Mitigación |
|---|---|
| Subida de HTML/SVG/JS | Magic bytes + MIME allowlist + rechazo XML/HTML + decodificación `sharp` + re-codificación. |
| SVG con JS | MIME fuera del allowlist + rechazo de firmas XML. |
| Explosión de imágenes / DoS | 4 MiB, 8.000 px, 24 MP, `limitInputPixels`, timeout, 20 subidas/hora. |
| Path traversal / SSRF | Clave generada por el servidor; loader con host exacto + prefijo `/media/`. |
| CSRF | `SameSite=Strict` + `x-admin-request` + `Origin`/`Sec-Fetch-Site`. |
| Robo de sesión | Cookie `__Host-` `httpOnly/Secure/SameSite=Strict`; `admin_sessions` revocable; secreto server-side. |
| Fuerza bruta login | Cloudflare WAF + contador Postgres + backoff + Turnstile + `429`/`Retry-After`. |
| Abuso de upload | Rate limit por sesión + WAF en `/api/v1/media` + body cap. |
| Fuga de secretos | Token R2 solo server-side; `.env*` ignorado; gitleaks con reglas R2/Cloudflare. |
| Fuga de información | Envelope sin `storageKey`/rutas/stacks; `noindex`; `private, no-store`. |
| Ejecución de archivos | R2 no ejecuta; `inline` + `nosniff`; CSP `object-src 'none'`, `script-src 'self'`. |
| Pérdida de datos | Claves nuevas al reemplazar; delete solo si no asignado; `reconcile-media.mjs`. |
| Enumeración de bucket | Raíz no listable; token sin `ListBucket`; UUID no enumerable. |

**Bloqueadores (M8):** sin preflight de R2/DNS/transformaciones y sin WAF en modo bloqueo para `/admin/*`, `/api/v1/admin/login` y `/api/v1/media`, no se habilita `MEDIA_ADMIN_ENABLED=true` en producción. En el modo temporal sin dominio, el WAF de Cloudflare no está disponible; se compensa con el contador Postgres + Turnstile, y el WAF se exige en cuanto exista dominio. **Desviación declarada a `forge-sentinel`.**

### 4.10 Métricas de éxito (a 30 y 90 días)

| Métrica | Fuente | Objetivo |
|---|---|---|
| Tiempo medio de reemplazo | Auditoría | ≤ 5 min. |
| % de cambios de imagen sin deploy | Auditoría + Vercel | 100 %. |
| Subidas rechazadas por security | Logs | 100 % rechazadas, 0 falsos negativos. |
| Peso por slot | `check:images` + RUM | ≤ presupuesto. |
| LCP p75 móvil / CLS | Analytics / E2E | < 2,5 s / < 0,1. |
| Disponibilidad | Better Stack / Vercel | ≥ 99,9 %. |
| Errores `9422` | Cloudflare | 0 (alerta Sev-3). |
| Duplicados en `public/` | `check:images` | 0. |
| Cobertura `lib/**` | Vitest | ≥ 70 %; módulos nuevos ≥ 90 %. |

---

## 5. Alternativas evaluadas

### 5.1 Entrega de imágenes

| Alternativa | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. Modo temporal `origin` (Next optimizer + `r2.dev`)** | Sin dominio; sin addon; funciona ya. | `r2.dev` rate-limited, sin WAF/caché; cómputo en Vercel. | **Elegida como modo temporal (OB-1).** |
| **B. Modo definitivo `resized` (Image Resizing + dominio)** | Cero cómputo en lectura; AVIF/WebP en una `srcset`; edge; WAF/caché. | Requiere dominio; addon. | **Elegida como modo definitivo.** |
| **C. R2 + `sharp` pre-generando derivados** | Sin addon; archivos estáticos. | Multiplica storage; subida lenta; `<picture>`; más código. | **Fallback** si Image Resizing no está disponible. |
| **D. Cloudinary / Sanity / Payload** | Solución completa. | Vendor lock-in, costo, fuera de decisión. | **Rechazada.** |
| **E. Loader custom que emite `/_next/image` (diseño v1.2)** | Un solo archivo de reglas; `srcset` propio. | Next 15 desactiva el optimizador si `loader !== 'default'`: **todas** las URLs `/_next/image` devuelven `404`. | **Rechazada** (defecto de diseño; corregida en v1.3 con `loader: 'default'` + alias). |
| **F. `loader: 'default'` + `unoptimized` condicional + resolver en la capa de datos** | Sin alias interno; configuración simple. | En `resized` se pierde el `srcset` (un solo URL de Cloudflare) y hay que transformar `src` en `home-media`/`media-content`. | **Descartada** (degrada K3 en el modo definitivo). |

### 5.2 Auth del admin

| Alternativa | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. Login simple + cookie + `admin_sessions` + auditoría** | ~2–3 días; sin deps; cumple XSS/CSRF/revocación. | Sin MFA ni roles (exento y acotado). | **Elegida (OB-2).** |
| **B. ADR-005 completo** | Cumple el diseño canónico. | 2–3 semanas; Redis/usuarios sin consumir. | **Diferida**; se activa antes de PII/transacciones. |
| **C. Basic Auth** | Casi cero código. | Sin auditoría, ni MFA, ni revocación. | **Rechazada.** |

---

## 6. Riesgos y mitigaciones

| ID | Riesgo | Impacto | Prob. | Mitigación |
|---|---|---|---|---|
| R-01 | E2E roja hoy; la migración enmascara fallos. | Alto | Alta | PR separado de corrección; helper compartido; E2E verde en el DoD. |
| R-02 | Modo temporal sin WAF/caché en `r2.dev`. | Alto | Media | Contador Postgres + Turnstile; banderola de “no production”; registrar dominio. |
| R-03 | Image Resizing no habilitado/mal configurado. | Alto | Media | Preflight + `onerror=redirect` + flag `local`. |
| R-04 | Subida de HTML/SVG/políglota. | Alto | Baja | Magic bytes + MIME + decodificación + tests. |
| R-05 | Eliminar un asset referenciado en la limpieza. | Alto | Media | Limpieza al final; `git grep` + `check:images`. |
| R-06 | Bucket público enumerable. | Medio | Baja | Sin listado; `r2.dev` off en modo definitivo; token sin `ListBucket`. |
| R-07 | Fuga de token R2. | Alto | Baja | Solo server-side; gitleaks; rotación. |
| R-08 | Auth simple sin MFA se usa para un panel mayor. | Alto | Media | Exención acotada; caduca con PII/transacciones; sentinel. |
| R-09 | Backfill con duplicados/asignaciones inconsistentes. | Medio | Media | UUIDv5 + upsert; conteos; verificación. |
| R-10 | `sharp` sin AVIF en el runtime. | Medio | Baja | Test en CI; rechazar AVIF o transcodificar. |
| R-11 | Costo de transformaciones > estimado. | Medio | Media | 5.000 gratis; alerta `9422`; `presupuesto.md` actualizado. |
| R-12 | El cliente espera editar nombres/precios de los 6 destacados. | Medio | Media | N-02; requiere DD nuevo. |
| R-13 | Vercel no soporta >4 MiB. | Alto | Segura | Límite 4 MiB + test 4,5 MB sin `Content-Length`. |
| R-14 | El alias interno `next/dist/shared/lib/image-loader` cambia en un `minor` de Next. | Medio | Baja | `next` acotado a `>=15.5.29 <16`; humo de imágenes en CI; degrada al loader por defecto (local/`origin` operativos). |

---

## 7. Estrategia de testing

**Responsable:** quien construye los tests + `forge-qualis` valida la estrategia. Cobertura mínima: `lib/**` ≥ 70 % (gate actual) y **≥ 90 %** para `lib/media-validation.ts`, `lib/media-content.ts`, `lib/admin-auth.ts` (Qualis H5), configurado en `vitest.config.ts`. Sin caídas > 2 pp sin justificación; baseline `lcov` como artefacto y compuerta de delta (Qualis H8).

| Nivel | Herramienta | Casos |
|---|---|---|
| Unitario | Vitest | Magic bytes (JPEG/PNG/WebP/AVIF `avif`/`avis`/`mif1`/`msf1`; `.php`→`.png`; SVG con JS; XML), MIME falsificado, 4 MiB, dimensiones, EXIF eliminado, loader, allowlist, bcrypt, firma/verificación de sesión, `check-images`. |
| Seguridad de imágenes (Qualis H6/H7) | Vitest + fixtures | PNG con HTML incrustado; JPEG+HTML políglota; **bomba de píxeles 64 MP y 20.000×20.000 sin OOM**; 4,5 MB sin `Content-Length` → 413; SVG con `<script>`. |
| Integración | Vitest + PostgreSQL efímero + adaptador en memoria | Upload 201/413/415/422/409, idempotencia UUID, transacción, compensación, asignaciones, login/logout/guard, `admin_sessions`, auditoría. |
| Auth/CSRF/rate (Qualis H6/H7) | Vitest + Playwright | Sin `x-admin-request` → 403; `Origin` externo → 403; cookie forjada/expirada/revoked → 401; 6.º intento → bloqueo + `Retry-After`; `ADMIN_DEV_BYPASS` inactivo en prod; `return_to` externo → rechazo. |
| E2E | Playwright | Login/logout, upload, galería, `alt`, reemplazar héroe/logo, reordenar, eliminar (409), a11y, `srcset`/AVIF/WebP, CLS/LCP, modo `local` vs `db`. |
| a11y | axe-core | 0 critical/serious en Home y admin a 375/768/1440. |
| CI | GitHub Actions | `check:images` (Qualis H3) + `check:bundle`; E2E completo en release. |
| Real upload (H4) | CI/staging | Upload real a un bucket sandbox de R2 en el runtime de Vercel; fail-closed si `sharp` no decodifica. |

**Modo local redefinido (Qualis H8-H10):** el criterio “modo local” = los **4 slides reales** (`hero-1..4.jpg`) con sus **hashes de referencia** actuales y los 6 destacados con sus rutas `/products/`. El E2E con `HOME_MEDIA_SOURCE=local` debe ser idéntico a hoy. El gate de staging antes del flip a `db` exige **E2E full + axe + `check:images`** en verde con `HOME_MEDIA_SOURCE=db`.

**DoD:**

1. Tests unitarios, integración, E2E y a11y en verde, incluida la corrección separada de `home-slide.spec.ts`/`home-brand.spec.ts`/`global-setup.ts`.
2. `npm run check:bundle` y `npm run check:images` en verde.
3. Cobertura sin caída injustificada; `tsc --noEmit` y ESLint limpios.
4. LGTM de `forge-reviewer` + OK de `forge-sentinel` + `forge-qualis` + `forge-infra`.
5. Rollback drill ejecutado en staging (§8.4).
6. `forge-sentinel` firma la configuración de R2, el token, la CSP y la exención de MFA.

---

## 8. Rollout y rollback

### 8.1 Pasos de migración (con prerrequisitos)

**Prerrequisitos (Infra):**

1. **Q-MVP-03:** `DATABASE_URL` de producción **aún no existe**. El rollout depende de crearlo (Neon `main`) y de una **rama/BD de staging** para el backfill y el flip. Sin esto no se ejecuta el paso 4.
2. **Modo temporal de dominio (OB-1):** si no hay dominio, el modo es `origin` con `r2.dev`; el preflight lo documenta.
3. **Preflight de R2/DNS/transformaciones** (`scripts/preflight-media.mjs`) ejecutado y evidenciado.
4. **WAF bloqueo** para `/admin/*`, `/api/v1/admin/login`, `/api/v1/media` (M8) — o contador Postgres + Turnstile en modo temporal.

**Pasos:**

1. **Día 0:** aprobación; `forge-infra` crea buckets y (si existe) el dominio, con Image Resizing y el bucket como Source.
2. **Día 1:** migración expand-only (5 tablas). Deploy con `HOME_MEDIA_SOURCE=local`, `MEDIA_ADMIN_ENABLED=true`, `MEDIA_UPLOAD_ENABLED=false`. La Home no cambia.
3. **Día 1–2:** backfill de los 16 assets en staging; verificación visual y E2E dinámico.
4. **Día 2:** en staging, `HOME_MEDIA_SOURCE=db`; **gate E2E full + axe + `check:images`**; diff visual con `local`.
5. **Día 2:** **rollback drill en staging** (§8.4) con evidencia en el runbook.
6. **Día 3:** producción: backfill, `MEDIA_UPLOAD_ENABLED=true`, `HOME_MEDIA_SOURCE=local`.
7. **Día 4:** flip a `db` y monitoreo.
8. **Día 11 (7 días estable):** limpieza de assets (§4.8).

### 8.2 Feature flags

| Flag | Ámbito | Efecto | Rollback |
|---|---|---|---|
| `HOME_MEDIA_SOURCE` (default `local`) + `AppConfig.home_media_source` | contenido | Fuente de imágenes. | **< 2 min, sin redeploy** (Infra). |
| `MEDIA_DELIVERY_MODE` (default `origin`) | contenido | `origin` / `resized`. | Redeploy o cambio de env (2–5 min). |
| `MEDIA_ADMIN_ENABLED` | seguridad | Activa `/admin`. | Redeploy (2–5 min). |
| `MEDIA_UPLOAD_ENABLED` | seguridad | Activa `POST /api/v1/media`. | Redeploy (2–5 min). |
| `ADMIN_DEV_BYPASS` | dev | Solo si `NODE_ENV !== 'production'`; ignorado en prod. | — |

### 8.3 Canary y monitoreo

- **Recomendado:** flip de `AppConfig.home_media_source` (sin redeploy) con rollback inmediato. Para un canario porcentual, weighted routing de Cloudflare entre alias `stable`/`canary`; **open** (§11).
- **Monitoreo:** logs de `/api/v1/media`, tasa `9422` (Sev-3 + runbook), operaciones R2, Core Web Vitals, tendencia de `check:images`, `admin_audit`.
- **Runbook `9422`:** si aparece, verificar plan Images (Free corta en 5.000), estado de transformaciones y `onerror=redirect`; escalar a `forge-infra`. No confundir con un error de origen.

### 8.4 Rollback (con drill)

| Escenario | Rollback | Tiempo |
|---|---|---|
| Home mal en `db` | `AppConfig.home_media_source=local` | **< 2 min, sin redeploy**. |
| Admin con bug | `MEDIA_ADMIN_ENABLED=false` | 2–5 min (redeploy). |
| Upload con bug | `MEDIA_UPLOAD_ENABLED=false` | 2–5 min. |
| Image Resizing falla | `onerror=redirect` al original; si persiste, `origin`/`local` | < 2 min. |
| Migración BD | Aditiva; forward-fix si hiciera falta. | — |
| R2 | Los objetos no se tocan en un rollback de código. | — |
| Sesiones | `UPDATE admin_sessions SET revokedAt=now()` + rotar secreto | < 5 min. |

**Drill (Qualis H4):** en staging, antes del flip a `db`, ejecutar: (1) render con `db`, (2) volver a `local` con el mecanismo real (`AppConfig` + `revalidate`), (3) verificar que la Home vuelve a las rutas locales y que el admin sigue operativo, (4) registrar tiempo y evidencia en `docs/07-infra/runbook-mvp.md`. Objetivo declarado: **< 2 min para contenido; 2–5 min para flags de seguridad** (Infra).

---

## 9. Plan por fases, esfuerzo y dependencias

| Fase | Contenido | Dependencias | Esfuerzo |
|---|---|---|---|
| F0 | Aprobación + revisiones + OB + preflight. | Dominio opcional; Q-MVP-03. | 3–5 días. |
| F1 | Esquema + migración + adaptador R2 + validación `sharp` + auth simple + `admin_sessions`. | F0. | 5–7 días. |
| F2 | Admin (login, galería, upload, `/admin/home`, asignaciones, auditoría). | F1. | 5–8 días. |
| F3 | Backfill 16 + corrección E2E (PR separado) + tests + `check:images` + `reconcile`. | F1, F2. | 4–6 días. || F4 | Rollout staging/producción, rollback drill, monitoreo, limpieza. | F3 + 7 días estable. | 2–3 días. |
| **Total** | | | **19–29 días FTE** (1–1.5 ingenieros; **4–6 semanas naturales**). |

**Required checks (Infra/Qualis):** al implementar F3, el job `check-images` debe añadirse a los **required checks** de GitHub Branch Protection, junto a `unit`, `integration`, `build`, `bundle budget` y `e2e`.

**Dependencias críticas:** Q-MVP-03 (BD producción) y BD/rama de staging; OB-2 (exención); OB-3 (16 assets); OB-6 (limpieza); decisión de `ProductMedia` (ya resuelta); preflight de R2/DNS.

---

## 10. Métricas de éxito (resumen)

Ver §4.10. En una línea: **el cliente cambia imágenes sin deploy en ≤ 5 min, la Home mantiene CLS < 0,1 y LCP < 2,5 s, el peso respeta el presupuesto de CI, no hay fugas de secretos ni uploads maliciosos, `9422` = 0, y el rollback de contenido es < 2 min.**

---

## 11. Decisiones cerradas y restos abiertos

### 11.1 Cerradas por el cliente (11-dic-2026)

OB-1 (modo temporal + migración), OB-2 (login simple + exención), OB-3 (16 assets), OB-6 (limpieza conservadora), OB-7 (selecciones fuera), OB-8 (eliminar solo no asignado), OB-9 (no SVG), OB-10 (AVIF si `sharp`). Ver §0.1.

### 11.2 Decisiones del Comandante (OP-1…OP-6, 11-dic-2026)

| ID | Decisión tomada |
|---|---|
| **OP-1** | **Dominio como recomendación, no como requisito.** El cliente no tiene dominio; se ejecuta el **modo temporal** (`MEDIA_DELIVERY_MODE=origin` con `r2.dev`). Registrar el dominio y flipped a `resized` queda como mejora futura. |
| **OP-2** | **Canary por flag/`AppConfig`** (`home_media_source`), sin routing ponderado. Rollback < 2 min sin redeploy. |
| **OP-3** | **No retirar los manifiestos** (`hero-slides.ts`, `prototype-highlights.ts`); se conservan como fallback. Revisar tras 30 días de modo `db` estable, en un PR aparte. |
| **OP-4** | **Canary de `MEDIA_DELIVERY_MODE` por flag**, con flip manual tras el rollback drill; no split de tráfico. |
| **OP-5** | **`ipHash`** (sal `ADMIN_IP_HASH_SALT`); no se guarda IP en claro. |
| **OP-6** | **Transcodificar AVIF→WebP** si `sharp` no lo soporta en el runtime; con test en CI. |

---

## 12. Artefactos de diseño (para la fase de construcción)

- `prisma/schema.prisma` (propuesto): `Media`, `MediaAssignment`, `AdminSession`, `AdminAudit`, `RateLimitEvent`, `MediaScope`, `MediaSlot`.
- `prisma/migrations/<timestamp>_add_media_admin/migration.sql`.
- `next.config.ts` (propuesto): `images.loader: 'default'` + resolve alias a `lib/next-image-loader.ts`, `formats`, `remotePatterns` dinámico, espejo `NEXT_PUBLIC_MEDIA_DELIVERY_MODE`, CSP `img-src`/`connect-src`.
- `lib/next-image-loader.ts` (propuesto): local y CDN `origin` → `/_next/image`; CDN `resized` → Cloudflare directo con `onerror=redirect`.
- `app/api/v1/media/route.ts` (`POST`), `app/api/v1/media/[id]/route.ts` (`PATCH`, `DELETE`).
- `app/api/v1/home/assignments/route.ts` (`PUT`).
- `app/api/v1/admin/login/route.ts`, `logout/route.ts`.
- `middleware.ts`: sesión (`admin_sessions`) + CSRF + Origin + caché.
- `lib/media-validation.ts`, `lib/media-content.ts`, `lib/admin-auth.ts`, `lib/media-rate-limit.ts` (interfaces).
- `scripts/check-images.mjs` + `npm run check:images` (gate CI).
- `scripts/reconcile-media.mjs` (huérfanos + sesiones expiradas; **misma release**).
- `scripts/preflight-media.mjs` (checklist DNS/cert/transformaciones/token/caché).
- `scripts/refresh-media-urls.mjs` (regenera `Media.url` al cambiar de host).
- `prisma/backfill-home-media.mjs`.
- `.env.example` (bloque §4.3.2) y `.gitleaks.toml` inline en CI (reglas R2/Cloudflare/Turnstile).
- `package.json`: `sharp` y `@aws-sdk/client-s3` como dependencias directas y fijadas.
- CI: job `check-images` (reusa el PG de integración + fixture/backfill), mode-aware; upload real a R2 sandbox en CI/staging.

> Ninguno de estos archivos existe todavía. Este documento es la decisión; la construcción ocurre después del pipeline de 8 fases de `AGENTS.md`.

---

## 13. Revisión y estado

**Estado final: Approved — 11-dic-2026.** Cuatro gates verificados sobre v1.1; v1.2 cierra las condiciones y nits sin reabrir el diseño.

| Revisor | Veredicto | Notas |
|---|---|---|
| `forge-reviewer` | **LGTM** | B1-B3, M1-M8 y N1-N6 incorporados en v1.1; nits de v1.2 (tabla de backfill en MB decimal, propagación del `alt` cuando hay link). |
| `forge-sentinel` | **APROBADO con condiciones C1/C2** | **C1 (Turnstile)** y **C2 (reconciliación con `R2_API_TOKEN`)** incorporadas en v1.2; **C3** (sesión 8 h, retención de auditoría, contraseña mín. 12 + no común, códigos `INVALID_IDEMPOTENCY_KEY`/`UPLOAD_DISABLED`, CSRF en logout, `refKey` de `HIGHLIGHT`, sal de `ipHash`) resuelto. |
| `forge-qualis` | **Estrategia válida** | H1-H10 incorporados; nits de v1.2 (default `MEDIA_DELIVERY_MODE=origin`, `check:images` alineado a la fuente efectiva `AppConfig.home_media_source`, job `check-images` como required check en F3). |
| `forge-infra` | **OK para ejecutar** | Prerrequisitos, variables, costos, preflight y rollback incorporados; nits de v1.2 (anchos = 7 → ~112 transformaciones, costo de la iteración = USD 0, default de flags, host dev en Previews, required check). |
| `apex-forge` (Comandante) | **Aprobado** | OB-1…OB-10 (§0.1) y OP-1…OP-6 (§11.2) registrados. |

**Histórico:** v1.0 `Draft` → v1.1 `In Review` (changes requested en las cuatro revisiones) → **v1.2 `Approved`** (11-dic-2026).

**Cambios de estado:** `Draft → In Review → Approved`. El diseño queda congelado; cualquier cambio exige enmienda o un DD nuevo. Este documento no autoriza por sí solo commit, push ni despliegue: la construcción sigue el pipeline de 8 fases de `AGENTS.md`.
