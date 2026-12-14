# Acta F4 — Go-live del admin de imágenes (DD-MEDIA-01)

- **Fecha de preparación:** 13-dic-2026
- **Estado:** **Preparado**. Ensayo local en verde (sin credenciales reales). Pendiente: ejecutar con las credenciales del cliente en staging y luego producción.
- **Origen:** `design-doc-media-admin-r2.md` (v1.3), `plan-f1-media-admin.md`, `plan-f2-admin-ui.md`, `plan-f3-backfill-check.md`.
- **Decisor:** `apex-forge` (Comandante). **Ejecutor de credenciales:** el cliente (sus secretos no pasan por el repo ni por el chat).

---

## 1. Qué se verifica en esta acta

Que **todo está conectado** para habilitar el admin de imágenes sin redeploy:

1. Las credenciales y variables están completas y son fail-closed.
2. El preflight comprueba la infraestructura real (bucket, token, checksum, dominio, CSP).
3. El backfill puebla R2 + PostgreSQL con los 16 assets (idempotente).
4. El gate de imágenes pasa en modo `db`.
5. El contenido puede conmutarse a `db` y revertirse a `local` en < 2 min.

---

## 2. Prerrequisitos del cliente (ejecutar, no construir)

| # | Prerrequisito | Detalle |
|---|---|---|
| P1 | Cuenta Cloudflare con bucket R2 | `adriana-media-staging` y `adriana-media-prod` (separados). |
| P2 | Token S3 de aplicación | `Object Read & Write` sobre **un solo bucket**. R2 no permite excluir el listado en sus tokens S3; el control real es el **alcance a un solo bucket**. |
| P3 | Token de API `R2_API_TOKEN` | **Cloudflare API token** (no S3) con **Account → R2 → Read** (mínimo; `Edit` solo para `reconcile --delete`), para la API REST de `preflight`/`reconcile`. Nunca en la app. |
| P4 | `DATABASE_URL` de staging y producción | PostgreSQL. Se aplican migraciones con `prisma migrate deploy` (nunca `db push`). |
| P5 | Turnstile | `NEXT_PUBLIC_TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY`. |
| P6 | Admin | Usuario + contraseña (mínimo 12 caracteres, no común) → `ADMIN_PASSWORD_HASH` (bcrypt coste 12). |
| P7 | Host de medios | `NEXT_PUBLIC_MEDIA_CDN_HOST=pub-<hash>.r2.dev` (modo temporal) o `assets.<dominio>` (modo definitivo). |
| P8 | Opcional | Dominio propio en Cloudflare + Image Resizing habilitado. |

**Generar el hash de admin (bcrypt coste 12):**

```bash
node -e "require('bcryptjs').hash(process.argv[1], 12).then((h) => console.log(h))" 'TuContraseñaSegura'
```

**Secretos de sesión (32+ bytes, aleatorios):**

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

---

## 3. Variables a configurar (contrato completo en `.env.example`)

El cruce automático código ↔ `.env.example` del 13-dic-2026 confirma que **no falta ninguna** variable de configuración del cliente. Las internas/derivadas no se configuran:

| Variable | Ámbito | Nota |
|---|---|---|
| `DATABASE_URL` | servidor | PostgreSQL. |
| `NEXT_PUBLIC_MEDIA_CDN_HOST` | público | **El backfill lo exige** (la omisión aborta con `MEDIA_HOST_INVALID`). |
| `MEDIA_DELIVERY_MODE` | servidor | `origin` (temporal) o `resized` (dominio). |
| `NEXT_PUBLIC_MEDIA_DELIVERY_MODE` | público | Derivada por `next.config.ts`; no se configura a mano. |
| `BEHIND_CLOUDFLARE` | servidor | `true` solo si la app está tras Cloudflare (anti-spoof de `CF-Connecting-IP`). |
| `R2_ACCOUNT_ID` · `R2_ENDPOINT` · `R2_REGION` · `R2_BUCKET` · `R2_ACCESS_KEY_ID` · `R2_SECRET_ACCESS_KEY` | servidor | Token S3 de app: **Object Read & Write**, **scoped a un solo bucket**. R2 no permite excluir el listado en sus tokens S3. |
| `R2_API_TOKEN` | scripts | **Cloudflare API token** (no S3) con **Account → R2 → Read** (mínimo; `Edit` solo para `reconcile --delete`). Lo usa la API REST. |
| `BACKFILL_STORAGE` | scripts | Vacío en staging/prod; `memory` solo en local/CI. |
| `ADMIN_USERNAME` · `ADMIN_PASSWORD_HASH` · `ADMIN_SESSION_SECRET` · `ADMIN_IP_HASH_SALT` | servidor | Auth. |
| `ADMIN_DEV_BYPASS` | servidor | `false` en producción (ignorado si `NODE_ENV=production`). |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` · `TURNSTILE_SECRET_KEY` | mixto | Turnstile. |
| `HOME_MEDIA_SOURCE` | servidor | `local` por defecto; `AppConfig.home_media_source` puede sobrescribir sin redeploy. |
| `MEDIA_ADMIN_ENABLED` · `MEDIA_UPLOAD_ENABLED` | servidor | Empiezan en `false`; se activan tras el preflight. |

---

## 4. Ejecución en staging (con las credenciales del cliente)

```bash
# 0) Cargar el entorno de staging ( secreto fuera del repo)
set -a; . ./.env.staging; set +a

