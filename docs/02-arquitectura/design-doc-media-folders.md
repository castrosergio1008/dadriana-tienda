# Design Doc: Carpetas de imágenes en el admin de medios (`MediaFolder`)

| Campo | Valor |
|---|---|
| **ID** | DD-MEDIA-02 |
| **Autor** | `forge-architect` (Staff Engineer, APEX FORGE) |
| **Estado** | **Approved** — aprobado por `apex-forge` (Comandante), Q1–Q6 adoptadas según recomendación del arquitecto. |
| **Fecha** | 25 de diciembre de 2026 |
| **Decisor** | `apex-forge` (Comandante) |
| **Alcance** | v1 **additive/expand** sobre el panel `/admin/media`: organizar imágenes en carpetas planas, crear/editar/borrar carpetas, asignar/mover imágenes y filtrar la galería |
| **Stack** | Next.js 15 (`>=15.5.29 <16`, App Router) · React 19 · TypeScript strict · Tailwind CSS v4 · Prisma 6.19.3 + PostgreSQL · Vitest · Playwright (`package.json:28-52`). Sin dependencias nuevas. |
| **Relacionados** | `design-doc-media-admin-r2.md` (DD-MEDIA-01, manda en auth/CSRF/rate-limit/audit/storage), `design-doc-product-lines.md` (DD-PROD-LINE-01: convenciones de slug parcial, RNF-PL-03, filtro `?line=`), `design-doc-catalogo-v2.md` (DD-CAT-03 D-V2-12) |
| **Idioma** | Documento y copy al cliente en español; código, comentarios, contratos API y mensajes de commit en inglés (`AGENTS.md`) |

---

## Resumen ejecutivo (español, para el cliente)

Hoy `/admin/media` muestra todas las imágenes en una galería plana, sin forma de agruparlas. El cliente pide **crear carpetas para dar orden a las imágenes**.

La decisión central es **expandir el modelo sin tocar nada existente de forma destructiva**: una tabla nueva `media_folders` y una columna **nullable** `media.folderId`. Las imágenes actuales quedan automáticamente en «Sin carpeta» (`folderId IS NULL`), sin backfill ni interrupción. Cada imagen pertenece **a lo sumo a una carpeta** (no etiquetas N:M ni rutas de texto), las carpetas son **planas en v1**, y el slug es único entre carpetas activas con la misma convención que marcas, categorías y líneas: borrar lógico libera el slug.

Se añaden endpoints REST bajo `/api/v1/media/folders` (heredan automáticamente la autenticación, CSRF, rate limit y auditoría con hash chain ya existentes), un selector de carpeta en la subida y en cada tarjeta, un filtro `?folder=<slug|none>` y un panel de carpetas con conteo de imágenes. Al borrar una carpeta con imágenes, el sistema **bloquea con `409 FOLDER_IN_USE`** y ofrece reasignarlas en la misma transacción a «Sin carpeta» o a otra carpeta: nunca se borran imágenes ni se rompen los slots de Home, banners de línea ni galerías de producto.

---

## 1. Contexto y problema

### 1.1 Qué existe hoy (verificado en el repo)

| Hecho | Evidencia |
|---|---|
| `Media` es la biblioteca canónica: `storageKey`, `url` materializado, `mimeType`, dimensiones, `bytes`, `alt`, `checksum`, `idempotencyKey`; **no tiene columna de carpeta**. `MediaAssignment` liga medios a slots de Home y galerías de producto; `ProductLine.bannerMediaId` referencia `Media` con `RESTRICT`. | `prisma/schema.prisma:43-95`, `prisma/schema.prisma:176-200` |
| `GET /api/v1/media` usa cursor `(createdAt DESC, id DESC)`, `limit`, `slot` y `toMediaDto`; `POST /api/v1/media` valida mime/4 MiB/idempotencia, sanitiza con `sharp`, sube a R2 y audita `media.upload`. | `app/api/v1/media/route.ts:45-106`, `app/api/v1/media/route.ts:108-298`, `lib/media-pagination.ts:99-105`, `lib/media-content.ts:305-329` |
| `PATCH /api/v1/media/[id]` **exige `alt`** en el cuerpo (`422 INVALID_ALT`) y audita `media.alt`; `DELETE /api/v1/media/[id]` borra **primero el objeto de almacenamiento** y luego la fila, con pre-check `MEDIA_ASSIGNED` y fallback ante violación de FK. | `app/api/v1/media/[id]/route.ts:55-127`, `app/api/v1/media/[id]/route.ts:129-242`, `lib/media-content.ts:583-592` |
| Guard y middleware protegen `/api/v1/media` y `/api/v1/media/:path*`; las mutaciones exigen sesión + `x-admin-request: 1` + `Origin`/`Sec-Fetch-Site` same-origin. `PUBLIC_API_ROUTES` solo permite `POST` a reviews. | `middleware.ts:36-50`, `lib/admin-guard.ts:23-29`, `lib/admin-guard.ts:36-38`, `lib/admin-guard.ts:121-173`, `lib/media-route-utils.ts:122-155` |
| Rate limit `apiPerTokenPerMinute = 120/min` por `jti` y `uploadPerSessionPerHour = 20/h`; envelope `{ok,data}` / `{ok,error}` con `NO_STORE_HEADERS`; `writeAudit` mantiene hash chain dentro de `$transaction`. | `lib/media-rate-limit.ts:7-13`, `lib/media-route-utils.ts:158-169`, `lib/admin-errors.ts:10-15`, `lib/admin-errors.ts:75-124`, `lib/media-route-utils.ts:442-463` |
| Convención de slug único **parcial** `WHERE deleted_at IS NULL` en SQL para liberar slug al borrar lógico (DD-CAT-03 D-V2-12); `uniqueTargetFields` ya reconoce cualquier constraint que contenga `slug` (`media_folders_slug_key` incluido). | `prisma/schema.prisma:141-158`, `prisma/schema.prisma:225-249`, `prisma/migrations/20261223000001_add_product_lines/migration.sql:38-40`, `lib/media-route-utils.ts:286-351` |
| Patrón de listado admin con cursor y `groupBy` para conteos: `GET /api/v1/lines`; filtro `?line=none` / `?line=<slug>` con `404 LINE_NOT_FOUND` para slug desconocido. | `app/api/v1/lines/route.ts:41-121`, `app/api/v1/products/route.ts:58-79`, `docs/02-arquitectura/design-doc-product-lines.md:686-703` |
| Migraciones `YYYYMMDDHHMMSS_nombre/{migration.sql,down.sql}`, snake_case + `@map` en tablas nuevas, columnas nuevas `TIMESTAMP(3)`, sin inventar filas; CI aplica `npx prisma migrate deploy` sobre PG16 efímero; el harness de integración usa **lista explícita** de migraciones y `DROP` en orden de FK. | `prisma/migrations/20261223000001_add_product_lines/migration.sql:15-58`, `tests/integration/helpers/media-admin-harness.ts:24-113`, `.github/workflows/ci.yml:324`, `.github/workflows/ci.yml:491-534` |
| Contratos exactos que condicionan la compatibilidad: `tests/integration/media-list.integration.test.ts:151-162` assertiona **las 10 claves exactas** de `MediaDto`; `tests/admin-e2e/admin.spec.ts:255-267,313-325` mocks `MediaItem` sin campos nuevos; `MediaGallery.tsx` ya tiene `aria-live="polite"`, `role="alert"`, `aria-label` único por tarjeta y estados loading/error/empty. | `lib/admin-api.ts:16-28`, `lib/admin-api.ts:270-341`, `app/admin/(dashboard)/media/MediaGallery.tsx:196-452`, `tests/admin-e2e/admin.spec.ts:208-221,229-245` |
| Stack verificado: Next.js 15, React 19, Tailwind v4, Prisma 6.19.3; `lucide-react` **no está instalado** y la galería usa botones de texto. No hay salida del stack ni evaluación de versión mayor pendiente. | `package.json:28-52`, `app/admin/(dashboard)/media/MediaGallery.tsx` |

