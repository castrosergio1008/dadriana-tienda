# Plan F1 — Cimientos del admin de imágenes (DD-MEDIA-01)

- **Fecha:** 11-dic-2026
- **Origen:** `design-doc-media-admin-r2.md` (Approved — 11-dic-2026, congelado)
- **Alcance F1:** datos, storage R2, validación segura de imágenes y autenticación del panel.
  No incluye la UI del admin (F2), el backfill (F3) ni el rollout (F4).
- **Reglas:** TypeScript strict; código y comentarios en inglés; secretos solo en variables de
  entorno; no commitear ni pushear; no romper los tests existentes; auto-prueba (typecheck,
  lint, tests) antes de dar por terminado.

## Tareas y dependencias

| ID | Tarea | Depende de | Criterio de aceptación |
|---|---|---|---|
| T1.1 | Dependencias directas: `sharp`, `@aws-sdk/client-s3`, `bcrypt` (o `bcryptjs`); actualizar `package.json` | — | `npm install` limpio; `npm audit` sin hallazgos críticos; versiones fijadas. |
| T1.2 | Schema Prisma: `MediaScope`, `MediaSlot`, `Media`, `MediaAssignment`, `AdminAudit`, `AdminSession`, `RateLimitEvent`; migración SQL expand-only | — | `prisma validate`/`generate` OK; migración solo añade tablas; no toca `app_config`. |
| T1.3 | `lib/media-validation.ts`: magic bytes, MIME allowlist, rechazo SVG/XML/HTML, `sharp` decode + rotate + strip EXIF + sRGB, límites 4 MiB / 200–8000 px / 24 MP, fail-closed | T1.1 | Tests unitarios de todos los casos del DD (JPEG/PNG/WebP/AVIF, `.php`→`.png`, SVG con JS, PNG con HTML, JPEG+HTML, bomba 64 MP y 20000×20000, 4,5 MB sin `Content-Length`). |
| T1.4 | Adaptador de storage: interfaz + implementación S3/R2 (Put/Get/Delete, `ChecksumSHA256`, sin listar) + adaptador en memoria para tests | T1.1 | Tests de cicloPut/Delete y compensación; sin `ListBucket`. |
| T1.5 | Config/secretos: variables del DD en `.env.example`, validación de configuración, sin secretos reales | — | `.env.example` completo y alineado al DD; gitleaks no encuentra nada. |
| T1.6 | `lib/admin-auth.ts`: bcrypt cost 12 (mínimo 12 + comunes), login, cookie `__Host-admin_session` (8 h), `AdminSession` con revocación, CSRF/Origin, rate limit con `RateLimitEvent` + Turnstile server-side (Siteverify, fail-closed), logout | T1.2 | Tests: login ok/fallido, cookie forjada/expirada/revocada → 401, 6.º intento → 429, `Origin` externo → 403, `ADMIN_DEV_BYPASS` inactivo en prod. |
| T1.7 | API `POST /api/v1/media` (multipart) + `PATCH` alt + `DELETE` (409 si asignado), con idempotencia, transacción `Media`+`MediaAssignment` y compensación R2; DTO sin `storageKey` | T1.2, T1.3, T1.4, T1.6 | Tests de contrato: 201/413/415/422/423/409/429; envelope sin rutas ni stacks. |
| T1.8 | API `GET`/`PUT /api/v1/home/assignments` con guardado transaccional y `refKey` validado contra los 6 slugs | T1.2, T1.6 | Tests de reorden y unicidad; auditoría. |
| T1.9 | Envelope de errores, logs estructurados (sin PII), cabeceras `no-store` en admin/API | T1.7, T1.8 | Revisión de respuestas; sin fugas. |
| T1.10 | Pruebas de integración (adaptador en memoria + PG efímero si está disponible) y cobertura | T1.7, T1.8 | Cobertura de `lib/media-validation.ts`, `lib/media-content.ts`, `lib/admin-auth.ts` ≥ 90 %; `lib/**` ≥ 70 %. |

## Fuera de F1

- UI del admin (galería, upload, asignaciones): **F2**.
- Backfill de 16 assets, corrección de los specs E2E y `check:images`: **F3**.
- Preflight de R2/DNS, rollout, monitoreo y limpieza: **F4**.

## Definition of Done de F1

1. `npm run typecheck`, `npm run lint` y `npm test` en verde; los tests preexistentes no se rompen.
2. Contratos y validaciones del DD implementados con tests.
3. Secretos solo en `.env`/gestor; `.env.example` actualizado.
4. Revisión de `forge-reviewer` y `forge-sentinel` (cambio sensible: auth, upload, secretos).
5. Sin commits ni pushes.

