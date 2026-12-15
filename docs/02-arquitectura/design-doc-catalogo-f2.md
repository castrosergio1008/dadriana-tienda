# Design Doc: Catálogo de productos — Fase 2 (PDP + valoraciones + campos ampliados)

- **Autor:** `forge-architect` (Staff Engineer, APEX FORGE)
- **Estado:** **Approved** — 16-dic-2026 por `apex-forge` (Comandante), con las resoluciones de la sección 10.2. Pendiente el visto bueno de `forge-sentinel` para activar reseñas en producción (PII/consentimiento).
- **Fecha:** 15 de diciembre de 2026
- **Decisor:** `apex-forge` (Comandante)
- **ID:** DD-CAT-02
- **Stack:** Next.js 15 (App Router/RSC) · Prisma 6 + PostgreSQL · React 19 · Tailwind v4 · TypeScript strict
- **Relacionados:** `design-doc-catalogo-f1.md` (DD-CAT-01, **approved**), `plan-catalogo-f2.md`, `plan-catalogo-f3.md`, `design-doc-media-admin-r2.md` (DD-MEDIA-01), `lib/product-catalog.ts`, `lib/home-content.ts`, `lib/admin-api.ts`, `lib/product-form.ts`, `prisma/schema.prisma`, `docs/04-datos/formato-productos.md`
- **Decisiones previas que mandan:** `decisiones-comandante.md` C-01…C-15. **Este documento revoca en parte DD-CAT-Q2** (precio en la Home) y **DD-CAT-Q8** se confirma; ver §10. No contradice C-01…C-15.

> **Resumen ejecutivo (para el cliente).** Hoy la ficha de producto es un cartel de
> «pendiente» y el catálogo no tiene beneficios, indicaciones, precauciones ni
> presentación. Esta fase convierte `/productos/[slug]` en una **ficha real** (galería,
> marca, precio, disponibilidad, beneficios en viñetas, indicaciones, precauciones,
> ingredientes y valoraciones) y añade un **botón de compra por WhatsApp** con el pedido
> ya escrito. Además abre el canal de **opiniones de clientes**: cualquiera puede enviar
> una valoración, pero **ninguna se publica sin que una persona la apruebe**; el correo
> nunca se muestra y se guarda solo para verificar compras. No hay carrito ni pago: la
> venta sigue cerrándose por WhatsApp. La ficha **no se indexa en buscadores hasta que
> el sitio se lance** (hoy todo el sitio está en `noindex`).

---

## 1. Contexto y problema

### 1.1 Qué existe hoy (verificado en el repo)

| Hecho | Evidencia |
|---|---|
| `Product` ya existe con `name`, `brand`, `description`, `howToUse`, `ingredients`, `priceLabel`, `available`, `published`, SEO y `deletedAt`. | `prisma/schema.prisma:95-116` |
| **No** existen `benefits`, `precautions`, `size`, `skinType` ni `usageType`; el formato del cliente sí pide «Beneficios (3, uno por línea)», «Precauciones», «Modo de uso» y «Variantes (tamaño)». | `docs/04-datos/formato-productos.md:41-47` |
| `howToUse` y `instructions` serían **el mismo dato con dos nombres**; hoy solo existe `howToUse`. | `lib/product-catalog.ts:15-29`, `ProductDto` en `lib/admin-api.ts:65-82` |
| `/productos/[slug]` es un stub de 8 líneas: «Ficha de producto pendiente de publicar». | `app/productos/[slug]/page.tsx:1-8` |
| `ProductCard` ya soporta `priceLabel` y `availability`, pero el Home **nunca** los alimenta (RF-CAT-06). | `components/ProductCard.tsx:47-54`, `lib/home-content.ts:12-19` |
| `loadHomeContent` resuelve `app_config.selections` contra `products` y **omite** el precio. | `lib/home-content.ts:322-331`, `lib/product-catalog.ts:511-552` |
| El admin de productos ya tiene auth, CSRF/Origin, rate-limit, auditoría con cadena de hash y envelope de errores. | `app/api/v1/products/[id]/route.ts`, `lib/media-route-utils.ts` |
| **Todo el sitio está `noindex`**: el `layout` raíz declara `robots: { index: false }` y `next.config` envía `X-Robots-Tag: noindex, nofollow` en **todas** las respuestas. | `app/layout.tsx:41`, `next.config.ts` (`securityHeaders`) |
| No existe ninguna entidad de reseñas, ni endpoint público, ni pantalla de moderación. | `prisma/schema.prisma` (sin `Review`) |
| El rate-limit compartido es fixed-window en Postgres y **falla cerrado**; las claves usan `ipHash` salado. | `lib/media-rate-limit.ts:7-11, 86-148` |
| El middleware protege **todo** `/api/v1/products/:path*`, sin excepciones. | `middleware.ts:30-40`, `lib/admin-guard.ts:23-76` |
| Turnstile ya se verifica en servidor (login) y puede reutilizarse para el formulario público. | `lib/admin-auth.ts:544-600` |
| La CSP es **report-only** y `script-src 'self'` (sin `'unsafe-inline'`). | `next.config.ts` (`contentSecurityPolicy`) |

### 1.2 El problema

1. **La ficha no vende.** Un visitante que llega a `/productos/[slug]` no ve precio, ni
   beneficios, ni indicaciones, ni una acción de compra. El tráfico que llega desde la
   Home o WhatsApp se pierde en una página vacía.
2. **El catálogo no describe el producto.** Faltan los datos que el cliente ya sabe
   capturar (beneficios en viñetas, precauciones, presentación, para quién es, cuándo se
   usa) y que son los que decide una compra de cosmética.
3. **No hay prueba social.** El formato del cliente incluye «Reseñas (promedio y
   conteo)», pero no hay dónde recogerlas ni moderarlas. Publicar opiniones sin
   moderación es un riesgo reputacional y de cumplimiento (Ley 1581).
4. **El SEO está apagado de propósito** (pre-lanzamiento). La ficha no puede aprovechar
   buscadores mientras el `X-Robots-Tag` global siga puesto; hay que decidir cómo se
   enciende sin romper el «no indexar antes del lanzamiento».

### 1.3 Historias de usuario

- **Como** visitante, **quiero** ver en la ficha la galería, el precio, la presentación,
  los beneficios, las indicaciones y las precauciones, **para** decidir si me la compro.
- **Como** visitante, **quiero** un botón que abra WhatsApp con el pedido escrito,
  **para** no tener que escribir qué producto quiero.
- **Como** cliente que ya compró, **quiero** dejar mi opinión con estrellas y comentario,
  **para** ayudar a otras personas; **quiero** que se publique solo si la tienda la
  aprueba.
- **Como** asesora, **quiero** aprobar o rechazar opiniones y marcar «compra verificada»,
  **para** que en la ficha solo aparezca contenido verdadero y sin spam.
- **Como** administradora, **quiero** editar beneficios, indicaciones, precauciones,
  presentación, tipo de piel y tipo de uso desde el panel, **para** que la ficha se
  mantenga sin un desarrollador.

### 1.4 Alcance de esta fase (lo que sí)

Se organiza en tres prioridades. **M = obligatorio para cerrar F2**, **S = deseable en
la misma entrega**, **O = opcional / no construido** (queda en §2 y §13).

| # | Entregable | Prioridad |
|---|---|---|
| M1 | `benefits` como **viñetas** (3–5) + `instructions` + `precautions` + `size` + `skinTypes` + `usageTypes` (enums controlados) con migración, DTO, formulario y tests. | M |
| M2 | Modelo `Review` + migración + índice + restricción 1–5. | M |
| M3 | API pública `POST /api/v1/products/[slug]/reviews` con rate-limit, honeypot, consentimiento y moderación (siempre `PENDING`). | M |
| M4 | API de admin para moderar (aprobar/rechazar), marcar «compra verificada» y eliminar, con auditoría sin PII. | M |
| M5 | PDP real `/productos/[slug]`: galería, marca, nombre, precio, disponibilidad, presentación, descripción, beneficios, indicaciones, precauciones, ingredientes, valoraciones. | M |
| M6 | CTA «Comprar por WhatsApp» con mensaje prefilled desde `app_config.whatsapp_number`; agotado → «Consulta disponibilidad por WhatsApp». | M |
| M7 | Resumen de valoraciones: promedio + conteo + desglose por estrellas; lista de aprobadas; estado vacío «Sé la primera persona en opinar». | M |
| M8 | `generateMetadata` (título, descripción, canonical, OG, JSON-LD `Product`) y `notFound()` para slugs inválidos/no publicados. | M |
| M9 | Privacidad: consentimiento Ley 1581, email no publicado, retención definida, flag `REVIEWS_ENABLED` apagado por defecto. | M |
| S1 | Cross-sell «Completa tu rutina» (misma marca, 4 tarjetas) reutilizando `ProductCard`. | S |
| S2 | Precio en la tarjeta de la Home detrás de `app_config.show_prices_in_home` (por defecto **apagado**). | S |
| S3 | Moderación en línea en la pantalla del producto (mismo componente que `/admin/reviews`). | S |
| O1 | FAQ del producto. | O (no construido) |
| O2 | UGC con foto del cliente. | O (no construido) |
| O3 | Paginación de valoraciones más allá de 20. | O (no construido) |

---

## 2. No-objetivos

| # | No se hace en F2 | Por qué | Dónde se reevalúa |
|---|---|---|---|
| N-F2-1 | **Cuentas de cliente** ni login para opinar. | El MVP no tiene identidad de cliente; la moderación humana sustituye a la autenticación. | F3+ si llega checkout |
| N-F2-2 | **Checkout, carrito, pagos, reserva de stock.** | No existen; el cierre es WhatsApp. | F3+ |
| N-F2-3 | **Precio estructurado** (`priceCents`, IVA, moneda, `compareAtPrice`). | El acuerdo sigue siendo precio como texto (`priceLabel`); C-02 queda para cuando exista checkout. | F3+ |
| N-F2-4 | **Variantes, inventario, lotes, stock por sede.** | Fuera del mínimo; el modelo FEFO no aplica sin reserva. | F3+ |
| N-F2-5 | **Foto en las reseñas (UGC).** | Requiere subida de archivos por visitantes, consentimiento de imagen, cola de moderación y costo de almacenamiento. | F3+ |
| N-F2-6 | **FAQ del producto** ni esquema `ProductFaq`. | No hay contenido aprobado; se documenta el diseño futuro (§13). | F3 |
| N-F2-7 | **Respuesta del asesor a una reseña** ni votación «útil». | No está pedido; añade estado y UI. | F3 |
| N-F2-8 | **Reportar abuso por visitante.** | El asesor elimina; un botón de reporte es F3. | F3 |
| N-F2-9 | **Búsqueda, listados/PLP, categorías, marcas como entidad.** | Son F3 (`plan-catalogo-f3.md`). | F3 |
| N-F2-10 | **Instrumentación GA4 completa** (contenedor, tags, Consent Mode v2). | F3 (C3.5). F2 solo define el contrato de eventos y los ganchos. | F3 |
| N-F2-11 | **Backfill automático de `benefits` desde `description`.** | El texto de F1 mezcla beneficios, «para quién» y textura; parsearlo inventaría estructura. | F3 (limpieza manual) |
| N-F2-12 | **Importar reseñas externas** que el cliente pueda tener en PDF/WhatsApp. | No hay fuente estructurada; se documenta como pregunta abierta. | F3 |
| N-F2-13 | **Paginación de reseñas** más allá de 20 aprobadas. | Un producto del MVP no tendrá cientos; el límite es honesto y barato. | F3 |
| N-F2-14 | **Notificaciones por correo al asesor** de una reseña nueva. | No hay proveedor de email; se puede usar el panel. | F3 |
| N-F2-15 | **Traducción / i18n.** | El sitio es `es-CO`. | No aplica |