### 1.2 Historia de usuario y problema

- **Como operadora del panel**, quiero crear carpetas (p. ej. «Productos», «Campañas», «Banners Home»), asignar imágenes al subirlas o moverlas desde la galería, y filtrar por carpeta o «Sin carpeta», **para** encontrar y mantener ordenado el catálogo de imágenes sin revisar toda la biblioteca.
- **Problema**: sin contenedor persisted, la organización depende de la memoria o de nombres de archivo; añadir etiquetas N:M o rutas de texto crearía ambigüedad (una imagen en varias carpetas) y requeriría reescribir referencias en cada cambio, sin integridad referencial.

---

## 2. No-objetivos

| # | No se hace en v1 | Por qué | Dónde se reevalúa |
|---|---|---|---|
| N-MF-1 | **Carpetas anidadas / subcapertas / árbol (`parentId`, `path`, `depth`)**. | El pedido es «crear carpetas»; una jerarquía multiplica reglas de borrado, slug y UI sin beneficio demostrado. | v2 si la operadora reporta necesidad |
| N-MF-2 | **Múltiples carpetas por imagen (tags, tabla N:M)**. | Una imagen tiene un único contenedor; el filtro y el conteo siguen siendo inequívocos y la FK lo garantiza en BD. | Solo si cambia la regla de negocio |
| N-MF-3 | **Rutas de texto / directorios en `storageKey`, mover objetos en R2**. | `url` es materialización de `storageKey` (`prisma/schema.prisma:43-45`); reorganizar carpetas de UI no debe tocar almacenamiento ni invalidar URLs ni CDN. | Nunca para organización de UI |
| N-MF-4 | **Borrado en cascada de imágenes al borrar una carpeta**. | Riesgo de pérdida irreversible de activos usados en Home/ProductLine/ProductGallery. Se bloquea o se reasigna (§4.3). | — |
| N-MF-5 | **Selección múltiple / mover en bloque desde la galería**. | v1 mueve una imagen por petición `PATCH`; el límite de 120 req/min cubre el uso administrativo normal. | v2 si el volumen lo justifica |
| N-MF-6 | **Cambiar slots `MediaAssignment`, `ProductLine.bannerMediaId`, `MediaGallery` de producto ni el flujo público**. | `MEDIA_ASSIGNED` y RNF-F2-01 siguen mandando; la carpeta es metadato de organización, no de publicación. | — |
| N-MF-7 | **Filtro por carpeta en storefront ni URLs públicas `/carpeta/<slug>`**. | El alcance es estrictamente `/admin/media`. | DD de storefront si se requiere |
| N-MF-8 | **Nuevo bucket de rate limit, nueva dependencia ni cambio en `middleware.ts`/`admin-guard.ts`**. | Se reutiliza la infraestructura existente; menos superficie de riesgo. | — |
| N-MF-9 | **Batch de carpetas iniciales ni datos inventados en la migración**. | Igual que DD-PROD-LINE-01 §4.4: la migración no inserta filas; el cliente crea sus carpetas en el admin. | Operación manual del cliente |

---

## 3. Requerimientos

### 3.1 Funcionales