## Apéndice A — Códigos del envelope implementados (no modifica el DD congelado)

DD-MEDIA-01 §4.4.1 deja la tabla de códigos abierta (`500 STORAGE_FAILED / INTERNAL`)
y remite a los Low de §12. Esta lista documenta los códigos reales implementados en
F1; **no es una enmienda al DD**, que sigue congelado.

| HTTP | `code` | Origen |
|---|---|---|
| 400 | `INVALID_REQUEST` | JSON/multipart inválido, username/password ausentes. |
| 401 | `UNAUTHORIZED` | Sesión ausente, inválida, expirada o revocada; credenciales inválidas (`INVALID_CREDENTIALS`). |
| 403 | `FORBIDDEN` | CSRF/Origin inválido. |
| 404 | `NOT_FOUND` | Medio inexistente. |
| 409 | `SLOT_CONFLICT` | `(scope, slot, position)` o `(mediaId, scope, slot)` ya ocupado. |
| 409 | `IDEMPOTENCY_CONFLICT` | `Idempotency-Key` reusado con otro archivo. |
| 409 | `MEDIA_ASSIGNED` | DELETE de un medio asignado (OB-8). |
| 413 | `TOO_LARGE` | > 4 MiB. |
| 415 | `UNSUPPORTED_TYPE` | MIME/magic bytes fuera de la allowlist, SVG/XML/HTML, AVIF no soportado. |
| 422 | `INVALID_FILE` / `INVALID_DIMENSIONS` | Decodificación o límites de lado/píxeles. |
| 422 | `INVALID_IDEMPOTENCY_KEY` | Key no UUID. |
| 422 | `INVALID_SLOT` / `INVALID_POSITION` / `INVALID_REF_KEY` / `INVALID_ALT` / `INVALID_MEDIA_ID` / `INVALID_ASSIGNMENTS` | Validación de campos y del emparejamiento de héroes (B1). |
| 423 | `ADMIN_DISABLED` / `UPLOAD_DISABLED` | Flags desactivados. |
| 429 | `RATE_LIMITED` | Rate limit (siempre con `Retry-After`). |
| 500 | `STORAGE_FAILED` / `STORAGE_NOT_CONFIGURED` | R2/put/delete. |
| 500 | `MEDIA_HOST_INVALID` | `NEXT_PUBLIC_MEDIA_CDN_HOST` vacío o no HTTPS. |
| 500 | `INTERNAL` | Error interno; nunca se exponen trazas ni rutas. |

`SUCCESS` responses use `{ ok: true, data }`; errors use `{ ok: false, error: { code, message, details? } }`.

## Apéndice B — Deuda de go-live (F4)

- **SEC-017, parte operativa:** F1 implementa la cadena de hash por fila
  (`admin_audit.prevHash`/`rowHash`) dentro de la transacción, pero el **grant
  append-only en PostgreSQL** (rol de mantenimiento sin `UPDATE`/`DELETE` para la
  app) y la **exportación diaria a R2/WORM** no son configurables desde el
  código: son requisitos de base de datos e infraestructura que `forge-infra`
  debe aplicar antes del flip a producción (C3).
- **`X-Content-Type-Options: nosniff` por objeto R2** no es fijable por objeto en
  S3; debe verificarse en el preflight de Cloudflare (F4).
- **Lista de contraseñas comunes** curada y no exhaustiva (F4 puede añadir un
  feed de contraseñas filtradas).
- **`reconcile-media.mjs`** (Limpieza de huérfanos y purga de `admin_sessions` /
  `rate_limit_events`) queda para F3/F4; el DELETE ya conserva la fila si el
  objeto no se puede borrar.
- **Orden de borrado en `DELETE /media/[id]` (desviación consciente):** el objeto
  se borra **antes** que la fila. Justificación: si `DeleteObject` falla, la fila
  `Media` conserva la referencia (`storageKey`) necesaria para que
  `reconcile-media.mjs` repare el huérfano; borrar la fila primero la perdería.
  Mientras el borrado del objeto es incierto, la petición devuelve `500
  STORAGE_FAILED`, la fila permanece y se registra `admin_audit`
  (`media.object_delete_failed` con `errorType` e `ipHash`). La asignación se
  re-chequea **dentro** de la transacción que borra la fila para cerrar el
  TOCTOU. El chequeo previo (fuera) solo evita tocar el objeto en el caso común
  de un medio ya asignado.

