-- DD-PROD-LINE-01 PL-M1: product_lines + products.lineId (expand phase).
-- No commercial lines or product assignments are invented here. The 33 lines
-- and 103 products are promoted incrementally through product_line_import and
-- catalog_promote_product_lines(), which is idempotent and re-callable.
-- The PL/pgSQL function catalog_promote_product_lines(integer) is SQL-only:
-- Prisma cannot represent functions, so it is managed exclusively by this
-- migration (and dropped by down.sql).
-- Decision of the Comandante (Release 1 CI gate): product_line_import is
-- modeled in prisma/schema.prisma so `prisma migrate diff` is empty; its
-- pending index below deviates minimally from DD §4.4 (plain composite index
-- instead of a partial `WHERE "processedAt" IS NULL` index) so Prisma can
-- represent it exactly as @@index([processedAt, lineSlug]).

-- Apertura
CREATE TABLE "product_lines" (
    "id" UUID NOT NULL,
    "brandId" UUID NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "name" VARCHAR(140) NOT NULL,
    "description" TEXT,
    "bannerMediaId" UUID,
    "bannerAlt" VARCHAR(255),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "seo_title" VARCHAR(200),
    "seo_description" VARCHAR(400),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "product_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_lines_brandId_fkey"
        FOREIGN KEY ("brandId") REFERENCES "brands"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "product_lines_bannerMediaId_fkey"
        FOREIGN KEY ("bannerMediaId") REFERENCES "media"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);
-- Partial slug uniqueness: a logically deleted line frees its slug.
CREATE UNIQUE INDEX "product_lines_slug_key"
    ON "product_lines"("slug") WHERE "deleted_at" IS NULL;
-- Required by the composite FK from products(lineId, brandId).
CREATE UNIQUE INDEX "product_lines_id_brandId_key"
    ON "product_lines"("id", "brandId");
CREATE INDEX "product_lines_brandId_is_active_position_idx"
    ON "product_lines"("brandId", "is_active", "position");
CREATE INDEX "product_lines_bannerMediaId_idx"
    ON "product_lines"("bannerMediaId");

ALTER TABLE "products" ADD COLUMN "lineId" UUID;
CREATE INDEX "products_lineId_idx" ON "products"("lineId");
-- A line on a product requires a non-null brand on that product.
ALTER TABLE "products" ADD CONSTRAINT "products_line_brand_check"
    CHECK ("lineId" IS NULL OR "brandId" IS NOT NULL);
-- MATCH SIMPLE + the CHECK above guarantee full composite enforcement.
ALTER TABLE "products" ADD CONSTRAINT "products_lineId_brandId_fkey"
    FOREIGN KEY ("lineId", "brandId")
    REFERENCES "product_lines"("id", "brandId")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Operational staging for the 33-line / 103-product incremental backfill.
-- One row per (line, optional productSlug); a row with productSlug NULL only
-- declares the line. Errors are recorded per row without aborting the batch.
CREATE TABLE "product_line_import" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "brandSlug" VARCHAR(120),
    "lineSlug" VARCHAR(140) NOT NULL,
    "lineName" VARCHAR(140) NOT NULL,
    "description" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "productSlug" VARCHAR(180),
    "processedAt" TIMESTAMP(3),
    "error" VARCHAR(255),
    CONSTRAINT "product_line_import_pkey" PRIMARY KEY ("id")
);
-- Plain composite index (Comandante decision, DD §4.4 minimal deviation) so
-- Prisma's @@index([processedAt, lineSlug], map: ...) matches the migration.
CREATE INDEX "product_line_import_pending_idx"
    ON "product_line_import"("processedAt", "lineSlug");

-- Batched, idempotent promoter. Call after loading each line's staged rows:
--   SELECT "catalog_promote_product_lines"();
CREATE OR REPLACE FUNCTION "catalog_promote_product_lines"(batch integer DEFAULT 200)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    batch_size constant integer := coalesce(batch, 200);
    picked integer := 0;
    promoted_lines integer := 0;
    assigned integer := 0;
    done_rows integer := 0;
    rejected integer := 0;
    remaining integer := 1;
    stall integer := 0;
    iteration integer := 0;