| ID | Requerimiento |
|---|---|
| RF-MF-01 | Entidad `MediaFolder` → tabla `media_folders` con `id`, `name`, `slug`, `description?`, `position`, `createdAt`, `updatedAt`, `deletedAt`. |
| RF-MF-02 | `media.folderId` **nullable** con FK a `media_folders(id)` `ON DELETE RESTRICT ON UPDATE CASCADE` + índice. Toda imagen existente queda en «Sin carpeta» sin backfill. |
| RF-MF-03 | `slug` único **parcial** `WHERE deleted_at IS NULL`; `name` obligatorio (1..120 tras trim); `description` ≤400; `position` entero 0..10000 por defecto 0; slug explícito opcional o propuesto desde `name` (NFD, kebab-case, `^[a-z0-9]+(?:-[a-z0-9]+)*$`, ≤140). Sin auto-sufijo: conflicto devuelve `409`. |
| RF-MF-04 | CRUD admin: `GET /api/v1/media/folders`, `GET/PATCH/DELETE /api/v1/media/folders/[id]`, `POST /api/v1/media/folders`; borrado **lógico** (`deletedAt`), con `imageCount` en el listado. |
| RF-MF-05 | Asignación de imagen: campo opcional `folder` en `POST /api/v1/media` (multipart) y `PATCH /api/v1/media/[id]` (JSON), además de filtro `?folder=<slug|none>` en `GET /api/v1/media` combinable con `?slot=` y cursor. |
| RF-MF-06 | Borrar carpeta con imágenes: `409 FOLDER_IN_USE` salvo reasignación explícita `reassignTo` (`null`/`'none'` → «Sin carpeta», o slug/UUID de otra carpeta activa) aplicada **atómicamente** en la misma transacción que el borrado lógico. |
| RF-MF-07 | Toda mutación de carpeta y todo cambio de `media.folderId` escribe `AdminAudit` (`before`/`after`, `userAgent`, `ipHash`) conservando la hash chain SEC-017. |
| RF-MF-08 | La carpeta **nunca bloquea** `DELETE /api/v1/media/[id]`; los controles `MEDIA_ASSIGNED` (slots/banners/galerías) y mime/4 MiB/idempotencia no cambian. |

### 3.2 No funcionales

| ID | Requerimiento | Umbral / evidencia |
|---|---|---|
| RNF-MF-01 | **Expand-only**: `migration.sql` + `down.sql`, sin `NOT NULL` destructivo, sin `db push`, sin backfill. | Revisión `forge-reviewer` + `prisma migrate deploy` en CI |
| RNF-MF-02 | **Compatibilidad de tests**: `folder` es opcional en `MediaRow`/`MediaDto`/`MediaItem` y `toMediaDto` solo emite la clave cuando la fila trae la relación; la actualización intencional del test de claves exactas se documenta en §4.6 y §7. | `npm test`, `npm run test:integration`, `test:e2e:admin` en verde |
| RNF-MF-03 | **Alineación Prisma ↔ SQL**: `slug` sin `@unique` (índice parcial SQL-only); índices declarativos (`@@index`) idénticos a los del migration; `prisma migrate diff` limpio. | Gate de migración / `forge-reviewer` |
| RNF-MF-04 | **Seguridad**: hereda sesión, `x-admin-request`, Origin/Sec-Fetch-Site, `NO_STORE_HEADERS`, rate limit 120/min y `routeErrorResponse` sin filtrar `storageKey`, stack traces ni PII. | Tests de guard/CSRF/429 + `forge-sentinel` |
| RNF-MF-05 | **Rendimiento**: ≤100 carpetas y ≤1000 imágenes en el horizonte cercano; el filtro usa `media_folderId_idx`, el listado de carpetas usa `groupBy` único para `imageCount`, sin N+1. | `EXPLAIN` + test de conteo de queries |
| RNF-MF-06 | **Accesibilidad WCAG 2.2 AA**: `<label>` en todos los campos y selects, `aria-label` único por acción, `aria-live="polite"` para cambios, `role="alert"` para errores, foco visible, `prefers-reduced-motion`, animaciones CSS-first (Tailwind v4), sin dependencias de animación. | axe 2.2 AA a 375/1440 (`forge-qualis`) |
| RNF-MF-07 | **Reversibilidad** en 3 pasos (UI → API → `down.sql` con aprobación del Comandante); cero datos de cliente destruidos por el despliegue. | §8 |
| RNF-MF-08 | **Idioma**: código/comentarios en inglés; copy y documento en español; nuevos códigos de error en `ApiErrorCode` y `ADMIN_ERROR_MESSAGES`. | `forge-reviewer` |

### 3.3 Restricciones heredadas

- DD-MEDIA-01 manda en `Media`, `MediaAssignment`, storage-first delete, `MEDIA_ASSIGNED`, SEC-011 (rate limit) y SEC-017 (audit hash chain).
- DD-CAT-03 D-V2-12 y DD-PROD-LINE-01: borrado lógico + slug parcial; `AdminAudit` append-only sin PII.
- `AGENTS.md`: TypeScript strict sin `any`, Conventional Commits, sin commit/push sin petición explícita, CI siempre en verde.

---

## 4. Solución propuesta

### 4.1 Modelo de datos (mermaid)

```mermaid
erDiagram
    MEDIA_FOLDERS {
        UUID id PK
        VARCHAR name
        VARCHAR slug UK "parcial WHERE deleted_at IS NULL"
        TEXT description
        INT position
        TIMESTAMP created_at
        TIMESTAMP updated_at
        TIMESTAMP deleted_at
    }
    MEDIA {
        UUID id PK
        UUID folderId FK "nullable, RESTRICT"
        VARCHAR storage_key UK
        VARCHAR url
        VARCHAR mime_type
        INT bytes
        VARCHAR checksum
    }
    MEDIA_ASSIGNMENTS {
        UUID id PK
        UUID mediaId FK "CASCADE"
    }
    PRODUCT_LINES {
        UUID id PK
        UUID bannerMediaId FK "RESTRICT"
    }
    MEDIA_FOLDERS ||--o{ MEDIA : "folderId (0..N media)"
    MEDIA ||--o{ MEDIA_ASSIGNMENTS : "mediaId"
    MEDIA ||--o{ PRODUCT_LINES : "bannerMediaId"
```

**Prisma (contract sketch, `prisma/schema.prisma`):**