# 1) Preflight: checklist con evidencia. El admin NO se habilita si falla.
npm run media:preflight -- --json     # 0 failed = OK

# 2) Backfill idempotente de los 16 assets (sanea con sharp + sube a R2 + upsert)
node prisma/backfill-home-media.mjs --dry-run   # opcional: solo reporta
node prisma/backfill-home-media.mjs             # repetible, no duplica

# 3) Gate mode-aware
npm run check:images -- --mode=db
npm run check:images -- --mode=local

# 4) Flip de contenido a la base de datos
#    AppConfig.home_media_source = "db" (o HOME_MEDIA_SOURCE=db), verificando
#    que el Home se ve igual. Rollback: volver a "local".
```

**Comandos operativos:**

```bash
npm run media:reconcile                 # reporte de huérfanos
npm run media:reconcile -- --delete --yes
```

---

## 5. Criterios de aprobación (go/no-go)

| Criterio | Evidencia |
|---|---|
| Preflight sin fallos críticos | `0 failed` (solo `warn` permitidos). |
| Contrato de checksum verificado | `write-probe = pass` con eco de `ChecksumSHA256`; si R2 no lo devuelve, **no habilitar** hasta resolver el adaptador. |
| Backfill completo e idempotente | `assets=16 uploaded=16 failed=0`; segunda pasada no duplica. |
| Gate de imágenes | `check:images --mode=db` PASS. |
| Storefront | Home idéntica en `local` y `db`; `next/image` responde 200; E2E verdes; CLS < 0,1. |
| Accesibilidad | axe 2.2 AA (0 críticas/serias). |
| Seguridad | `forge-sentinel` OK; admin deshabilitado si falta cualquier criterio. |

---

## 6. Rollback

| Situación | Acción | Tiempo |
|---|---|---|
| El Home se ve mal en `db` | `AppConfig.home_media_source = "local"` (o env) | < 2 min, sin redeploy. |
| Admin problemático | `MEDIA_ADMIN_ENABLED=false` | 2–5 min. |
| Objetos huérfanos en R2 | `npm run media:reconcile -- --delete --yes` | inmediato. |
| Migración | `down.sql` solo si las tablas están vacías; si no, forward-fix. | — |

---

## 7. Deuda de go-live (resuelta o acotada; no bloquea el merge)

- **M1 (sentinel):** contador agregado por IP + backoff exponencial en login. **Aceptada como deuda acotada** (admin deshabilitado por defecto + WAF cuando exista dominio). Debe cerrarse antes de habilitar el admin en producción.
- **Entropía de secretos:** exigir ≥32 bytes a `ADMIN_SESSION_SECRET`/`ADMIN_IP_HASH_SALT` al cargar configuración.
- **Gitleaks:** añadir reglas para `ADMIN_SESSION_SECRET`, `ADMIN_IP_HASH_SALT`, `ADMIN_PASSWORD_HASH`, `DATABASE_URL`.
- **`scripts/refresh-media-urls.mjs`:** regenera `Media.url` al cambiar de host (lo usa OG).
- **`nosniff` por objeto:** requiere dominio propio o Worker; el preflight lo reporta como `warn`.
- **Auditoría:** grant append-only en PostgreSQL + exportación diaria a R2/WORM.
- **Node:** planificar Node ≥ 22 antes de enero-2027 (AWS SDK v3).
- **Menores del review:** `addHero` con posición no contigua, paginación del admin, `priority` del banner, validación de longitud de `ADMIN_USERNAME`.

---

## 8. Evidencia del ensayo local (13-dic-2026, sin credenciales)

| Paso | Resultado |
|---|---|
| `prisma migrate deploy` (PostgreSQL desechable) | ✅ 2 migraciones expand-only |
| `BACKFILL_STORAGE=memory node prisma/backfill-home-media.mjs` | ✅ `assets=16 uploaded=16 failed=0 sanitized=1.83 MiB` |
| `check:images --mode=db` | ✅ PASS (16 asignaciones, 0 duplicados) |
| `check:images --mode=local` | ✅ PASS (gate de asignaciones omitido con aviso) |
| `media:preflight` (sin creds) | ⚠️ Falla solo por credenciales ausentes; `csp-host` PASS |
| Suite unit / typecheck / lint | ✅ 462 / verde / verde |

**Conclusión:** el cableado está verificado; solo resta ejecutar con las credenciales reales.

---

## 9. Hallazgo y corrección: granularidad de tokens R2 (13-dic-2026)

**Hallazgo.** El diseño original (DD-MEDIA-01 §4.3.3 y el preflight) pedía un token S3 de app «sin `ListBucket`», una granularidad que existe en AWS S3 (IAM) pero **no en Cloudflare R2**. R2 solo ofrece cuatro niveles de token S3 (`Admin Read & Write`, `Admin Read only`, `Object Read & Write`, `Object Read only`) y **todos los Object-level ya incluyen `ListObjectsV2`**. Además, los tokens Object **no funcionan contra la API REST de Cloudflare** (`api.cloudflare.com`): para esa API se requiere un **Cloudflare API token** con permiso **Account → R2 → Read/Edit**.

**Corrección aplicada.**
- `scripts/preflight-media.mjs`: `token-scope` pasa de `fail` a **`warn`** cuando `ListObjectsV2` tiene éxito, explicando que el control equivalente es el **alcance del token a un solo bucket**. Un `AccessDenied` sigue reportando `pass`.
- `scripts/preflight-media.mjs`: nueva sonda **`token-bucket-scope`** con `ListBuckets` que verifica que el token **no sea Admin account-wide**: un token Admin puede listar buckets (`warn`); si `ListBuckets` se deniega, no es Admin (`pass`). **Limitación honesta:** `ListBuckets` es un permiso Admin, por lo que un token **Object con alcance «all buckets»** tampoco puede listar y queda como `pass`; la verificación del scope real («Apply to specific buckets only») **sigue siendo un control manual documentado**. Evidencia real (13-dic-2026): `ListBuckets denied`.
- `.env.example` y esta acta: `R2_API_TOKEN` se documenta como **Cloudflare API token (Account → R2 → Read**; `Edit` solo para `reconcile --delete`); el token S3 como **Object Read & Write scoped a un bucket**.
- Tests actualizados en `tests/unit/preflight-media.test.ts`.

**Control compensatorio.** Crear el token S3 con **«Apply to specific buckets only»** y seleccionar únicamente `adriana-media-staging` (nunca «all buckets»). Ese es el blast-radius real en R2.

**Pendiente de credenciales del cliente.**
- `R2_API_TOKEN` válido (hoy: `Invalid API Token`).
- Confirmar que el token S3 está scoped a un solo bucket.

**Referencia:** `developers.cloudflare.com/r2/api/tokens` (Permissions) y `developers.cloudflare.com/r2/api/s3/tokens` (nota «Object-level API tokens fail against the REST API»).

---

## 10. Hallazgo y corrección: hash bcrypt en `.env` local (14-dic-2026)

**Hallazgo.** Next (`@next/env` + dotenv-expand) **expande `$` en los valores del `.env`**. Un hash bcrypt (`$2b$12$…`) pierde sus `$` y queda vacío o corrupto: el login devuelve `500 "The admin is not configured"` o `401`. Las comillas simples **no** lo protegen, porque dotenv las elimina antes de expandir.

**Corrección.** En el `.env` local, escapar cada `$` como `\$`:

```dotenv
ADMIN_PASSWORD_HASH=\$2b\$12\$...
```

En **Vercel/CI** la variable se inyecta directamente en `process.env` y **no** lleva escape.

**Verificación.** Login local con el hash escapado → `200` y cookie `__Host-admin_session` (14-dic-2026); el log de depuración confirmó `hashLen=60`.

**Deuda menor (recomendada):** validar en caliente que `ADMIN_PASSWORD_HASH` parezca bcrypt (`/^\$2[aby]\$\d{2}\$/`) para detectar un hash corrupto al instante y no como un `401` silencioso.