---

## 3. Requerimientos

### 3.1 Funcionales

| ID | Requerimiento |
|---|---|
| RF-F2-01 | `Product` amplía con `benefits` (0–5 viñetas), `instructions`, `precautions`, `size`, `skinTypes`, `usageTypes`. `howToUse` se retira tras la migración de expansión/contracción. |
| RF-F2-02 | El admin edita todos los campos nuevos con validación en cliente y en servidor; los enums se eligen con casillas, no texto libre. |
| RF-F2-03 | `ProductDto` expone los campos nuevos y **deja de exponer** `howToUse`. |
| RF-F2-04 | La PDP `/productos/[slug]` renderiza galería, marca, nombre, precio, disponibilidad, presentación, descripción, beneficios, indicaciones, precauciones, ingredientes y valoraciones. |
| RF-F2-05 | La PDP responde `404` (`notFound()`) si el producto no existe, está `deletedAt` o no está `published`. |
| RF-F2-06 | El CTA de WhatsApp usa el número de `app_config.whatsapp_number` (patrón `^57\d{10}$`); si falta o es inválido, **no se renderiza** el botón. |
| RF-F2-07 | El mensaje del CTA es determinista: nombre, marca y precio si existe; distinto según `available`. |
| RF-F2-08 | Si `available=false`, el CTA cambia a «Consulta disponibilidad por WhatsApp» y **sigue siendo clicable** (WhatsApp es el canal de venta). |
| RF-F2-09 | `POST /api/v1/products/[slug]/reviews` valida y crea la reseña en `PENDING`; nunca publica. |
| RF-F2-10 | El endpoint público aplica rate-limit, honeypot, tiempo mínimo de llenado y límite de cuerpo. |
| RF-F2-11 | El correo del autor es opcional, nunca se publica ni se registra en logs; solo lo ve el admin autenticado. |
| RF-F2-12 | El consentimiento es obligatorio y se registra con versión y fecha (`consentVersion`, `consentAt`). |
| RF-F2-13 | El admin lista reseñas por estado, las aprueba, rechaza, reabre, marca/desmarca «compra verificada» y elimina. |
| RF-F2-14 | Toda acción de moderación queda en `admin_audit` con `entityType='review'` y **sin PII** en `before`/`after`. |
| RF-F2-15 | La PDP muestra promedio (1 decimal), conteo y desglose 5★…1★ de las reseñas `APPROVED`. |
| RF-F2-16 | Sin reseñas aprobadas, la PDP muestra «Sé la primera persona en opinar» y el formulario (si `REVIEWS_ENABLED=true`). |
| RF-F2-17 | `generateMetadata` genera título, descripción, canonical, OG (imagen de galería), Twitter card y JSON-LD `Product` con `aggregateRating` solo si hay reseñas aprobadas. |
| RF-F2-18 | `robots` de la PDP es `index, follow` **solo si** `STORE_INDEXABLE=true`; en caso contrario `noindex, nofollow` y se mantiene el encabezado global. |
| RF-F2-19 | `app_config.show_prices_in_home` (por defecto ausente/falso) controla si la tarjeta de la Home muestra `priceLabel` e imagen de galería. |
| RF-F2-20 | «Completa tu rutina» muestra hasta 4 productos publicados de la misma marca (excluido el actual), con degradación silenciosa. |
| RF-F2-21 | `REVIEWS_ENABLED=false` (por defecto): el POST responde `423 REVIEWS_DISABLED` y la PDP no renderiza la sección de valoraciones. |
| RF-F2-22 | El formato `docs/04-datos/formato-productos.md` se actualiza con «Tipo de piel» y «Uso» (valores controlados) y «Beneficios» pasa a ser la fuente de `benefits`. |

### 3.2 No funcionales

| ID | Requerimiento | Umbral / evidencia |
|---|---|---|
| RNF-F2-01 | **Rendimiento PDP:** ≤ 5 consultas SQL por ficha (producto, galería, resumen de reseñas, lista de reseñas, relacionados), todas indexadas, y LCP ≤ 2,5 s en staging. | Test de integración cuenta consultas; RUM/E2E. |
| RNF-F2-02 | **Home:** sin regresión; con `show_prices_in_home=true`, ≤ 3 consultas (config, catálogo, galerías). | `home-content.integration.test.ts`. |
| RNF-F2-03 | **Accesibilidad:** axe 2.2 AA sin violaciones críticas/serias en PDP, formulario de reseña y pantalla de moderación; valoración con `aria-label` («4 de 5 estrellas»), `aria-live="polite"` en el estado del formulario, foco visible 2 px, `prefers-reduced-motion` respetado, galería con teclado y `alt` efectivo. | `playwright` + `axe-core`. |
| RNF-F2-04 | **Privacidad:** el DTO público **no** contiene `authorEmail`, `ipHash` ni `moderatedBy`; los logs no llevan PII; la auditoría no guarda PII. | Test de contrato + revisión `forge-sentinel`. |
| RNF-F2-05 | **Seguridad:** el endpoint público solo acepta `Content-Type: application/json` (415 en otro caso), cuerpo ≤ 8 KB, sin enlaces en el cuerpo, sin HTML; rate-limit 3/hora por `ipHash`; fail-closed si falta el salt. | Tests de contrato y de abuso. |
| RNF-F2-06 | **Presupuesto de error:** un fallo al leer reseñas degrada la PDP a «sin valoraciones» (200), nunca a 500; un fallo del catálogo sí es 404/500 explícito. | Test de degradación. |
| RNF-F2-07 | **Compatibilidad:** `HOME-E2E-20` verde con el flag de precio apagado; el resto de la suite sin regresiones. | CI. |
| RNF-F2-08 | **Migración:** expand/contract; `instructions` se llena desde `howToUse` antes de retirar la columna vieja; nada destructivo en caliente sin respaldo. | `prisma migrate` + `down.sql`. |
| RNF-F2-09 | **Reversibilidad:** cada comportamiento nuevo tiene un interruptor (`REVIEWS_ENABLED`, `STORE_INDEXABLE`, `show_prices_in_home`) que no exige volver a desplegar código en el caso de `app_config`. | §8. |
| RNF-F2-10 | **Idioma:** código y comentarios en inglés; copy de interfaz, correos y documentos en español. | Revisión. |

---

## 4. Solución propuesta

### 4.1 Arquitectura

```mermaid
flowchart TB
    subgraph Store["Storefront (RSC, force-dynamic)"]
        PDP["/productos/:slug<br/>page.tsx"]
        META["generateMetadata<br/>SEO + OG + JSON-LD"]
        GAL["ProductGallery<br/>(client)"]
        CTA["WhatsAppCta<br/>(client)"]
        REVF["ReviewForm<br/>(client)"]
        REVL["ReviewList + Summary<br/>(server)"]
        REL["CrossSell<br/>(server)"]
    end

    subgraph Domain["Dominio (server-only)"]
        CAT["lib/product-catalog.ts<br/>carga + validación de producto"]
        REV["lib/reviews.ts<br/>validación, resumen, moderación"]
        WA["lib/whatsapp-cta.ts<br/>mensaje determinista"]
        SEO["lib/product-seo.ts<br/>metadata + JSON-LD"]
        RL["lib/media-rate-limit.ts<br/>RATE_LIMITS.review"]
        AN["lib/analytics-events.ts<br/>contrato de eventos (puro)"]
    end

    subgraph API["Route Handlers"]
        PUB["POST /api/v1/products/:slug/reviews<br/>(público)"]
        ADM["/api/v1/reviews<br/>GET · PATCH /:id · DELETE /:id"]
        PROD["/api/v1/products/*<br/>(admin, ya existe)"]
    end

    subgraph DB["PostgreSQL"]
        P[("products")]
        R[("reviews")]
        MA[("media_assignments")]
        AC[("app_config")]
        AU[("admin_audit")]
        RLE[("rate_limit_events")]
    end

    PDP --> CAT
    PDP --> REV
    PDP --> REL
    META --> SEO
    PDP --> GAL
    PDP --> CTA
    PDP --> REVF
    PDP --> REVL
    CTA --> AC
    REVF --> PUB
    PUB --> RL
    PUB --> REV
    REV --> R
    CAT --> P
    CAT --> MA
    REL --> CAT
    ADM --> REV
    ADM --> AU
    PROD --> CAT
    PDP --> AC
    PDP --> AN
```

**Principio (heredado de DD-CAT-01):** la UI nunca consulta Prisma; los route handlers no
contienen reglas de negocio; las reglas puras viven en `lib/product-catalog.ts` y en el
nuevo `lib/reviews.ts`, y se prueban sin base de datos. La PDP es un RSC que compone
objetos de dominio ya probados.

#### 4.1.1 Secuencia de envío de una valoración

```mermaid
sequenceDiagram
    autonumber
    participant U as Visitante
    participant F as ReviewForm (client)
    participant M as Middleware
    participant H as POST /reviews
    participant RL as rate_limit_events
    participant DB as reviews
    U->>F: completa rating, título, cuerpo, nombre, consent
    F->>M: POST JSON (honeypot + elapsedMs)
    M->>M: ¿ruta pública? (allowlist exacta) → sí
    M->>H: reenvía
    H->>H: honeypot vacío y elapsedMs ≥ 3000
    alt descarte silencioso
        H-->>F: 201 (no se escribe nada)
    else
        H->>RL: hit(review:<ipHash>, 3/h)
        alt límite excedido
            RL-->>H: 429
            H-->>F: 429 RATE_LIMITED
        else válido
            H->>DB: INSERT status=PENDING
            DB-->>H: id
            H-->>F: 201 { id, status: "PENDING" }
            F-->>U: «Gracias, tu opinión está en revisión»
        end
    end
```