```prisma
model MediaFolder {
  id          String    @id @default(uuid()) @db.Uuid
  name        String    @db.VarChar(120)
  slug        String    @db.VarChar(140) // SQL-only partial unique index
  description String?   @db.Text
  position    Int       @default(0)
  createdAt   DateTime  @default(now()) @map("created_at")
  updatedAt   DateTime  @updatedAt @map("updated_at")
  deletedAt   DateTime? @map("deleted_at")

  media Media[]

  @@index([position, createdAt(sort: Desc), id(sort: Desc)], map: "media_folders_position_created_at_id_idx")
  @@map("media_folders")
}

// Inside existing model Media:
//   folderId String?      @db.Uuid
//   folder   MediaFolder? @relation(fields: [folderId], references: [id], onDelete: Restrict, onUpdate: Cascade)
//   @@index([folderId], map: "media_folderId_idx")
```

**Por qué gana**: una FK nullable da integridad referencial en la propia BD (`ON DELETE RESTRICT` impide borrar físicamente una carpeta con imágenes aunque un script se salte la API), el filtro y el conteo son una sola columna indexada, y `NULL` representa «Sin carpeta» sin filas sentinel inventadas. No hay reescritura de `storageKey`/`url` (N-MF-3).

### 4.2 Contrato REST

Todos los endpoints llevan el prefijo `/api/v1/media/folders`, por lo que **heredan** `middleware.ts:36-50` y `lib/admin-guard.ts:23-29` sin modificarlos. Respuestas siempre con `NO_STORE_HEADERS` y envelope `okEnvelope`/`errorEnvelope`. `export const runtime = 'nodejs'; export const maxDuration = 30;` en cada handler.

| Método y ruta | Auth / CSRF / rate limit | Request | Response 2xx | Errores |
|---|---|---|---|---|
| `GET /api/v1/media/folders` | `authenticateRead` + `enforceApiRateLimit` | `?limit=` (1..100, default 50), `?cursor=` (nuevo `encodeFolderCursor`/`decodeFolderCursor` sobre `(position, createdAt, id)`, base64url, sin offset), `?q=` (≤100, coincides `name`/`slug` insensible a mayúsculas) | `200 { items: MediaFolderDto[], nextCursor }`, orden `[position asc, createdAt desc, id desc]`, `deletedAt: null`, `imageCount` por un `groupBy` | `422 INVALID_REQUEST` (cursor/parámetros malformados) |
| `POST /api/v1/media/folders` | `authenticateMutation` (sesión + `x-admin-request` + Origin same-origin) + `enforceApiRateLimit` | JSON `{ name, slug?, description?, position? }` | `201 MediaFolderDto` | `422 INVALID_FOLDER`, `422 INVALID_SLUG`, `409 FOLDER_SLUG_CONFLICT`, `401/403/429` |
| `GET /api/v1/media/folders/[id]` | `authenticateRead` + rate limit | `id` UUID | `200 MediaFolderDto` | `422 INVALID_FOLDER`, `404 FOLDER_NOT_FOUND` |
| `PATCH /api/v1/media/folders/[id]` | `authenticateMutation` + rate limit | JSON parcial `{ name?, slug?, description?, position? }` | `200 MediaFolderDto` | `422 INVALID_FOLDER`, `422 INVALID_SLUG`, `409 FOLDER_SLUG_CONFLICT`, `404 FOLDER_NOT_FOUND` |
| `DELETE /api/v1/media/folders/[id]` | `authenticateMutation` + rate limit | JSON opcional `{ reassignTo?: string \| null }` (`null`/`'none'` o slug/UUID de carpeta activa) | `200 { ok: true, data: { deleted: true, reassignedCount: number } }` | `422 INVALID_FOLDER`, `404 FOLDER_NOT_FOUND`, `409 FOLDER_IN_USE`, `404 FOLDER_NOT_FOUND` si destino inexistente |
| `GET /api/v1/media` (extendido) | existente | `?folder=<slug\|none>` adicional a `limit`/`cursor`/`slot` | `200` igual que hoy + `folder` por ítem | `404 FOLDER_NOT_FOUND` para slug inválido/desconocido (mirrors `?line=` en `app/api/v1/products/route.ts:58-79`) |
| `POST /api/v1/media` (extendido) | existente (`+uploadPerSessionPerHour`) | multipart `folder` opcional (`slug`, `'none'` o UUID) | `201` igual que hoy + `folder` | `404 FOLDER_NOT_FOUND`, `422 INVALID_FOLDER`; sin `folder` → `folderId: null` |
| `PATCH /api/v1/media/[id]` (extendido) | existente | JSON `{ alt?: string\|null, folder?: string\|null }`, al menos una clave | `200` igual que hoy + `folder` | `422 INVALID_REQUEST` si vacío, `422 INVALID_ALT`, `422 INVALID_FOLDER`, `404 FOLDER_NOT_FOUND`, `404 NOT_FOUND` (media) |

**DTOs (allowlist, sin `storageKey`, sin `deletedAt`, sin PII):**

```ts
type MediaFolderRef = { id: string; name: string; slug: string };
type MediaFolderDto = {
  id: string; name: string; slug: string; description: string | null;
  position: number; imageCount: number;
  createdAt: string; updatedAt: string; // ISO, como ProductLineDto
};
// En MediaDto (opcional en el tipo; emitido por los handlers de media):
//   folder?: MediaFolderRef | null;  // null = "Sin carpeta"
```

**Auditoría (`writeAudit`, `lib/media-route-utils.ts:442-463`)**: acciones `folder.create`, `folder.update`, `folder.delete`, `media.folder`, más `media.upload` (añade `folderId`/`folderSlug` al `after`) y `media.alt` sin cambios. `before`/`after` son snapshots de metadatos sin `storageKey`. `userAgent`/`ipHash` se obtienen con `readUserAgent`/`hashIp` como en `app/api/v1/media/[id]/route.ts:92-110`.

**Nuevos códigos en `ApiErrorCode` (`lib/admin-errors.ts:17-73`) y copy en `ADMIN_ERROR_MESSAGES` (`lib/admin-api.ts:270-329`)**: `FOLDER_NOT_FOUND`, `FOLDER_IN_USE`, `FOLDER_SLUG_CONFLICT`, `INVALID_FOLDER`. `isSlugUniqueViolation` (`lib/media-route-utils.ts:348-351`) **ya reconoce** `media_folders_slug_key` porque `uniqueTargetFields` añade `slug` cuando el nombre de la constraint lo contiene (`lib/media-route-utils.ts:296-327`): sin cambios necesarios, se valida con test.

