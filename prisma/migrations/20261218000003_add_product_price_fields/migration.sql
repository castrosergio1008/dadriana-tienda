-- DD-CAT-V2 section 4.4 M4: price fields + publication timestamp.
--
-- DEVIATION (mechanical, reported): the DD block referenced the column
-- "updated_at" in the publishedAt backfill, but `products` has "updatedAt"
-- (created by 20261215000000_add_product_catalog). The intended value is the
-- last update, so this migration uses "updatedAt". No semantic change.

-- Apertura
ALTER TABLE "products"
    ADD COLUMN "priceCents" BIGINT,
    ADD COLUMN "currency" CHAR(3) NOT NULL DEFAULT 'COP',
    ADD COLUMN "taxRateBp" INTEGER NOT NULL DEFAULT 1900,
    ADD COLUMN "publishedAt" TIMESTAMP(3);

ALTER TABLE "products" ADD CONSTRAINT "products_priceCents_check"
    CHECK ("priceCents" IS NULL OR "priceCents" >= 0);
ALTER TABLE "products" ADD CONSTRAINT "products_taxRateBp_check"
    CHECK ("taxRateBp" >= 0 AND "taxRateBp" <= 10000);
CREATE INDEX "products_published_publishedAt_idx"
    ON "products"("published", "publishedAt" DESC);

-- Parser total: nunca lanza; devuelve NULL si el formato no es reconocido.
-- Puntos = separador de miles; coma + 2 dígitos al final = parte decimal.
CREATE OR REPLACE FUNCTION "catalog_price_label_to_cents"(label text)
RETURNS BIGINT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $$
DECLARE
    raw text;
BEGIN
    raw := (regexp_match(label, '\$\s*([0-9][0-9.,]*)'))[1];
    IF raw IS NULL OR raw = '' THEN
        RETURN NULL;
    END IF;
    BEGIN
        IF raw ~ ',[0-9]{2}$' THEN
            RETURN (replace(split_part(raw, ',', 1), '.', '')::BIGINT * 100)
                 + (replace(split_part(raw, ',', 2), '.', '')::BIGINT);
        ELSE
            RETURN replace(raw, '.', '')::BIGINT * 100;
        END IF;
    EXCEPTION
        -- 22003: desbordamiento de BIGINT (p. ej. $ 900000000000000000).
        -- 22P02: texto no numérico (p. ej. formatos ambiguos).
        WHEN numeric_value_out_of_range OR invalid_text_representation THEN
            RETURN NULL;
    END;
END;
$$;

-- Backfill con marcador: los precios no parseables se marcan una vez y no se
-- reprocesan; nunca se inventa un importe.
CREATE TEMPORARY TABLE "catalog_m4_done" ("productId" UUID PRIMARY KEY);

DO $$
DECLARE
    batch constant integer := 1000;
    max_iter constant integer := 10000;
    stall_limit constant integer := 3;
    i integer := 0;
    marked integer := 0;
    remaining integer := 1;
    prev_remaining integer := -1;
    stall integer := 0;
BEGIN
    LOOP
        i := i + 1;
        EXIT WHEN i > max_iter;

        WITH picked AS (
            SELECT p."id"
              FROM "products" p
             WHERE p."priceCents" IS NULL
               AND p."priceLabel" IS NOT NULL
               AND p."id" NOT IN (SELECT "productId" FROM "catalog_m4_done")
             ORDER BY p."id"
             LIMIT batch
               FOR UPDATE SKIP LOCKED
        ), updated AS (
            UPDATE "products" p
               SET "priceCents" = "catalog_price_label_to_cents"(p."priceLabel")
              FROM picked pk
             WHERE p."id" = pk."id"
            RETURNING p."id"
        )
        INSERT INTO "catalog_m4_done" ("productId")
        SELECT "id" FROM updated
        ON CONFLICT DO NOTHING;

        GET DIAGNOSTICS marked = ROW_COUNT;

        SELECT count(*) INTO remaining
          FROM "products" p
         WHERE p."priceCents" IS NULL
           AND p."priceLabel" IS NOT NULL
           AND "catalog_price_label_to_cents"(p."priceLabel") IS NOT NULL
           AND p."id" NOT IN (SELECT "productId" FROM "catalog_m4_done");

        IF remaining = prev_remaining THEN
            stall := stall + 1;
        ELSE
            stall := 0;
        END IF;
        prev_remaining := remaining;

        RAISE NOTICE 'M4 iter %: marcados=% remaining=% stall=%', i, marked, remaining, stall;
        EXIT WHEN remaining = 0;
        IF stall >= stall_limit THEN
            RAISE EXCEPTION 'M4 estancado tras % iteraciones sin progreso (remaining=%)', stall_limit, remaining;
        END IF;
        PERFORM pg_sleep(0.05);
    END LOOP;

    IF remaining > 0 THEN
        RAISE EXCEPTION 'M4 backfill incompleto: % precios parseables sin priceCents', remaining;
    END IF;
END $$;

DROP TABLE "catalog_m4_done";

-- Backfill de publishedAt: última actualización como aproximación honesta.
UPDATE "products" SET "publishedAt" = "updatedAt"
 WHERE "published" = true AND "publishedAt" IS NULL;

-- Cierre: ninguna (priceCents queda nullable; priceLabel se conserva).