BEGIN
    IF batch_size < 1 OR batch_size > 1000 THEN
        RAISE EXCEPTION 'catalog_promote_product_lines: batch must be 1..1000';
    END IF;

    CREATE TEMPORARY TABLE IF NOT EXISTS "catalog_pl_batch" (
        "id" UUID PRIMARY KEY,
        "lineSlug" VARCHAR(140) NOT NULL,
        "lineName" VARCHAR(140) NOT NULL,
        "description" TEXT,
        "position" INTEGER NOT NULL,
        "brandSlug" VARCHAR(120),
        "productSlug" VARCHAR(180)
    ) ON COMMIT DROP;

    LOOP
        iteration := iteration + 1;
        EXIT WHEN iteration > 1000;

        TRUNCATE "catalog_pl_batch";
        INSERT INTO "catalog_pl_batch"
            ("id", "lineSlug", "lineName", "description", "position", "brandSlug", "productSlug")
        SELECT imp."id", imp."lineSlug", imp."lineName", imp.description,
               imp."position", imp."brandSlug", imp."productSlug"
          FROM "product_line_import" imp
         WHERE imp."processedAt" IS NULL AND imp."error" IS NULL
         ORDER BY imp."id"
         LIMIT batch_size
           FOR UPDATE SKIP LOCKED;
        GET DIAGNOSTICS picked = ROW_COUNT;
        EXIT WHEN picked = 0;

        -- 1) Materialize one canonical line per (brand, slug) in this batch.
        --    With brandSlug NULL, the single live brand is used; never guess
        --    when zero or multiple live brands exist.
        INSERT INTO "product_lines"
            ("id", "brandId", slug, name, description, position, "updated_at")
        SELECT gen_random_uuid(), rb."brandId", rb."lineSlug",
               min(rb."lineName"), min(rb.description), min(rb."position"), now()
          FROM (
                SELECT pk."lineSlug", pk."lineName", pk.description, pk."position",
                       b.id AS "brandId"
                  FROM "catalog_pl_batch" pk
                  JOIN "brands" b
                    ON b.slug = coalesce(
                         pk."brandSlug",
                         (SELECT min(x.slug) FROM "brands" x
                           WHERE x."deleted_at" IS NULL HAVING count(*) = 1))
                   AND b."deleted_at" IS NULL
               ) rb
         GROUP BY rb."brandId", rb."lineSlug"
        ON CONFLICT (slug) WHERE "deleted_at" IS NULL DO NOTHING;
        GET DIAGNOSTICS promoted_lines = ROW_COUNT;

        -- 2) Assign staged products only when brand matches, line exists and
        --    the product has no line yet (never overwrite an assignment).
        WITH updated AS (
            UPDATE "products" p
               SET "lineId" = pl.id
              FROM "catalog_pl_batch" pk
              JOIN "product_lines" pl
                ON pl.slug = pk."lineSlug" AND pl."deleted_at" IS NULL
             WHERE pk."productSlug" IS NOT NULL
               AND p.slug = pk."productSlug"
               AND p."deletedAt" IS NULL
               AND p."brandId" = pl."brandId"
               AND p."lineId" IS NULL
            RETURNING p.slug
        )
        SELECT count(*) INTO assigned FROM updated;

        -- 3) Mark valid staged rows processed (line-only rows and assigned rows).
        UPDATE "product_line_import" imp
           SET "processedAt" = now()
          FROM "catalog_pl_batch" pk
          JOIN "product_lines" pl
            ON pl.slug = pk."lineSlug" AND pl."deleted_at" IS NULL
         WHERE imp."id" = pk."id"
           AND (
                pk."productSlug" IS NULL
                OR EXISTS (
                    SELECT 1 FROM "products" p
                     WHERE p.slug = pk."productSlug"
                       AND p."deletedAt" IS NULL
                       AND p."brandId" = pl."brandId"
                       AND p."lineId" = pl.id
                )
           );
        GET DIAGNOSTICS done_rows = ROW_COUNT;

        -- 4) Record a stable error on the remaining rows of this batch.
        WITH resolved AS (
            SELECT pk."id", pk."productSlug",
                   b.id AS "brandId", pl.id AS "lineId",
                   p.id AS "productId", p."lineId" AS "productLineId"
              FROM "catalog_pl_batch" pk
              LEFT JOIN "brands" b
                ON b.slug = coalesce(
                     pk."brandSlug",
                     (SELECT min(x.slug) FROM "brands" x
                       WHERE x."deleted_at" IS NULL HAVING count(*) = 1))
               AND b."deleted_at" IS NULL
              LEFT JOIN "product_lines" pl
                ON pl.slug = pk."lineSlug" AND pl."deleted_at" IS NULL
              LEFT JOIN "products" p
                ON p.slug = pk."productSlug" AND p."deletedAt" IS NULL
        )
        UPDATE "product_line_import" imp
           SET "error" = CASE
                 WHEN r."brandId" IS NULL THEN 'BRAND_NOT_FOUND'
                 WHEN r."lineId" IS NULL THEN 'LINE_NOT_FOUND'
                 WHEN r."productSlug" IS NOT NULL AND r."productId" IS NULL THEN 'PRODUCT_NOT_FOUND'
                 WHEN r."productSlug" IS NOT NULL AND r."productLineId" IS NOT NULL
                      THEN 'PRODUCT_LINE_CONFLICT'
                 ELSE 'PRODUCT_BRAND_MISMATCH'
               END
          FROM resolved r
         WHERE imp."id" = r."id"
           AND imp."processedAt" IS NULL
           AND imp."error" IS NULL;
        GET DIAGNOSTICS rejected = ROW_COUNT;

        SELECT count(*) INTO remaining
          FROM "product_line_import"
         WHERE "processedAt" IS NULL AND "error" IS NULL;

        IF done_rows + rejected = 0 THEN stall := stall + 1; ELSE stall := 0; END IF;
        RAISE NOTICE 'product_lines iter %: picked=% lines=% assigned=% done=% rejected=% remaining=%',
            iteration, picked, promoted_lines, assigned, done_rows, rejected, remaining;
        EXIT WHEN remaining = 0;
        IF stall >= 3 THEN
            RAISE EXCEPTION 'catalog_promote_product_lines stalled after % iterations (remaining=%)',
                3, remaining;
        END IF;
        PERFORM pg_sleep(0.05);
    END LOOP;
END $$;

-- Initial pass: no-op on a fresh database; idempotent if staging was preloaded.
SELECT "catalog_promote_product_lines"();

-- Cierre: none. products."lineId" stays nullable for the incremental load.