### 4.3 Reglas de negocio y decisiones

| Decisión | Regla | Justificación |
|---|---|---|
| **D-MF-01 Un contenedor** | `media.folderId` nullable + FK `RESTRICT`; sin tabla puente | N-MF-2; integridad en BD y filtro indexado |
| **D-MF-02 Slug y borrado lógico** | `deleted_at` no nulo saca la carpeta de listados, filtros, upload y move; el índice parcial libera el slug para reutilización (D-V2-12) | Coherencia con `Brand`/`Category`/`ProductLine`; el histórico queda en `AdminAudit.before/after` |
| **D-MF-03 Borrado con imágenes** | Pre-check `media.count({ where: { folderId } })` dentro de `$transaction`; si >0 sin `reassignTo` → `409 FOLDER_IN_USE`. Con `reassignTo`: `tx.media.updateMany` + `tx.mediaFolder.update({ deletedAt: now })` + `writeAudit`, todo atómico; `P2003` inesperado → `409`/`404` controlado | Nunca pérdida de imágenes; una sola transacción evita huérfanos si entra un upload concurrente |
| **D-MF-04 Slots, banners y asignaciones** | La carpeta **no interviene** en `MediaAssignment`, `ProductLine.bannerMediaId`, `assertMediaNotAssigned` ni en el storage-first delete de `DELETE /api/v1/media/[id]` | Un medio puede pertenecer a una carpeta organizativa y simultáneamente estar asignado a Home; borrar el medio sigue exigiendo desasignarlo primero (`MEDIA_ASSIGNED`, `app/api/v1/media/[id]/route.ts:147-228`) |
| **D-MF-05 mime/size/idempotencia** | Sin cambios: `MEDIA_LIMITS.maxBytes` 4 MiB, `sanitizeImage`, `idempotencyKey` (`app/api/v1/media/route.ts:126-163`) | RF-MF-08; el campo `folder` se valida **antes** de `sharp` para fallar barato |
| **D-MF-06 Mover imagen** | Relajar `PATCH /api/v1/media/[id]`: `alt` pasa a opcional si `folder` está presente; auditoría separada `media.folder` (y `media.alt` si cambió `alt`) en la misma transacción | Reutiliza auth/CSRF/rate-limit/audit; ningún test existente exige el `422 INVALID_ALT` por ausencia de `alt` (`tests/integration/media-admin.integration.test.ts:617-691`) |
| **D-MF-07 Filtrar** | `?folder=none` → `{ folderId: null }`; `?folder=<slug>` resuelve carpeta con `deletedAt: null` → `{ folderId: id }`; desconocido/malformado → `404 FOLDER_NOT_FOUND`; se compone con `?slot=` y cursor en `where` | Espejo exacto de `?line=` (`app/api/v1/products/route.ts:58-79`), sin confundir typo con «sin carpeta» |
| **D-MF-08 Límites de entrada** | `name` 1..120 trim, `description` ≤400, `position` entero 0..10000, `slug` ≤140 `^[a-z0-9]+(?:-[a-z0-9]+)*$`; propuesta con NFD + kebab-case desde `name`, fallback `'carpeta'` (no `'producto'` de `proposeSlug` en `lib/product-catalog.ts:301-310`) | Validación estricta en servidor, sin depender del formulario |

### 4.4 Migración additive y rollback (contract sketch)

Carpeta nueva: `prisma/migrations/20261225120000_add_media_folders/{migration.sql,down.sql}` (posterior a `20261223000001_add_product_lines`).

```sql
-- migration.sql (expand-only; no INSERTs: existing media keeps folderId IS NULL)
CREATE TABLE "media_folders" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "description" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "media_folders_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "media_folders_slug_key"
    ON "media_folders"("slug") WHERE "deleted_at" IS NULL;
CREATE INDEX "media_folders_position_created_at_id_idx"
    ON "media_folders"("position", "created_at" DESC, "id" DESC);

ALTER TABLE "media" ADD COLUMN "folderId" UUID;
CREATE INDEX "media_folderId_idx" ON "media"("folderId");
ALTER TABLE "media" ADD CONSTRAINT "media_folderId_fkey"
    FOREIGN KEY ("folderId") REFERENCES "media_folders"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
```

```sql
-- down.sql (destructivo para metadatos de carpetas: requiere aprobación del Comandante)
ALTER TABLE "media" DROP CONSTRAINT "media_folderId_fkey";
DROP INDEX IF EXISTS "media_folderId_idx";
ALTER TABLE "media" DROP COLUMN "folderId";
DROP TABLE IF EXISTS "media_folders";
```

**Compatibilidad con CI y el harness (mismo PR):**
1. Añadir `'20261225120000_add_media_folders/migration.sql'` al **final** del array `migrations` en `applyMediaSchema` (`tests/integration/helpers/media-admin-harness.ts:25-40`).
2. Añadir `DROP TABLE IF EXISTS "media_folders" CASCADE;` al bloque `drop` **antes** de `DROP TABLE IF EXISTS "media" CASCADE;` (`tests/integration/helpers/media-admin-harness.ts:44-72`): `media.folderId` referencia `media_folders`.
3. Añadir `await prisma.mediaFolder.deleteMany({});` en `resetMediaData` **después** de `await prisma.media.deleteMany({});` (`tests/integration/helpers/media-admin-harness.ts:92-113`): `media` tiene FK `RESTRICT` hacia `media_folders`, así que las carpetas se borran al final, nunca antes. `app_config` sigue intacto.
4. `postinstall: prisma generate` (`package.json:26`) regenera el cliente; CI aplica la migración con `npx prisma migrate deploy` (`.github/workflows/ci.yml:324,530`) y `prisma/fixtures.mjs` no se toca (solo siembra `app_config`).
5. Verificar `prisma migrate diff` limpio contra la shadow DB: el índice parcial es SQL-only (igual que `brands_slug_key`/`product_lines_slug_key`), y los índices declarativos coinciden 1:1.