#### 4.1.2 Máquina de estados de una reseña

```mermaid
stateDiagram-v2
    [*] --> PENDING: POST público
    PENDING --> APPROVED: admin aprueba
    PENDING --> REJECTED: admin rechaza
    APPROVED --> REJECTED: admin retira
    REJECTED --> APPROVED: admin reabre
    APPROVED --> PENDING: admin reabre a cola
    REJECTED --> [*]: purga 30 días (borrado físico)
```

Cualquier transición explícita es válida (PATCH idempotente); la auditoría registra
`before`/`after`. Solo `APPROVED` se publica.

### 4.2 Modelo de datos

#### 4.2.1 Enums nuevos

```prisma
/// DD-CAT-02: tipo de piel para el que sirve el producto (filtro futuro F3).
enum SkinType {
  NORMAL
  DRY
  OILY
  MIXED      // piel combinada
  SENSITIVE
  MATURE
}

/// DD-CAT-02: cuándo se usa el producto (filtro futuro F3).
enum UsageType {
  DAILY
  NIGHTLY
  WEEKLY
  AS_NEEDED
}

/// DD-CAT-02: estado de moderación de una valoración.
enum ReviewStatus {
  PENDING
  APPROVED
  REJECTED
}
```

**Por qué enums y no texto libre.** El formato del cliente pide «para quién es» y «modo
de uso» en texto; para poder filtrar en F3 (`/piel?tipo=sensible`) el valor debe ser
controlado. El texto libre se conserva en `description` (prosa) y en `instructions`
(pasos). Alternativa rechazada: `String` con catálogo en código (se pierde el constraint
de BD y el admin puede escribir basura).

#### 4.2.2 `Product` (ampliado)

```prisma
model Product {
  id               String    @id @default(uuid()) @db.Uuid
  slug             String    @unique @db.VarChar(180)
  name             String    @db.VarChar(200)
  brand            String    @db.VarChar(120)
  shortDescription String?   @db.VarChar(400)
  description      String?   @db.Text
  // F2: sustituye a `howToUse` (expand/contract, §4.2.4).
  instructions     String?   @db.Text
  precautions      String?   @db.Text
  // F2: viñetas de beneficios (0..5, cada una ≤140 caracteres).
  benefits         String[]  @default([])
  size             String?   @db.VarChar(40)   // "400 ml", "250 g", "1 unidad"
  skinTypes        SkinType[]  @default([])
  usageTypes       UsageType[] @default([])
  ingredients      String?   @db.Text
  priceLabel       String?   @db.VarChar(60)
  available        Boolean   @default(true)
  published        Boolean   @default(false)
  seoTitle         String?   @db.VarChar(200)
  seoDescription   String?   @db.VarChar(400)
  createdAt        DateTime  @default(now())
  updatedAt        DateTime  @updatedAt
  deletedAt        DateTime?

  reviews Review[]

  @@index([published, available])
  @@index([skinTypes], type: Gin)   // filtro de contención en F3
  @@index([usageTypes], type: Gin)
  @@map("products")
}
```

> **Nota de implementación (índices GIN):** los índices de contención se declaran en el
> schema con `@@index([skinTypes], type: Gin)` (Prisma los soporta para PostgreSQL). Si
> alguna versión del cliente los rechazara, se crean en la migración con SQL y quedan
> documentados, igual que el índice parcial de HOME en DD-CAT-01.

Decisiones de campos:

| Campo | Decisión | Por qué |
|---|---|---|
| `benefits` | `String[]` (text[]), **no** JSON ni texto con saltos | Es una lista ordenada de cadenas planas: el array nativo conserva orden, se valida por elemento y no exige parseo. JSON añade una capa de parsing sin ganar nada hoy. El texto con saltos obliga a un parser frágil y pierde el orden si el cliente copia y pega. |
| `instructions` | Sustituye a `howToUse` | Dos campos con el mismo significado garantizan deriva («¿cuál manda?»). Se hace un rename por expand/contract. |
| `precautions` | `Text?` | Es prosa («Evitar contacto con los ojos…»), no una lista. |
| `size` | `VarChar(40)` texto | La unidad varía (ml, g, unidades, «kit de 3»); un enum de tamaños sería falso. No se ordena ni se filtra por tamaño en F2. |
| `skinTypes` / `usageTypes` | **Arrays** de enum, no un solo valor | Un producto puede servir para «piel mixta y sensible» y para «uso diario y nocturno». Un solo enum obligaría a elegir y perdería información. `max 6` / `max 4` valores, únicos. |
| `priceLabel` | Sin cambios (texto) | C-02 queda para checkout. |

#### 4.2.3 `Review` (nueva tabla)

```prisma
model Review {
  id               String       @id @default(uuid()) @db.Uuid
  productId        String       @db.Uuid
  rating           Int                               // 1..5 (CHECK en SQL)
  title            String       @db.VarChar(120)
  body             String       @db.VarChar(1000)
  authorName       String       @db.VarChar(80)      // se publica
  authorEmail      String?      @db.VarChar(200)     // NUNCA se publica
  verifiedPurchase Boolean      @default(false)      // lo marca el asesor
  status           ReviewStatus @default(PENDING)
  consentVersion   String       @db.VarChar(20)      // p. ej. "2026-12"
  consentAt        DateTime                          // evidencia Ley 1581
  moderatedAt      DateTime?
  moderatedBy      String?      @db.VarChar(120)     // id del admin, no PII del cliente
  createdAt        DateTime     @default(now())
  updatedAt        DateTime     @updatedAt

  product Product @relation(fields: [productId], references: [id], onDelete: Cascade)

  @@index([productId, status, createdAt])  // PDP: aprobadas por producto, nuevas primero
  @@index([status, createdAt])             // cola de moderación
  @@map("reviews")
}
```

Decisiones:

- **Sin `deletedAt`.** El borrado es físico y queda registrado en `admin_audit` (sin PII).
  Un borrado lógico de una reseña no tiene valor de negocio y complica la purga.
- **Sin `ipHash` en la fila.** El `ipHash` solo vive en `rate_limit_events` (ventana de 1 h)
  y nunca se asocia a la reseña: minimización de datos.
- **`onDelete: Cascade`.** Si un producto se borra físicamente, sus reseñas desaparecen.
  El borrado lógico de producto (`deletedAt`) **no** borra reseñas: quedan ocultas en
  público (la PDP responde 404) y visibles en admin con la etiqueta «producto eliminado».
- **`consentAt` + `consentVersion`.** Evidencia de consentimiento (Ley 1581/2012): qué
  texto aceptó y cuándo. No se guarda el texto completo ni el user-agent.
- **CHECK `rating BETWEEN 1 AND 5`** en SQL (Prisma no expresa CHECK; se declara en la
  migración y no lo gestiona Prisma, igual que el índice parcial de DD-CAT-01).

#### 4.2.4 SQL de migración (expand/contract)

**Migración A** — `prisma/migrations/20261216000000_add_product_details_and_reviews/migration.sql`:

```sql
-- 1) Enums nuevos (crear un tipo es seguro dentro de la transacción).
CREATE TYPE "SkinType" AS ENUM ('NORMAL', 'DRY', 'OILY', 'MIXED', 'SENSITIVE', 'MATURE');
CREATE TYPE "UsageType" AS ENUM ('DAILY', 'NIGHTLY', 'WEEKLY', 'AS_NEEDED');
CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- 2) Expansión de products (todo aditivo; no se toca ninguna columna existente).
ALTER TABLE "products"
    ADD COLUMN "benefits" TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN "instructions" TEXT,
    ADD COLUMN "precautions" TEXT,
    ADD COLUMN "size" VARCHAR(40),
    ADD COLUMN "skinTypes" "SkinType"[] NOT NULL DEFAULT '{}',
    ADD COLUMN "usageTypes" "UsageType"[] NOT NULL DEFAULT '{}';

-- 3) Backfill: `howToUse` -> `instructions` (paso 1 de expand/contract).
UPDATE "products"
   SET "instructions" = "howToUse"
 WHERE "howToUse" IS NOT NULL
   AND "instructions" IS NULL;

-- 4) Índices GIN para filtrado futuro (F3).
CREATE INDEX "products_skinTypes_gin" ON "products" USING GIN ("skinTypes");
CREATE INDEX "products_usageTypes_gin" ON "products" USING GIN ("usageTypes");

-- 5) Tabla de valoraciones.
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "authorName" VARCHAR(80) NOT NULL,
    "authorEmail" VARCHAR(200),
    "verifiedPurchase" BOOLEAN NOT NULL DEFAULT false,
    "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "consentVersion" VARCHAR(20) NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "moderatedAt" TIMESTAMP(3),
    "moderatedBy" VARCHAR(120),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reviews_rating_check" CHECK ("rating" >= 1 AND "rating" <= 5)
);

CREATE INDEX "reviews_productId_status_createdAt_idx"
    ON "reviews"("productId", "status", "createdAt");
CREATE INDEX "reviews_status_createdAt_idx" ON "reviews"("status", "createdAt");

ALTER TABLE "reviews"
    ADD CONSTRAINT "reviews_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "products"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
```

**Migración B** — `prisma/migrations/20261223000000_drop_product_how_to_use/migration.sql`
(se aplica **después** de que el código nuevo esté en producción, §8):

```sql
-- Contracción: la columna vieja ya no la lee nadie.
ALTER TABLE "products" DROP COLUMN "howToUse";
```

`down.sql` de B (solo si hay que revertir antes de la ventana de 7 días):

```sql
ALTER TABLE "products" ADD COLUMN "howToUse" TEXT;
UPDATE "products" SET "howToUse" = "instructions" WHERE "instructions" IS NOT NULL;
```

`down.sql` de A:

```sql
DROP TABLE IF EXISTS "reviews";
DROP INDEX IF EXISTS "products_usageTypes_gin";
DROP INDEX IF EXISTS "products_skinTypes_gin";
ALTER TABLE "products"
    DROP COLUMN IF EXISTS "usageTypes",
    DROP COLUMN IF EXISTS "skinTypes",
    DROP COLUMN IF EXISTS "size",
    DROP COLUMN IF EXISTS "precautions",
    DROP COLUMN IF EXISTS "instructions",
    DROP COLUMN IF EXISTS "benefits";
DROP TYPE IF EXISTS "ReviewStatus";
DROP TYPE IF EXISTS "UsageType";
DROP TYPE IF EXISTS "SkinType";
```

> **Nota:** `reviews` **no** se borra en el rollback de A si ya hay datos; el `down.sql`
> anterior es para un entorno sin datos (staging). En producción, el rollback de esquema
> se documenta como «las columnas y la tabla nuevas son aditivas y se dejan en su lugar».
> El borrado de datos es una decisión aparte, con respaldo.

### 4.3 Dominio