### 4.5 Plan de UI en `/admin/media`

Archivo principal: `app/admin/(dashboard)/media/MediaGallery.tsx:1-452` (client component). Sin dependencias nuevas (`lucide-react` no está instalado; se reutilizan botones de texto y utilidades Tailwind v4 existentes).

| Zona | Cambio | Estados y a11y |
|---|---|---|
| Panel de carpetas (nuevo, encima/al lado de la galería) | `GET /api/v1/media/folders`; entradas «Todas», «Sin carpeta» (`?folder=none`) y una por carpeta con `name` + `imageCount` | Skeleton/loading, `role="alert"` + reintento en error, empty state «Aún no hay carpetas» con CTA «Nueva carpeta», `aria-current` en la activa |
| Alta de carpeta | Formulario inline: `name`, `description` opcional, `position` opcional; envía `POST /api/v1/media/folders`, refresca lista y selecciona la nueva | `<label htmlFor>` en cada campo, botón deshabilitado durante envío, `aria-live="polite"` para «Carpeta creada», error traducido con `apiErrorMessage` (`lib/admin-api.ts:332-341`) |
| Edición de carpeta | Inline: `name`, `slug` (visible), `description`, `position` → `PATCH /api/v1/media/folders/[id]` | `aria-label={`Editar carpeta ${name}`}`, «Guardar»/«Cancelar» con `aria-label` único |
| Borrado de carpeta | Confirmación inline que muestra `imageCount`; si >0, selector «Reasignar imágenes a» (Sin carpeta / otra carpeta) o bloqueo `409 FOLDER_IN_USE` con copy claro → `DELETE` con `{ reassignTo }` | `aria-label={`Eliminar carpeta ${name}`}`, confirmación no nativa y operable por teclado, `role="alert"` para `FOLDER_IN_USE`, `aria-live` para «Carpeta eliminada» |
| Subida (`MediaGallery.tsx:220-262`) | `<select>` «Carpeta destino» (Sin carpeta + activas), enviado como `folder` en `FormData` | `<label htmlFor>`, valor por defecto «Sin carpeta» = 100 % compatible con el flujo actual |
| Tarjetas de galería (`MediaGallery.tsx:307-433`) | Pill con nombre de carpeta o «Sin carpeta» + `<select>` `aria-label={`Carpeta de ${label}`}` → `PATCH /api/v1/media/[id]` `{ folder }`; tras mover, actualizar tarjeta y recargar conteos | Sin duplicar `aria-label` existentes (`admin.spec.ts:229-245`); mensaje `aria-live="polite"`; `prefers-reduced-motion` y transiciones CSS-first |
| Filtro combinado (`MediaGallery.tsx:265-296`) | Estado `folderFilter` (`'ALL' \| 'none' \| slug`) añadido a la query `GET /api/v1/media`, preservando `slot`/búsqueda/cursor y «Cargar más» | `role="search"` existente; empty state «Esta carpeta está vacía»; `aria-live` en resultados |

### 4.6 Compatibilidad deliberada del DTO

`MediaRow`/`MediaDto` (`lib/media-content.ts:115-148`) y `MediaItem` (`lib/admin-api.ts:16-28`) ganan `folder?: MediaFolderRef | null`. `toMediaDto` (`lib/media-content.ts:305-329`) **solo emite la clave `folder` si la fila incluye la relación** (`'folder' in row`), de modo que `tests/unit/media-content.test.ts:165-254` y los mocks `tests/admin-e2e/admin.spec.ts:255-267,313-325` siguen válidos sin cambios.

Los handlers `GET/POST /api/v1/media` y `PATCH /api/v1/media/[id]` pasan a `include: { folder: { select: { id, name, slug } }, assignments: true }`, por lo que la respuesta real **siempre incluye** `folder` (`null` = «Sin carpeta»). Esto exige **una actualización intencional de una línea** en `tests/integration/media-list.integration.test.ts:151-162` (añadir `'folder'` al array de claves esperadas), documentada aquí y en el PR. Se prefiere esto antes que emitir la clave condicionalmente en la API (RNF-MF-02 /Alternativa A de §5): el contrato de red es estable y el consumidor de React no sufre hidratación inconsistente.

### 4.7 Alternativa de arquitectura descartada: endpoints fuera de `/api/v1/media`

Los endpoints de líneas viven bajo `/api/v1/lines`, que **no** está en `middleware.ts:36-50` ni en `PROTECTED_API_PREFIXES` (`lib/admin-guard.ts:23-29`): es un gap preexistente. Anidar bajo `/api/v1/media/folders` hereda toda la protección sin tocar guard ni middleware; en Next.js App Router el segmento estático `folders` tiene precedencia sobre `[id]` y no hay colisión con `PATCH/DELETE /api/v1/media/[id]`.

---

## 5. Alternativas evaluadas

| # | Alternativa | Pros | Contras | Motivo de rechazo |
|---|---|---|---|---|
| A | **Tags / N:M (`media_folder_links`)** | Una imagen en varias carpetas; flexible | No existe «la carpeta de la imagen»; conteos y filtros se duplican; requiere tabla puente + reglas de borrado de enlaces; no aporta lo pedido | RF-MF-01 pide organización, no etiquetado; D-MF-01 gana en simplicidad e integridad |
| B | **Columna de texto `folderPath`/`folder` en `media`** | Sin tabla nueva; migration mínima | Sin integridad referencial; renombrar carpeta reescribe todas las filas; no hay borrado lógico ni slug único; typos silenciosos | Viola principios 1 (correctitud) y 2 (mantenibilidad); N-MF-3 |
| C | **Reutilizar `Category` o `ProductLine` como contenedor de medios** | Aprovecha CRUD existente | Mezcla taxonomía comercial con biblioteca de activos; contamina `path`/`depth`/`productCount`; acopla dominios | Igual que el rechazo de DD-PROD-LINE-01 §5: dominios distintos |
| D | **Borrado en cascada de imágenes al borrar carpeta** | UX de borrado más rápida | Pérdida irreversible de activos; puede fallar por `MEDIA_ASSIGNED` tras borrar el objeto de R2 (storage-first) | Riesgo de datos inaceptable (N-MF-4, D-MF-03) |
| E | **Endpoint dedicado `POST /api/v1/media/[id]/move` en vez de relajar PATCH** | No toca el contrato PATCH | Duplica auth/CSRF/rate-limit/audit y añade una ruta más; dos formas de hacer lo mismo | D-MF-06 reutiliza PATCH con menos superficie; se reabre si el Comandante prefiere separación (§10) |
| F | **Emitir `folder` en `MediaDto` solo si la fila lo trae, sin actualizar el test de claves exactas** | Cero cambios en `media-list.integration.test.ts` | API con forma inconsistente según handler; el consumidor no sabe si la clave existirá | §4.6 elige contrato de red estable + 1 actualización de test |

---

## 6. Riesgos y mitigaciones

| Riesgo | Impacto | Mitigación |
|---|---|---|
| R1. Orden de FK en `applyMediaSchema` / `drop` / `resetMediaData` incorrecto (`media.folderId → media_folders`) | Rompe **toda** la suite de integración y el CI | §4.4 define el orden exacto: `drop` antes de `media`, `resetMediaData` después de `media.deleteMany`; test de migración + `beforeEach` limpio |
| R2. `toMediaDto` añade una clave y rompe `toEqual` de claves exactas | Fallo CI en `media-list.integration.test.ts:151-162` | `folder` opcional en tipo + emisión condicional por presencia de relación; actualización intencional de 1 línea; mocks E2E siguen compilando |
| R3. Carrera entre borrado de carpeta y upload/move concurrente | `P2003` o imágenes huérfanas | Pre-check y `updateMany` + `deletedAt` en una sola `$transaction`; FK `RESTRICT` como red de seguridad; `P2003` mapeado a error controlado |
| R4. Reutilización de slug tras borrado lógico cambia `?folder=<slug>` guardado | Un bookmark apunta a la carpeta nueva | Convención D-V2-12 ya aceptada para `Brand`/`Category`/`ProductLine`; `AdminAudit` conserva el slug histórico; se confirma en §10 |
| R5. Nuevas rutas sin protección por precedencia de rutas o guard | Exposición de CRUD de carpetas | Bajo `/api/v1/media/folders` (hereda `middleware.ts:36-50` + `PROTECTED_API_PREFIXES`); tests de 401/403/429 y CSRF en la nueva ruta |
| R6. Drift `prisma migrate diff` por índice parcial SQL-only | Gate de migración rojo | `slug` sin `@unique`, índices declarativos 1:1 con SQL, mismo patrón que `brands`/`product_lines`; verificación antes del merge |
| R7. UI dispara muchas mutaciones y alcanza 120 req/min | `429 RATE_LIMITED` al mover varias imágenes | v1 mueve una imagen por acción; copy `ADMIN_ERROR_MESSAGES.RATE_LIMITED`; bulk move diferido (N-MF-5) |
| R8. `down.sql` destruye `folderId` de todas las imágenes | Pérdida de organización si se ejecuta sin cuidado | Rollback por capas (§8): solo ejecutar `down.sql` con aprobación explícita del Comandante y tras confirmar que no hay datos de negocio que conservar |

---

## 7. Estrategia de testing

**Unitaria** (`tests/unit/media-folders.test.ts`, `tests/unit/media-content.test.ts`):
- `proposeFolderSlug` (acentos/`ñ`, recorte a 140, fallback `'carpeta'`), `parseFolderPayload`/`parseFolderPatchPayload` (trim, longitudes, `position` entero, slug pattern), `parseFolderListQuery` (cursor, `limit`, `q`), `parseUploadFolder` y resolución de `reassignTo`.
- `toMediaFolderDto` allowlist (sin `deletedAt`, `imageCount` numérico) y `toMediaDto` con/without `folder` (presencia condicional de la clave).
- `isSlugUniqueViolation` frente a `P2002` con `target: 'media_folders_slug_key'`.

**Integración** (`tests/integration/media-folders.integration.test.ts`, con `applyMediaSchema`, `installTestRuntime`, `InMemoryStorageAdapter`, `adminHeaders`, `jsonRequest` de `media-admin-harness.ts:24-165`):
- CRUD + `imageCount` + `AdminAudit` (`folder.create/update/delete`) y validez de la hash chain.
- Auth: 401 sin cookie, 403 sin `x-admin-request` u Origin cruzado, 429 al agotar 120/min, 423 si `MEDIA_ADMIN_ENABLED=false`.
- Slug: duplicado activo `409 FOLDER_SLUG_CONFLICT`, reutilización tras borrado lógico, fallback `P2002`; `422 INVALID_SLUG`; `404 FOLDER_NOT_FOUND` en `[id]` borrada.
- Borrado con imágenes: `409 FOLDER_IN_USE`; `reassignTo: null` → `folderId: null`; `reassignTo: <slug>` → move atómico + `reassignedCount`; destino inválido → `404/422`; carpeta borrada no aparece en listado, `?folder=`, upload ni move.
- Media: `?folder=none|<slug>` combinado con `?slot=` y cursor; `404 FOLDER_NOT_FOUND` para slug desconocido; upload con `folder` y sin `folder`; `PATCH` mueve, mueve+edita `alt`, rechaza cuerpo vacío (`422`), audita `media.folder`/`media.alt`; `DELETE /api/v1/media/[id]` de imagen en carpeta funciona y `MEDIA_ASSIGNED` sigue bloqueando imágenes asignadas.
- Aislamiento: `resetMediaData` deja `app_config` intacto y limpia `media` antes que `media_folders`; storage en memoria fresco por test.