#### 4.3.1 `lib/product-catalog.ts` (extensión)

| Export | Tipo | Responsabilidad |
|---|---|---|
| `PRODUCT_RULES` | constante | Añade `maxBenefits: 5`, `maxBenefitLength: 140`, `maxSizeLength: 40`, `maxInstructionsLength: 20000`, `maxPrecautionsLength: 20000`. |
| `parseProductPayload` | `ProductPayload \| ProductContentError` | Valida los campos nuevos; `howToUse` deja de aceptarse. |
| `parseProductPatchPayload` | `ProductPatchPayload \| ProductContentError` | Igual, por campo presente. |
| `toProductDto` | `ProductDto` | Mapea los campos nuevos; `benefits`/`skinTypes`/`usageTypes` siempre array (nunca `null`). |
| `loadPublishedCatalog` | `Promise<Map<string, CatalogCard>>` | `CatalogCard` gana `priceLabel: string \| null` y `imageUrl?: string`. |
| `loadProductGalleries` | `Promise<Map<string, GalleryRow[]>>` | Sin cambios (ya resuelve la imagen de portada por `position=1`). |
| `loadPublishedProductBySlug` | `Promise<ProductPageData \| null>` | **Nuevo.** Producto publicado + galería + resumen/lista de reseñas + relacionados. Devuelve `null` si no es público. Se envuelve en `cache()` de React: `generateMetadata` y `page` comparten la misma ejecución por request (RNF-F2-01). |
| `resolveSelections` | `ResolvedSelections` | Gana `priceLabel` e `image` (desde la portada) **solo si** `options.includePrice === true`. |
| `buildCrossSell` | `ProductCardData[]` | Puro: misma marca primero, luego los más nuevos; excluye el slug actual; tope 4. |

`CatalogCard` queda:

```ts
export type CatalogCard = {
  slug: string;
  name: string;
  brand: string;
  available: boolean;
  priceLabel: string | null;
  imageUrl: string | null; // portada (position=1), si la hay
};
```

`ResolvedSelection` gana los dos campos **solo** cuando `options.includePrice === true`
(flag `show_prices_in_home`); si no, el objeto es idéntico al de DD-CAT-01:

```ts
export type ResolvedSelection = {
  slug: string;
  name: string;
  brand: string;
  image?: string;
  availability: 'available' | 'out_of_stock';
  priceLabel?: string; // F2, solo con includePrice
};
```

Vista de la PDP (server-only, no es un contrato HTTP):

```ts
export type ProductPageData = {
  product: {
    id: string;
    slug: string;
    name: string;
    brand: string;
    shortDescription: string | null;
    description: string | null;
    instructions: string | null;
    precautions: string | null;
    benefits: string[];
    size: string | null;
    skinTypes: SkinTypeValue[];
    usageTypes: UsageTypeValue[];
    ingredients: string | null;
    priceLabel: string | null;
    available: boolean;
    seoTitle: string | null;
    seoDescription: string | null;
  };
  gallery: GalleryItemDto[];
  reviews: {
    summary: ReviewSummary;
    items: PublicReviewDto[];
    totalApproved: number; // puede ser > items.length (tope 20)
  };
  related: ProductCardData[];
  whatsapp: WhatsappCta | null;
};
```

#### 4.3.2 `lib/reviews.ts` (nuevo, `server-only`)

| Export | Tipo | Responsabilidad |
|---|---|---|
| `REVIEW_RULES` | constante | `minRating:1, maxRating:5, minTitle:3, maxTitle:120, minBody:10, maxBody:1000, minName:2, maxName:80, maxEmail:200, maxBodyBytes:8192, minElapsedMs:3000, maxElapsedMs:21_600_000, consentVersion:'2026-12'`. |
| `parseReviewPayload(input)` | `ReviewPayload \| ReviewContentError` | Valida rating entero 1–5, textos, email opcional, `consent===true`, sin enlaces, sin caracteres de control. |
| `isHoneypot(input)` | `boolean` | `website` no vacío → descarte silencioso. |
| `isTooFast(input)` | `boolean` | `elapsedMs` fuera de rango → descarte silencioso. |
| `buildReviewSummary(rows)` | `ReviewSummary` | Promedio con 1 decimal (`Math.round(x*10)/10`), `count`, `distribution` de 5 entradas `[5,4,3,2,1]`; vacío → `{ average: null, count: 0, distribution: [...] }`. |
| `toPublicReviewDto(row)` | `PublicReviewDto` | **Nunca** incluye `authorEmail`, `moderatedBy` ni `ipHash`; `createdAt` se publica como fecha `YYYY-MM-DD`. |
| `toAdminReviewDto(row)` | `AdminReviewDto` | Incluye `authorEmail` (solo admin autenticado) y `product: { slug, name, deletedAt }`. |
| `parseReviewStatus(value)` | `ReviewStatus \| null` | `PENDING \| APPROVED \| REJECTED`. |
| `buildReviewKey(ipHash)` | `string` | `review:${ipHash}` (mismo patrón que `buildApiKey`). |

`ReviewContentError` usa los códigos `INVALID_REVIEW` (422) y `REVIEW_TOO_LARGE` (413).

```ts
export type ReviewPayload = {
  rating: number;
  title: string;
  body: string;
  authorName: string;
  authorEmail: string | null;
  consent: true;          // false ya se rechazó en la validación
  website: string | null; // honeypot
  elapsedMs: number;
};
```

`lib/review-contract.ts` (nuevo, **client-safe**, sin `server-only`): tipos del wire
(`ReviewPayload`, `PublicReviewDto`, `AdminReviewDto`, `ReviewSummary`, `ReviewStatusValue`)
y `PUBLIC_REVIEW_MESSAGES` (español, por código). Así el formulario y la pantalla de
moderación comparten contrato sin arrastrar Prisma al bundle del navegador.

#### 4.3.3 `lib/whatsapp-cta.ts` (nuevo, puro, sin `server-only`)

```ts
export type WhatsappCta = { href: string; label: string; message: string };

/** Deterministic order message; never carries PII or tracking parameters. */
export function buildWhatsappCta(input: {
  whatsappNumber: string | null; // ya validado ^57\d{10}$
  name: string;
  brand: string | null;
  priceLabel: string | null;
  available: boolean;
}): WhatsappCta | null;
```

Reglas del mensaje (probables de probar como funciones puras):

- Disponible: `Hola, quiero comprar {name} de {brand} ({price}).`
- Agotado: `Hola, ¿tienes disponibilidad de {name} de {brand}?`
- Si falta `brand`, se omite el segmento; si falta `price`, se omite el paréntesis.
- Si el mensaje supera 400 caracteres, se descarta el precio; si sigue superando, se
  recorta el nombre a 120 con `…`. Nunca se recorta a mitad de palabra.
- `href = https://wa.me/{number}?text={encodeURIComponent(message)}`; sin `utm_*`.
- `whatsappNumber === null` → `null` (el componente no renderiza el botón).

### 4.4 Contratos de API

#### 4.4.1 Admin (protegido, sin cambios de prefijo)

`ProductDto` (modificado):

```ts
export type SkinTypeValue = 'NORMAL' | 'DRY' | 'OILY' | 'MIXED' | 'SENSITIVE' | 'MATURE';
export type UsageTypeValue = 'DAILY' | 'NIGHTLY' | 'WEEKLY' | 'AS_NEEDED';

export type ProductDto = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  shortDescription: string | null;
  description: string | null;
  instructions: string | null;   // reemplaza a howToUse
  precautions: string | null;
  benefits: string[];            // 0..5, ordenadas
  size: string | null;
  skinTypes: SkinTypeValue[];    // [] si no se definió
  usageTypes: UsageTypeValue[];
  ingredients: string | null;
  priceLabel: string | null;
  available: boolean;
  published: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  gallery: GalleryItemDto[];
  createdAt: string;
  updatedAt: string;
};
```

| Método y ruta | Body | Respuesta | Códigos nuevos |
|---|---|---|---|
| `GET /api/v1/reviews` | query `status=PENDING\|APPROVED\|REJECTED\|all` (defecto `PENDING`), `productId` (UUID, opcional), `limit` (≤50), `cursor` | `{ items: AdminReviewDto[], nextCursor }` | 423 `REVIEWS_DISABLED` |
| `PATCH /api/v1/reviews/[id]` | `{ status?: "PENDING"\|"APPROVED"\|"REJECTED", verifiedPurchase?: boolean }` (al menos uno) | `AdminReviewDto` | 404 `REVIEW_NOT_FOUND`, 422 `INVALID_REVIEW_STATUS`, 423 |
| `DELETE /api/v1/reviews/[id]` | — | `204` | 404 `REVIEW_NOT_FOUND`, 423 |

```ts
export type AdminReviewDto = {
  id: string;
  product: { id: string; slug: string; name: string; deletedAt: string | null };
  rating: number;
  title: string;
  body: string;
  authorName: string;
  authorEmail: string | null;      // solo admin autenticado
  verifiedPurchase: boolean;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  consentVersion: string;
  consentAt: string;
  moderatedAt: string | null;
  createdAt: string;
};
```

Un body vacío (sin `status` ni `verifiedPurchase`) se rechaza con `422`: no se audita un
no-op, a diferencia del `PATCH {}` de producto (deuda D-F1-3). Enviar el mismo estado que
ya tiene la reseña sí es un no-op válido y auditado.

#### 4.4.2 Público

| Método y ruta | Body | Respuesta | Códigos |
|---|---|---|---|
| `POST /api/v1/products/[slug]/reviews` | `{ rating, title, body, authorName, authorEmail?, consent, website?, elapsedMs }` | `201 { id, status: "PENDING" }` | 404 `PRODUCT_NOT_FOUND`, 413 `REVIEW_TOO_LARGE`, 415 `UNSUPPORTED_MEDIA_TYPE`, 422 `INVALID_REVIEW`, 423 `REVIEWS_DISABLED`, 429 `RATE_LIMITED`, 503 `REVIEWS_UNAVAILABLE` |

Reglas del endpoint:

1. **Solo `Content-Type: application/json`**; cualquier otro → `415`. Esto bloquea el
   envío cross-site tipo «form simple» (no hay CORS preflight).
2. **Tamaño:** `Content-Length` > 8192 → `413` antes de parsear (nuevo `readJsonBody`
   con `maxBytes`; resuelve parte de D-F1-3).
3. **Orden:** honeypot → `elapsedMs` → rate-limit → validación → persistencia.
4. **Descarte silencioso:** honeypot lleno o `elapsedMs` fuera de rango → `201` con un
   `id` sintético, **sin escribir**, y log `review_honeypot` / `review_too_fast` (sin IP,
   sin cuerpo).