**Admin E2E + a11y** (`tests/admin-e2e/media-folders.spec.ts` y/o extensión de `admin.spec.ts`, sobre la BD migrada con `npx prisma migrate deploy`, `ci.yml:530`):
- Flujo completo: crear carpeta → subir imagen a la carpeta → filtrar por carpeta y por «Sin carpeta» → mover imagen desde tarjeta → editar carpeta → intentar borrar con imagen (ver `409`/copy) → reasignar y borrar.
- Copy español de `ADMIN_ERROR_MESSAGES`, `aria-live`, `role="alert"`, estados vacío/loading/error.
- axe 2.2 AA a 375 px y 1440 px con el mismo patrón de `tests/admin-e2e/admin.spec.ts:208-221` y `lines.spec.ts:272-309`; mocks existentes siguen válidos (`folder` opcional).

**Cobertura y validación**: mantener o subir los umbrales de `npm run test:unit -- --coverage` (`.github/workflows/ci.yml:227-228`); `forge-qualis` valida la estrategia y `forge-reviewer` el LGTM; `forge-sentinel` revisa auth/CSRF/audit antes de liberar.

---

## 8. Rollout y rollback

**Rollout (expand-first, 3 pasos reversibles):**
1. **Migración** `npx prisma migrate deploy` (expand-only, sin backfill ni bloqueo; no modifica filas existentes). Verificar `media.folderId IS NULL` para el 100 % de `media` y que el índice parcial existe.
2. **API + schema Prisma** (nuevas rutas, `Media.folder`, `PATCH` relajado, `?folder=`). Sin cambios en el comportamiento de clientes que no envíen `folder`.
3. **UI `/admin/media`** (panel de carpetas, selector en subida y tarjetas, filtro). No se requiere feature flag nuevo: se reutiliza `MEDIA_ADMIN_ENABLED`; la liberación es directa a una superficie protegida por sesión, con canary no aplicable (una sola instancia administrativa).

**Monitoreo**: logs JSON de `routeErrorResponse` (solo error *type*, `lib/admin-errors.ts:126+`), conteo de `429` en `rate_limit_events`, integridad de la hash chain en `admin_audit`, y vigilancia de `FOLDER_IN_USE`, `FOLDER_NOT_FOUND`, `P2003` y picos de `500` durante los primeros 7 días.

**Rollback:**
- Revertir UI → la galería anterior ignora `folderId`; **cero pérdida de datos**.
- Revertir API → los handlers anteriores no incluyen la relación `folder` y devuelven el DTO original; la columna sigue en BD sin efecto.
- `down.sql` **solo con aprobación explícita del Comandante** (borra columna y metadatos de carpetas): ejecutar tras confirmar que no se requiere preservar la organización, y revertir en el mismo PR las adiciones al harness de `tests/integration/helpers/media-admin-harness.ts`.

---

## 9. Métricas de éxito

| Métrica | Objetivo |
|---|---|
| Regresiones en pipeline obligatorio (`unit`, `integration`, `build`, `lint`, `typecheck`, `check:bundle`, `admin e2e`, axe) | **0** fallos; cobertura no disminuye |
| Auditoría de nuevas mutaciones | 100 % de `folder.*` y `media.folder` con `before`/`after`, `userAgent`, `ipHash` y hash chain válida en tests |
| Flujo E2E de organización | Crear carpeta + asignar + filtrar + mover + reasignar/borrar en ≤3 interacciones por acción, 0 violaciones axe AA a 375/1440 |
| Integridad en producción (7 días) | 0 errores `P2003`/500 derivados de carpetas; 0 borrados accidentales de imágenes |
| Compatibilidad | 100 % de las imágenes preexistentes visibles en «Sin carpeta» tras la migración, sin backfill |

---

## 10. Preguntas abiertas (decide `apex-forge`)

| # | Decisión | Recomendación `forge-architect` | Alternativa |
|---|---|---|---|
| Q1 | ¿Borrar carpeta con imágenes: bloquear + reasignación explícita, bloquear siempre, o reasignar automáticamente a «Sin carpeta»? | **Bloquear `409 FOLDER_IN_USE` + `reassignTo` explícito** (D-MF-03): evita mover imágenes sin consentimiento y permite resolver en un paso | Auto-reasignar a «Sin carpeta» (más cómodo, menos explícito) |
| Q2 | ¿El slug liberado tras borrado lógico puede reutilizarse? | **Sí**, índice parcial `WHERE deleted_at IS NULL` (D-MF-02, coherente con D-V2-12) | Reservar slug históricamente (requiere índice único total y bloquea reuso) |
| Q3 | ¿Mover imagen vía `PATCH /api/v1/media/[id]` relajado o endpoint dedicado `/move`? | **Relajar PATCH** (D-MF-06): menos superficie y reutiliza audit/guard | `POST /api/v1/media/[id]/move` (E) |
| Q4 | ¿Aceptar la actualización de 1 línea en `media-list.integration.test.ts:151-162` para incluir `'folder'` en el DTO? | **Sí** (§4.6): contrato de red estable y determinista | Emitir `folder` solo condicionalmente (F) |
| Q5 | ¿Incluir selección múltiple / move en bloque en v1? | **No** (N-MF-5); una imagen por `PATCH` cubre el caso | Añadir `POST /api/v1/media/folders/[id]/items` en v1 |
| Q6 | ¿Confirmar que no se requieren subcarpetas en v1? | **Sí**, planas (N-MF-1); el modelo permite añadir `parentId` más adelante sin romper `folderId` | Diseñar árbol en este DD |

> **Aprobación del Comandante (2026-12-25)**: Q1 = bloquear + `reassignTo` explícito; Q2 = reutilización de slug tras borrado lógico; Q3 = relajar `PATCH /api/v1/media/[id]`; Q4 = actualizar la aserción exacta de claves en `media-list.integration.test.ts`; Q5 = sin bulk move en v1; Q6 = sin subcarpetas en v1. Se activa fase 2 y construcción incremental.