5. **Rate-limit:** `RATE_LIMITS.review = { limit: 3, windowSeconds: 3600 }`, clave
   `review:<ipHash>`. Si falta `ADMIN_IP_HASH_SALT` → `503` fail-closed (no se cae al
   rate-limit en memoria).
6. **Sin enlaces:** el cuerpo no puede contener `http://`, `https://` ni `www.` → 422.
7. **Respuesta:** nunca devuelve el cuerpo ni el email; solo `id` y `status`.

Códigos nuevos que se añaden a `ApiErrorCode` y a `ADMIN_ERROR_MESSAGES`:
`INVALID_REVIEW`, `REVIEW_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `REVIEW_NOT_FOUND`,
`INVALID_REVIEW_STATUS`, `REVIEWS_DISABLED`, `REVIEWS_UNAVAILABLE`.

#### 4.4.3 Allowlist de rutas públicas (sensible a seguridad)

El middleware protege `/api/v1/products/:path*`. El endpoint público vive bajo ese
prefijo, así que se añade una **allowlist exacta** en `lib/admin-guard.ts`:

```ts
// Only these (method, path) pairs bypass the admin guard.
export const PUBLIC_API_ROUTES: ReadonlyArray<{ method: 'POST'; pattern: RegExp }> = [
  { method: 'POST', pattern: /^\/api\/v1\/products\/[A-Za-z0-9_-]{1,180}\/reviews$/ },
];

export function isPublicApiPath(pathname: string, method: string): boolean;
```

Garantías:

- El patrón es anclado (`^…$`), sin comodines y **solo `POST`**: `GET /api/v1/products/:id`
  sigue protegido.
- Un test unitario recorre una lista de rutas «que deben seguir protegidas»
  (`/api/v1/products`, `/api/v1/products/abc`, `/api/v1/products/abc/gallery`,
  `PUT …/reviews`, `/api/v1/reviews`) y afirma que ninguna es pública.
- El handler público **no** llama a `authenticateRead`/`assertMediaAdminEnabled`.

> **Alternativa considerada:** mover el endpoint a `POST /api/v1/reviews` con `slug` en
> el body (§5.6). Si `forge-sentinel` considera que la allowlist es un riesgo
> inaceptable, esa es la ruta de escape acordada; cambia la URL, no el diseño.

### 4.5 PDP `/productos/[slug]`

#### 4.5.1 Composición (orden de arriba abajo)

1. **Miga de pan** (`Inicio / Productos / {name}`) con `aria-label="Miga de pan"`.
2. **Galería** (`ProductGallery`, client): imagen principal + miniaturas; teclado
   (`←`/`→`), `aria-current` en la activa, `alt` efectivo (`assignment.alt ?? media.alt ?? name`),
   relación de aspecto fija (CLS 0), sin animaciones si `prefers-reduced-motion`.
3. **Bloque de información**: marca (eyebrow), `h1` nombre, precio (`priceLabel` o
   «Precio en tienda»), badge de disponibilidad, presentación (`size`), tipo de piel y
   uso (chips de solo lectura), descripción corta, **CTA de WhatsApp**.
4. **Beneficios** (`h2` + `ul/li`, 3–5 viñetas).
5. **Descripción** (prosa).
6. **Indicaciones de uso** (`instructions`).
7. **Precauciones** (`precautions`, estilo de aviso, `role="note"`).
8. **Ingredientes** (`ingredients`).
9. **Valoraciones** (si `REVIEWS_ENABLED`): resumen, formulario, lista, estado vacío.
10. **Completa tu rutina** (S1): hasta 4 tarjetas `ProductCard`.

Cada sección se omite si su dato está vacío (salvo el bloque de información y el CTA).
Sin secciones vacías ni placeholders: degradación honesta.

#### 4.5.2 CTA de WhatsApp

```tsx
// Server component: no JS required to open WhatsApp.
<a href={cta.href} target="_blank" rel="noopener noreferrer" data-testid="whatsapp-cta">
  {cta.label}
</a>
```

- Disponible: «Comprar por WhatsApp».
- Agotado: «Consulta disponibilidad por WhatsApp» (sigue clicable, DD-CAT-Q8).
- Sin número válido: no se renderiza; log `whatsapp_cta_unavailable` (sin PII) y la PDP
  sigue siendo útil.
- `dataLayer` push en `onClick` (S2/§9) sin bloquear la navegación.

#### 4.5.3 Valoraciones en la PDP

- **Resumen**: promedio grande + «N opiniones», desglose de 5★ a 1★ con barra
  (`role="img"` + `aria-label="5 estrellas: 3 opiniones"`), y badge «Compra verificada»
  por reseña cuando `verifiedPurchase`.
- **Lista**: hasta 20 aprobadas, más recientes primero; si hay más, se muestra el texto
  «y N opiniones más» (sin enlace; paginación es deuda O3).
- **Vacío**: «Sé la primera persona en opinar» + botón que enfoca el formulario.
- **Formulario** (`ReviewForm`, client): `rating` con grupo de radio estrellas
  (`fieldset`/`legend`), `title`, `body` con contador, `authorName`, `authorEmail`
  (opcional, con copy «No se publica»), checkbox de consentimiento obligatorio,
  honeypot `website` oculto con `aria-hidden` y `tabIndex={-1}`, `elapsedMs` calculado al
  montar. Estado con `aria-live="polite"`; al enviar, el botón se deshabilita.
- **Éxito**: «Gracias, tu opinión está en revisión. Se publicará si la tienda la aprueba.»
- **Error**: mensajes en español por código. `ADMIN_ERROR_MESSAGES` no aplica (es del
  admin); se crea `lib/review-contract.ts` **client-safe** (tipos del wire +
  `PUBLIC_REVIEW_MESSAGES`), y `lib/reviews.ts` (server-only) solo valida y persiste.

#### 4.5.4 SEO y metadatos

```ts
// lib/product-seo.ts (puro, sin Prisma)
export type ProductMetadataInput = {
  product: {
    slug: string;
    name: string;
    brand: string;
    seoTitle: string | null;
    seoDescription: string | null;
    shortDescription: string | null;
  };
  gallery: GalleryItemDto[];
  siteUrl: string;
  indexable: boolean;
};

export function buildProductMetadata(input: ProductMetadataInput): Metadata;
```

- `title`: `seoTitle ?? "${name} — ${brand} | ${SITE_NAME}"`.
- `description`: `seoDescription ?? shortDescription ?? SITE_DESCRIPTION`.
- `alternates.canonical`: `/productos/${slug}`.
- `openGraph`: `type: 'website'`, `url`, `title`, `description`, `images[0]` = primera
  imagen de galería con `alt` efectivo; si no hay galería, la OG del sitio.
- `twitter`: `summary_large_image`.
- `robots`: `{ index: indexable, follow: indexable }` con
  `indexable = process.env.STORE_INDEXABLE === 'true'`.

**JSON-LD** (`Product`):

```json
{
  "@context": "https://schema.org",
  "@type": "Product",
  "name": "…",
  "brand": { "@type": "Brand", "name": "…" },
  "description": "…",
  "image": ["https://…/1.jpg"],
  "url": "https://…/productos/slug",
  "inLanguage": "es-CO",
  "aggregateRating": { "@type": "AggregateRating", "ratingValue": 4.3, "reviewCount": 7 }
}
```

- `aggregateRating` **solo** si `count > 0` (nunca inventar valoración).
- Serialización con `JSON.stringify(...).replace(/</g, '\\u003c')` para evitar ruptura de
  `</script>`.
- **CSP:** hoy es report-only y `script-src 'self'` no permite scripts inline; el
  JSON-LD es inline. Queda documentado como deuda: cuando la CSP pase a `enforce`, el
  bloque necesita nonce o hash (§13, D-F2-11).

**Bloqueo de indexación (hallazgo crítico).** El `layout` raíz declara
`robots: { index: false }` y `next.config` envía `X-Robots-Tag: noindex, nofollow` en
todas las respuestas; el encabezado **gana** sobre el meta. Decisión: introducir un único
interruptor de build/runtime `STORE_INDEXABLE` (defecto `false`):

- `app/layout.tsx`: `robots: STORE_INDEXABLE ? { index: true, follow: true } : { index: false, follow: false }`.
- `next.config.ts`: el encabezado `X-Robots-Tag` **solo se añade si `STORE_INDEXABLE !== 'true'`**.
- PDP: `robots` según `STORE_INDEXABLE`.

Así el lanzamiento no exige cambiar código: se define la variable y se redeploya. Hasta
entonces la PDP es `noindex` y el SEO de producto no se mide (honesto).

#### 4.5.5 Estados

| Estado | Comportamiento |
|---|---|
| Producto publicado y disponible | PDP completa, CTA «Comprar por WhatsApp» |
| Publicado y agotado | PDP completa, badge «Agotado», CTA «Consulta disponibilidad por WhatsApp» |
| Borrador (`published=false`) | `notFound()` (404) |
| `deletedAt !== null` | `notFound()` (404) |
| Slug inexistente o inválido | `notFound()` (404) |
| Fallo de base de datos | 500 explícito (no se finge un 404) |
| Fallo al leer reseñas | PDP 200 sin la sección de valoraciones + log `reviews_read_failed` |

> **Desviación consciente de `plan-catalogo-f2.md` C2.2:** el plan decía «`noindex` si no
> está publicado». Se prefiere `404`: un borrador no debe existir públicamente y un 404
> es más fuerte y más honesto que un 200 `noindex`. Se documenta en §10 (Q-F2-07).

### 4.6 Admin

#### 4.6.1 `/admin/products/[id]` (ampliado)

Nuevos campos, todos con `<label>` y ayuda:

| Campo | Control | Regla |
|---|---|---|
| Beneficios | lista de inputs + «Añadir beneficio» / quitar | 0–5; cada uno 1–140; sin duplicados (case-insensitive) |
| Indicaciones de uso | `textarea` | ≤ 20 000 |
| Precauciones | `textarea` | ≤ 20 000 |
| Presentación | `input` | ≤ 40 |
| Tipo de piel | grupo de casillas (`fieldset`/`legend`) | subconjunto de `SkinType` |
| Uso | grupo de casillas | subconjunto de `UsageType` |

El botón «Guardar» envía el `PATCH` completo (como hoy) y muestra «Guardado» en
`aria-live`. Los errores de validación del servidor se traducen con
`ADMIN_ERROR_MESSAGES` (se añaden `INVALID_REVIEW`, `REVIEW_NOT_FOUND`,
`INVALID_REVIEW_STATUS`, `REVIEWS_DISABLED`, `REVIEW_TOO_LARGE`).

#### 4.6.2 `/admin/reviews` (nueva pantalla)

- Filtros por estado (`Pendientes` por defecto / `Aprobadas` / `Rechazadas` / `Todas`) y
  por producto (`?productId=`).
- Tarjeta por reseña: producto (slug), estrellas, título, cuerpo, autor, email (solo
  admin), fecha, badge «Compra verificada», estado.
- Acciones: **Aprobar**, **Rechazar**, **Reabrir**, **Marcar compra verificada** /
  **Desmarcar**, **Eliminar** (con confirmación).
- `aria-live="polite"` para el resultado de cada acción; el foco vuelve al botón de la
  tarjeta siguiente.
- `AdminShell` añade «Opiniones» con contador de pendientes (`count({ status: 'PENDING' })`).
- **En la pantalla del producto** (S3): la misma lista de moderación (mismo componente
  `ReviewModerationList`) filtrada por `productId`, con las 5 más recientes y enlace a
  `/admin/reviews?productId=…`.

#### 4.6.3 Permisos y auditoría

| Acción | Código de auditoría | `before`/`after` |
|---|---|---|
| Aprobar / rechazar / reabrir | `review.moderate` | `{ status }` |
| Marcar/desmarcar compra verificada | `review.verify` | `{ verifiedPurchase }` |
| Eliminar | `review.delete` | `{ status, rating, productSlug }` |

`entityType: 'review'`, `entityId: review.id`, `actorId` del admin, `ipHash` y
`userAgent` como en el resto del admin. **Nunca** `authorName`, `authorEmail`, `title` ni
`body` en la auditoría (SEC-017: la tabla de auditoría no guarda datos de clientes).

### 4.7 Privacidad, consentimiento y retención

| Dato | ¿Se publica? | Base | Retención |
|---|---|---|---|
| `authorName` | Sí | Consentimiento | Mientras la reseña exista |
| `rating`, `title`, `body` | Sí | Consentimiento | Mientras la reseña exista |
| `authorEmail` | **No** | Consentimiento (opcional) | 12 meses desde la moderación; luego se anula (`NULL`) |
| `consentAt`, `consentVersion` | No | Deber de evidencia (Ley 1581/2012) | Mientras la reseña exista |
| `ipHash` | No | Legítimo (seguridad) | 1 hora (ventana del rate-limit); no se asocia a la reseña |
| `moderatedBy`, `moderatedAt` | No | Legítimo | Mientras la reseña exista |

Reglas:

- El checkbox de consentimiento es **obligatorio** y su copy debe aprobarse antes de
  activar `REVIEWS_ENABLED` (Q-P2). Hasta que exista la página de privacidad, el copy es
  texto plano **sin enlace** (no se inventa una URL).
- El canal para ejercer derechos (retiro, acceso, eliminación) es WhatsApp; el asesor
  elimina la reseña con `DELETE` y la auditoría lo registra.
- Reseñas `REJECTED`: purga física a los 30 días (`prisma/reviews-purge.mjs`, opcional en
  cron; ver §8).
- **Go-live blocker:** no se activa `REVIEWS_ENABLED=true` en producción sin la política
  de privacidad publicada y el copy de consentimiento aprobado (Q-P1, Q-P2).

### 4.8 Anti-spam (defensa en capas)

| Capa | Mecanismo | Efecto |
|---|---|---|
| 1 | Honeypot `website` | Descarte silencioso sin coste de BD |
| 2 | `elapsedMs ≥ 3000` | Descarte silencioso; eleva el costo del bot (no es prueba) |
| 3 | Rate-limit 3/hora por `ipHash` | Limita el volumen por origen |
| 4 | Solo `application/json` + tope 8 KB | Bloquea formularios cross-site simples y cuerpos gigantes |
| 5 | Sin enlaces en el cuerpo | Elimina el spam de promociones |
| 6 | Moderación humana (todo `PENDING`) | La red de seguridad real |
| 7 | Turnstile opcional (`REVIEW_TURNSTILE_ENABLED=true`) | Costa el desafío a bots distribuidos; fail-closed |

Se documenta honestamente: el honeypot y `elapsedMs` son **disuasivos**, no prueba; la
moderación es lo que garantiza la calidad.

### 4.9 Home: tarjeta conectada y precio (S2)

- `app_config.show_prices_in_home` (booleano, ausente = `false`). Es `app_config`, no env:
  se puede apagar sin desplegar.
- Con el flag activo, `resolveSelections` emite `priceLabel` (del producto) e `image`
  (portada `position=1` de la galería) y `ProductCard` los muestra (ya los soporta).
- Con el flag apagado, el comportamiento es **exactamente** el de DD-CAT-01 (sin precio,
  imagen del JSON de `app_config` si la hay): `HOME-E2E-20` queda intacto.
- Presupuesto: +1 consulta (`loadProductGalleries` para los slugs resueltos), solo con el
  flag activo; memoizada por request.

> **Revoca DD-CAT-Q2** («el precio no se muestra en la Home») de forma **reversible**:
> sigue sin mostrarse por defecto y se enciende por configuración cuando el cliente lo
> apruebe.

### 4.10 Cross-sell «Completa tu rutina» (S1)

`buildCrossSell(candidates, currentSlug, limit=4)`:

1. Candidatos: `published=true`, `deletedAt=null`, `slug != actual`.
2. Orden: misma `brand` primero, luego `available DESC`, luego `createdAt DESC`.
3. Tope 4; si hay menos de 2 de la misma marca, se completa con los más nuevos de
   cualquier marca (nunca se inventa afinidad).
4. Si no hay candidatos, la sección no se renderiza.
5. Imágenes: `loadProductGalleries` en batch (sin N+1).

---

## 5. Alternativas evaluadas

### 5.1 `benefits`: array nativo vs JSON vs texto con saltos

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. `String[]` (elegida)** | Orden nativo, validación por elemento, sin parseo, GIN si se filtra | Migración de tipo de dato (barata) | **Gana** |
| B. `Json` (`string[]`) | Flexible a objetos futuros | Parseo, sin tipado en BD, más código y más tests | Rechazada: flexibilidad que no se usa |
| C. Texto con saltos | Cero migración de tipo, el cliente lo escribe en un textarea | Parser frágil, pierde orden si hay líneas vacías, no se puede validar por elemento | Rechazada: el formato del cliente ya pide «uno por línea», pero el dominio no debería adivinar |

### 5.2 `instructions` vs conservar `howToUse`

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. Rename `howToUse` → `instructions` (elegida)** | Un solo campo, nombre alineado con el copy «Indicaciones de uso», sin deriva | Migración en dos pasos y actualización de tests/DTO | **Gana** |
| B. Añadir `instructions` y dejar `howToUse` | Migración trivial | Dos campos con el mismo significado: deriva garantizada | Rechazada |
| C. Reutilizar `howToUse` con label «Indicaciones» | Cero migración | El código y el DTO dicen otra cosa que la UI; confusión futura | Rechazada: el nombre del dominio manda |

### 5.3 `skinType` único vs array de enums vs tabla de unión

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. `SkinType[]` (elegida)** | Multi-selección real, filtro `has` en F3, sin tablas | Menos normalizado; no hay catálogo administrable | **Gana** |
| B. Enum único | Más simple | Pierde «piel mixta y sensible» | Rechazada |
| C. Tabla `ProductSkinType` | Normalizada, extensible | Tabla + admin + joins para algo que no cambia | Rechazada (YAGNI) |

### 5.4 Reseñas: sin cuentas (elegida) vs cuentas de cliente

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. Anónimo + moderación (elegida)** | Cero fricción, sin auth, sin PII extra | No garantiza compra real; depende del asesor | **Gana** |
| B. Cuenta de cliente | Verifica identidad | Login, recuperación de clave, consentimiento, más superficie de ataque | Rechazada para el MVP |

### 5.5 Anti-spam: honeypot vs Turnstile vs ambos

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. Honeypot + tiempo + rate-limit, Turnstile opcional (elegida)** | Funciona sin configuración externa; Turnstile se activa si hay spam | El honeypot es disuasivo, no prueba | **Gana** |
| B. Turnstile siempre | Mejor señal anti-bots | Falla cerrado bloquea usuarios si Cloudflare falla; fricción en móvil | Rechazada por defecto; queda como flag |
| C. Solo rate-limit | Simple | Fácil de sortear con IPs distribuidas | Rechazada |

### 5.6 Endpoint público: bajo `/products/:slug/reviews` vs `/reviews`

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. `/api/v1/products/[slug]/reviews` (elegida)** | RESTful, la URL que pidió el Comandante | Choca con el prefijo protegido: exige allowlist exacta | **Gana** con allowlist + tests |
| B. `POST /api/v1/reviews` con `slug` en body | No toca el middleware | Menos RESTful; el `slug` no está en la URL | Alternativa acordada si sentinel lo exige |

### 5.7 Precio en la Home: siempre vs flag vs nunca

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. Flag `show_prices_in_home`, apagado por defecto (elegida)** | Reversible sin desplegar; `HOME-E2E-20` intacto | Un flag más | **Gana** |
| B. Mostrar siempre | Menos código | Rompe el acuerdo de DD-CAT-Q2 sin aprobación explícita | Rechazada |
| C. Nunca | Cero riesgo | La tarjeta sigue sin precio y el producto no se puede comparar | Rechazada (el cliente lo quiere) |

### 5.8 Indexación: quitar el header global vs flag `STORE_INDEXABLE`

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| **A. Flag `STORE_INDEXABLE` (elegida)** | Un interruptor; no se indexa antes del lanzamiento; reversible | Build-time en `next.config` (exige redeploy) | **Gana** |
| B. Quitar el header global y confiar en el meta | Simple | Riesgo de indexar rutas sin meta durante el pre-lanzamiento | Rechazada |
| C. Dejar todo `noindex` | Cero riesgo | La PDP no tiene valor SEO | Rechazada (se documenta como deuda) |

---

## 6. Riesgos y mitigaciones

| ID | Riesgo | Impacto | Mitigación |
|---|---|---|---|
| DD-CAT2-R1 | La allowlist del middleware deja expuesta una ruta de admin. | Fuga de datos. | Patrón anclado + solo `POST`; test que recorre rutas protegidas; revisión de `forge-sentinel`; alternativa `/api/v1/reviews` si se rechaza. |
| DD-CAT2-R2 | Spam de valoraciones. | Reputación y carga de moderación. | 7 capas (§4.8); moderación humana; rate-limit fail-closed. |
| DD-CAT2-R3 | Publicar una reseña sin consentimiento o con datos de un tercero. | Incumplimiento Ley 1581. | Checkbox obligatorio + `consentAt`/`consentVersion`; copy aprobado; `REVIEWS_ENABLED` apagado hasta tener política de privacidad. |
| DD-CAT2-R4 | Fuga de email en el DTO público o en logs. | PII expuesta. | `toPublicReviewDto` no lo incluye; test de contrato; revisión de sentinel. |
| DD-CAT2-R5 | La auditoría guarda PII de clientes. | Incumplimiento SEC-017. | `before`/`after` limitados a `{ status, verifiedPurchase, rating, productSlug }`; test de payload. |
| DD-CAT2-R6 | La PDP se indexa antes del lanzamiento. | Contenido incompleto en buscadores. | `STORE_INDEXABLE=false` por defecto; el header global se mantiene; E2E afirma `noindex` + `X-Robots-Tag`. |
| DD-CAT2-R7 | El rename `howToUse` → `instructions` rompe el admin desplegado. | 500 en edición. | Expand/contract en dos migraciones y dos despliegues; la migración B va 24 h después del código. |
| DD-CAT2-R8 | `benefits` vacío en los 6 productos. | Ficha sin beneficios (sección omitida). | El admin lo rellena; métrica de cobertura; no se rellena automáticamente (no se inventa contenido). |
| DD-CAT2-R9 | El JSON-LD inline rompe cuando la CSP pase a `enforce`. | SEO sin rich results. | Documentado (D-F2-11); nonce/hash cuando se endurezca la CSP. |
| DD-CAT2-R10 | Doble envío de una reseña (doble clic). | Duplicados en la cola. | Botón deshabilitado durante el envío + rate-limit; los duplicados se rechazan en moderación (riesgo aceptado). |
| DD-CAT2-R11 | Un producto con muchas reseñas hace lenta la PDP. | LCP alto. | `groupBy` + `findMany(take: 20)`; índice compuesto; tope documentado. |
| DD-CAT2-R12 | `app_config.show_prices_in_home=true` sin precio en algunos productos. | Tarjeta con hueco. | `ProductCard` ya omite el precio si es `null`; no se inventa «$ 0». |
| DD-CAT2-R13 | El rate-limit por IP bloquea a una tienda con NAT compartido. | Usuarios legítimos rechazados. | 3/hora es generoso; Turnstile opcional; el asesor puede aprobar manualmente si alguien reporta. |
| DD-CAT2-R14 | El `X-Robots-Tag` global se quita y se indexa el admin. | Contenido interno en buscadores. | El admin ya declara `robots: { index: false }` en su layout y en el login (hereda del root al activar `STORE_INDEXABLE`); E2E de cabeceras y de meta robots. |

---

## 7. Estrategia de testing

`forge-qualis` define y valida; el que construye escribe. Cobertura global ≥ 70 %, `lib/**`
≥ 70 %; los módulos nuevos (`lib/reviews.ts`, `lib/whatsapp-cta.ts`, `lib/product-seo.ts`)
≥ 90 % de líneas y ramas críticas.

| Capa | Qué se prueba | Quién valida |
|---|---|---|
| **Unitaria** | `parseProductPayload`/PATCH con beneficios (0, 5, 6, duplicados, >140), `skinTypes`/`usageTypes` (vacío, duplicados, valor inválido), `size` >40, `toProductDto`; `parseReviewPayload` (rating 0/6/4.5, título 2/121, cuerpo 9/1001, email inválido, consent false, enlaces, caracteres de control), `isHoneypot`, `isTooFast`, `buildReviewSummary` (vacío, 4.25→4.3, distribución), `toPublicReviewDto` (sin email), `buildWhatsappCta` (disponible/agotado/sin marca/sin precio/límite 400), `buildProductMetadata` (indexable true/false, canonical, OG), `buildProductJsonLd` (sin aggregateRating si count=0, escape `<`), `buildCrossSell`, `isPublicApiPath`, `buildReviewKey`, `resolveSelections` con/sin precio, `product-form` con los campos nuevos. | `forge-reviewer` |
| **Integración (PG efímero)** | Migración A aplica; `instructions` rellena desde `howToUse`; CHECK `rating`; FK cascade al borrar producto; CRUD de reseñas; transiciones de estado; auditoría sin PII; rate-limit 3/hora y fail-closed sin salt; honeypot no escribe; `POST` público pasa el middleware y `GET /api/v1/products/:id` sigue protegido; PDP loader (publicado, borrador→null, borrado→null, galería ordenada, resumen correcto, reseñas `APPROVED` solamente); Home con `show_prices_in_home` true/false. | `forge-reviewer` + `forge-qualis` |
| **E2E storefront (Playwright)** | PDP con galería, beneficios, indicaciones, precauciones, CTA (href con mensaje), agotado, 404 (borrador/borrado/inexistente), reseña → «en revisión» → admin aprueba → aparece en la PDP; formulario con consentimiento obligatorio; axe AA en PDP y formulario; `robots`/`canonical`/OG; `HOME-E2E-20` intacto con el flag apagado. | `forge-qualis` |
| **E2E admin** | Login → editar beneficios/indicaciones/precauciones/presentación/tipos de piel → guardar → ver en la PDP; cola de moderación: aprobar, rechazar, marcar verificada, eliminar; pantalla del producto con moderación inline. | `forge-qualis` |
| **Contrato** | Envelope `{ok,data}`/`{ok:false,error}`, `requestId`, `Cache-Control: private, no-store` en admin; el DTO público no contiene `authorEmail`; 415 sin JSON; 413 con cuerpo grande; 429 con `Retry-After`. | `forge-sentinel` |
| **Seguridad** | Allowlist del middleware (rutas protegidas siguen 401); XSS en `body` renderizado como texto; sin PII en logs; auditoría sin PII; consentimiento obligatorio; `REVIEWS_ENABLED=false` → 423; rate-limit por IP; cuerpo >8 KB → 413. | `forge-sentinel` |

> **Regresión obligatoria:** `npm run typecheck`, `npm run lint`, `npm test`,
> `npm run test:integration`, `npm run build`, `npm run check:bundle`. Los tests que tocan
> `ProductDto` (`product-catalog.test.ts`, `product-form.test.ts`,
> `products-admin.integration.test.ts`, `admin-e2e/products.spec.ts`) se actualizan por el
> cambio de contrato, no se debilitan.

---

## 8. Rollout y rollback

### 8.1 Rollout (con respeto y monitoreo)

1. **Staging — migración A** (`prisma migrate deploy`): columnas nuevas, backfill
   `instructions`, tabla `reviews`, enums, índices, CHECK. Verificar:
   `SELECT slug, "howToUse", instructions FROM products;` (deben coincidir).
2. **Staging — despliegue del código** con `REVIEWS_ENABLED=false`,
   `STORE_INDEXABLE=false`, `show_prices_in_home` ausente. La PDP ya responde; las
   valoraciones no.
3. **Smoke de PDP:** los 6 productos, 404 de borrador, CTA con mensaje, cross-sell,
   axe AA, LCP.
4. **Admin:** rellenar beneficios/presentación/tipos de piel de los 6; verificar la
   cobertura (métrica §9).
5. **Staging — activar reseñas** (`REVIEWS_ENABLED=true`): enviar una reseña, comprobar
   `PENDING`, moderar, ver en la PDP; probar honeypot, 429, 413, 415.
6. **Sentinel:** revisar allowlist, PII, consentimiento y auditoría. **Sin su OK no se
   activa en producción.**
7. **Producción — migración A + despliegue** (reseñas apagadas).
8. **Producción — activar reseñas** solo con la política de privacidad publicada y el
   copy de consentimiento aprobado (Q-P1/Q-P2).
9. **24 h después — migración B** (`DROP COLUMN "howToUse"`), ya sin lectores.
10. **Go-live — `STORE_INDEXABLE=true`** (variable de entorno + redeploy) y verificar
    `robots`/`X-Robots-Tag` en PDP y Home.

No aplica canary de tráfico (no hay cambio de comportamiento para un usuario existente
salvo la PDP, que hoy es un stub). Aplican flags: `REVIEWS_ENABLED`,
`STORE_INDEXABLE`, `show_prices_in_home`.

### 8.2 Rollback

| Paso | Acción | Tiempo |
|---|---|---|
| 1 | `REVIEWS_ENABLED=false`: el POST responde 423 y la PDP oculta la sección. | < 1 min (redeploy) |
| 2 | `STORE_INDEXABLE=false`: vuelve el `noindex` global. | < 1 min (redeploy) |
| 3 | `show_prices_in_home=false` (o borrar la clave): la Home vuelve a DD-CAT-01. | < 1 min (sin deploy) |
| 4 | Revertir el código: las columnas y la tabla `reviews` son aditivas y se dejan; la PDP vuelve al stub. | < 10 min |
| 5 | Migración B solo se revierte dentro de la ventana de 7 días con `down.sql` (recrea `howToUse` desde `instructions`). | < 2 min |
| 6 | Purga de reseñas de prueba: `DELETE FROM reviews WHERE ...` con la lista del reporte. | < 1 min |

El rollback **no** borra reseñas aprobadas salvo decisión explícita: son contenido del
negocio.

---

## 9. Métricas de éxito

### 9.1 Contrato de eventos (F2 define; F3 instrumenta)

| Evento | Disparador | Parámetros | Fuente |
|---|---|---|---|
| `view_item` | Render de la PDP | `items: [{ item_id: slug, item_name, item_brand, price? }]` | RSC + push de `AnalyticsBeacon` (client) |
| `whatsapp_click` | Clic en el CTA | `item_id`, `item_name`, `cta_state: 'available' \| 'unavailable'` | `onClick` del CTA (no bloquea la navegación) |
| `review_submit` | `POST` 201 real (no honeypot) | `item_id`, `rating` (sin texto, sin email) | Log servidor `review_submitted` + push de `ReviewForm` |

Reglas: sin PII en ningún evento; sin `utm_*` en el CTA; los eventos se empujan **solo**
con consentimiento (`Consent Mode v2`, `analytics_storage=granted`); si no hay contenedor
GTM (`NEXT_PUBLIC_GTM_ID` vacío), los ganchos son no-op y la métrica se declara «no
medida» (no se inventa). El log servidor `review_submitted` es la fuente de verdad del
volumen de reseñas y el log `pdp_view` (un por request, sin PII) la de `view_item`, aunque
GA4 no exista.

### 9.2 Métricas de negocio

| Métrica | Fuente | Meta |
|---|---|---|
| Cobertura de ficha completa (beneficios ≥3, indicaciones, precauciones, presentación, ≥1 tipo de piel, ≥1 uso) en productos publicados | SQL sobre `products` | 6/6 (100 %) al cierre de F2 |
| `view_item` por producto | GA4 (F3) o log `pdp_view` | Línea base a 30 días; sin meta inventada |
| `whatsapp_click` / `view_item` (CTR de la ficha) | GA4 (F3) | Línea base a 30 días; meta con el cliente |
| `review_submit` (válidas, no honeypot) | Log servidor | ≥ 1 envío válido por producto en los primeros 60 días (rango, no garantía) |
| Tasa de aprobación de reseñas | `reviews` (`APPROVED` / total) | 50–80 % (si es 100 %, probablemente no llega gente; si es <30 %, hay spam) |
| Tiempo de moderación (P95) | `reviews.moderatedAt - createdAt` | < 24 h hábil |
| Reseñas aprobadas visibles por producto | `reviews` | ≥ 1 en ≥ 50 % de los productos a los 60 días |
| LCP / CLS / INP de la PDP | RUM / E2E | LCP ≤ 2,5 s; CLS < 0,1; INP < 200 ms |
| axe 2.2 AA en PDP y moderación | Playwright + axe | 0 violaciones críticas/serias |
| 5xx en `POST /reviews` | Logs `request_failed` | < 0,1 % |
| Cobertura de `lib/reviews.ts`, `lib/whatsapp-cta.ts`, `lib/product-seo.ts` | Vitest | ≥ 90 % |

---

## 10. Preguntas abiertas

### 10.1 Resueltas en este documento

| ID | Decisión |
|---|---|
| Q-F2-01 | `benefits` es `String[]` (viñetas), no JSON ni texto con saltos. |
| Q-F2-02 | `instructions` **sustituye** a `howToUse` por expand/contract. |
| Q-F2-03 | `skinTypes`/`usageTypes` son **arrays** de enums (multi-selección), no un valor único. |
| Q-F2-04 | Las reseñas son **anónimas** (sin cuentas) y **siempre moderadas**. |
| Q-F2-05 | El email es opcional, **nunca se publica** y solo lo ve el admin. |
| Q-F2-06 | Turnstile para reseñas es **opcional** (`REVIEW_TURNSTILE_ENABLED`), no obligatorio. |
| Q-F2-07 | Un producto no publicado o borrado responde **404**, no un 200 `noindex`. |
| Q-F2-08 | El precio en la Home va detrás de `show_prices_in_home` (apagado por defecto). |
| Q-F2-09 | «Completa tu rutina» **entra** en F2 (S1); FAQ y UGC **no** (O1/O2). |
| Q-F2-10 | Retención: email 12 meses; reseñas rechazadas purgadas a 30 días; aprobadas mientras exista el producto. |
| Q-F2-11 | La PDP lista **hasta 20** reseñas aprobadas; la paginación es deuda (O3). |
| Q-F2-12 | El SEO de producto se activa con `STORE_INDEXABLE` (apagado hasta el lanzamiento). |
| Q-F2-13 | El endpoint público vive en `/api/v1/products/[slug]/reviews` con allowlist exacta; la alternativa es `/api/v1/reviews`. |

### 10.2 Pendientes (las responde el Comandante o la clienta)

| ID | Pregunta | Bloquea |
|---|---|---|
| ID | Decisión (16-dic-2026) |
|---|---|
| Q-P1 | **Política de privacidad**: se redacta un borrador y se publica en `/privacidad`; sin ella no se activan reseñas. |
| Q-P2 | **Consentimiento**: «Acepto que mi opinión se publique y el tratamiento de mis datos conforme a la política de privacidad.» |
| Q-P3 | **WhatsApp**: mensaje genérico del DD con el nombre del producto y el precio de referencia. |
| Q-P4 | **`STORE_INDEXABLE`**: se activa cuando la PDP esté lista (F2), no antes. |
| Q-P5 | **Turnstile**: **no** el primer día (moderación + rate limit bastan). |
| Q-P6 | **Orden de reseñas**: más recientes primero (MVP). |
| Q-P7 | **Moderación**: la administradora (un solo rol hoy). |
| Q-P8 | **Estrellas en tarjetas de Home**: no (F3). |
| Q-P9 | **Reseñas externas**: no en F2 (backfill opcional). |

---

## 11. Traza de decisiones (D-F2)

| ID | Decisión |
|---|---|
| DD-CAT2-D1 | F2 = PDP + campos ampliados + valoraciones + CTA de WhatsApp; sin checkout, variantes ni inventario. |
| DD-CAT2-D2 | `benefits` es `String[]`; `size` es texto; `skinTypes`/`usageTypes` son arrays de enums. |
| DD-CAT2-D3 | `instructions` reemplaza a `howToUse` (expand/contract en dos migraciones). |
| DD-CAT2-D4 | `Review` sin cuentas, con `status`, `verifiedPurchase`, `consentAt`/`consentVersion` y email no publicado. |
| DD-CAT2-D5 | El endpoint público exige allowlist exacta en el middleware (solo `POST` + patrón anclado). |
| DD-CAT2-D6 | Anti-spam en capas: honeypot + tiempo + rate-limit + JSON-only + sin enlaces + moderación (+ Turnstile opcional). |
| DD-CAT2-D7 | La PDP es `force-dynamic` (correctitud sobre caché) y degrada las valoraciones sin romper la ficha. |
| DD-CAT2-D8 | SEO: `generateMetadata` + JSON-LD `Product`; `STORE_INDEXABLE` controla el `noindex` global. |
| DD-CAT2-D9 | El precio en la Home es reversible por `app_config.show_prices_in_home` (revoca DD-CAT-Q2). |
| DD-CAT2-D10 | «Completa tu rutina» entra (S1); FAQ, UGC y paginación de reseñas quedan fuera. |
| DD-CAT2-D11 | La auditoría de moderación no guarda PII; el email solo existe en el DTO de admin. |
| DD-CAT2-D12 | Documentación en español; código e identificadores en inglés. |

---

## 12. Revisión de completitud

Qué podría faltar y por qué está cubierto o queda como deuda explícita.

| # | Posible vacío | Estado | Por qué |
|---|---|---|---|
| 1 | Variantes (tamaño/precio/stock) | **Deuda (F3+)** | El formato del cliente menciona «Variantes (tamaño — precio — stock)», pero el MVP vende por WhatsApp sin stock. `size` cubre la presentación; el resto no se modela. |
| 2 | Precio estructurado | **Deuda (F3+)** | C-02 sigue diferido; `priceLabel` texto. |
| 3 | Foto en reseñas (UGC) | **Fuera (O2)** | Requiere subida pública, consentimiento de imagen y moderación de archivos. |
| 4 | Respuesta del asesor a una reseña | **Deuda (F3)** | No está pedido; añade estado y UI. |
| 5 | Reportar abuso por visitante | **Deuda (F3)** | El asesor elimina; un botón es F3. |
| 6 | Paginación de reseñas | **Deuda (O3)** | Tope de 20 + «y N opiniones más». |
| 7 | Votos «útil» | **Fuera** | No está pedido. |
| 8 | FAQ del producto | **Fuera (O1)** | Sin contenido aprobado; diseño futuro: `faq Json?` (`[{q,a}]`, ≤6) o tabla `ProductFaq`. |
| 9 | `sitemap.xml` / `robots.txt` con las fichas | **Deuda (F3)** | Sin índice no tiene sentido hoy; se añade con `STORE_INDEXABLE`. |
| 10 | Una reseña por compra verificada | **Deuda** | Sin cuentas ni pedidos no hay cómo probar la compra; `verifiedPurchase` lo marca el asesor. |
| 11 | Idempotencia del envío | **Riesgo aceptado** | Doble clic → duplicado en cola; se rechaza en moderación. |
| 12 | Límite por producto+IP (además de IP) | **Deuda** | El rate-limit por IP basta para el MVP. |
| 13 | Notificación al asesor de una reseña nueva | **Deuda (F3)** | No hay proveedor de email; el panel muestra el contador. |
| 14 | Exportar reseñas a CSV | **Deuda (F3)** | No está pedido. |
| 15 | `deletedAt` en `Review` | **Decidido** | Borrado físico + auditoría sin PII. |
| 16 | PII en auditoría | **Cubierto** | `before`/`after` limitados; test. |
| 17 | Cambio de versión del consentimiento | **Cubierto** | `consentVersion` por reseña; el copy nuevo no invalida las anteriores. |
| 18 | Accesibilidad del rating | **Cubierto** | Radios con `fieldset`/`legend` y `aria-label` «N de 5 estrellas». |
| 19 | CLS de la galería | **Cubierto** | Aspect-ratio fija y `sizes` correctos. |
| 20 | Reseñas de un producto borrado lógicamente | **Cubierto** | Ocultas en público (404); visibles en admin con etiqueta. |
| 21 | Producto sin galería | **Cubierto** | No se renderiza la sección de imagen (no se inventa un placeholder) y la OG cae a la del sitio. |
| 22 | Producto sin precio | **Cubierto** | Se muestra «Precio en tienda» y el mensaje de WhatsApp omite el precio. |
| 23 | `REVIEWS_ENABLED=false` | **Cubierto** | 423 y sección oculta; no se filtran reseñas existentes. |
| 24 | CSP y JSON-LD | **Deuda (D-F2-11)** | Hoy report-only; nonce/hash cuando se endurezca. |
| 25 | `howToUse` en el seed/CSV | **Cubierto** | El mapeo del seed (F1) se actualiza a `instructions`; el backfill de la migración A cubre los datos existentes. |
| 26 | Formato del cliente sin «Tipo de piel»/«Uso» | **Cubierto** | RF-F2-22 actualiza `formato-productos.md`. |
| 27 | Idioma del copy público | **Cubierto** | Español (`es-CO`); el código en inglés. |
| 28 | Derechos ARCO / Ley 1581 | **Cubierto** | Consentimiento, evidencia, retención y canal de ejercicio (WhatsApp). |
| 29 | `X-Robots-Tag` global | **Cubierto** | `STORE_INDEXABLE` lo condiciona. |
| 30 | Admin indexable | **Cubierto** | El layout del admin y el login declaran `robots: { index: false }` y heredan la política del root al activar `STORE_INDEXABLE`; E2E de meta robots. |

---

## 13. Deuda y diseño futuro (fuera de F2)

- **D-F2-11 (SEO/CSP):** el JSON-LD es inline; cuando la CSP pase a `enforce` necesita
  nonce o hash. Alternativa: servirlo como recurso estático (no recomendado).
- **D-F2-12 (reseñas):** paginación, votos «útil», respuesta del asesor y reporte de abuso
  son F3.
- **D-F2-13 (variantes):** si el cliente necesita tamaños con precios distintos, el modelo
  `ProductVariant` (precio, stock, SKU) es F3 y obliga a revisar `priceLabel`.
- **D-F2-14 (FAQ):** diseño sugerido `Product.faq Json?` con `[{ q, a }]`, ≤6, validado
  como `benefits`; no se crea la columna ahora (YAGNI).
- **D-F2-15 (importación de reseñas):** si existen reseñas externas, se importan con un
  script auditado (`review.import`, actor `SYSTEM`) y `verifiedPurchase=false` salvo
  evidencia.
- **D-F2-16 (caché de PDP):** hoy `force-dynamic`; si el volumen lo justifica, ISR con
  revalidación por webhook del admin (F3).