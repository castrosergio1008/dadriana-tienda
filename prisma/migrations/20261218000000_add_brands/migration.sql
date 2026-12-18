-- DD-CAT-V2 section 4.4 M1: brands entity + products.brandId (expand phase).
--
-- The reserved 'sin-marca' brand absorbs products whose free-text brand is
-- blank or normalizes to an empty slug; no commercial brand is invented.
-- Only the backfill section (from the reserved-brand INSERT onwards) is
-- idempotent: it reuses ON CONFLICT ("slug") WHERE "deleted_at" IS NULL
-- DO NOTHING and only touches products with brandId IS NULL.

-- Apertura
CREATE TABLE "brands" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(120) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "brands_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "brands_slug_key" ON "brands"("slug") WHERE "deleted_at" IS NULL;
CREATE INDEX "brands_is_active_position_idx" ON "brands"("is_active", "position");

ALTER TABLE "products" ADD COLUMN "brandId" UUID;
CREATE INDEX "products_brandId_idx" ON "products"("brandId");
ALTER TABLE "products" ADD CONSTRAINT "products_brandId_fkey"
    FOREIGN KEY ("brandId") REFERENCES "brands"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Marca reservada para productos con brand vacía (no se inventa una marca comercial).
-- Una marca real llamada "Sin Marca" / "sin-marca" normaliza al mismo slug y se
-- fusiona intencionadamente con esta fila (mismo concepto, una sola marca).
INSERT INTO "brands" ("id", "slug", "name", "is_active", "position", "updated_at")
VALUES (gen_random_uuid(), 'sin-marca', 'Sin marca', true, 9999, now())
ON CONFLICT ("slug") WHERE "deleted_at" IS NULL DO NOTHING;

-- Backfill: INSERT y UPDATE en sentencias separadas; dedupe por slug normalizado
-- (DISTINCT ON) y asignación por slug. Las marcas vacías se asignan a 'sin-marca'.
CREATE TEMPORARY TABLE "catalog_m1_done" ("productId" UUID PRIMARY KEY);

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

        -- 1) INSERT: una marca por slug normalizado (canónico: min(display_name)).
        INSERT INTO "brands" ("id", "slug", "name", "is_active", "position", "updated_at")
        SELECT gen_random_uuid(), s.norm_slug, min(s.display_name), true, 0, now()
          FROM (
                SELECT DISTINCT ON (n.norm_slug) n.norm_slug, n.display_name
                  FROM (
                        SELECT CASE WHEN btrim(p."brand") = ''
                                      OR trim(both '-' from lower(regexp_replace(p."brand", '[^a-zA-Z0-9]+', '-', 'g'))) = ''
                                    THEN 'sin-marca'
                                    ELSE trim(both '-' from lower(regexp_replace(p."brand", '[^a-zA-Z0-9]+', '-', 'g'))) END AS norm_slug,
                               CASE WHEN btrim(p."brand") = ''
                                      OR trim(both '-' from lower(regexp_replace(p."brand", '[^a-zA-Z0-9]+', '-', 'g'))) = ''
                                    THEN 'Sin marca' ELSE p."brand" END AS display_name
                  FROM "products" p
                 WHERE p."brandId" IS NULL
                   AND p."id" NOT IN (SELECT "productId" FROM "catalog_m1_done")
                       ) n
                 ORDER BY n.norm_slug, n.display_name
               ) s
         WHERE s.norm_slug <> ''
         GROUP BY s.norm_slug
        ON CONFLICT ("slug") WHERE "deleted_at" IS NULL DO NOTHING;

        -- 2) UPDATE: asigna por slug normalizado.
        WITH picked AS (
            SELECT p."id",
                   CASE WHEN btrim(p."brand") = ''
                             OR trim(both '-' from lower(regexp_replace(p."brand", '[^a-zA-Z0-9]+', '-', 'g'))) = ''
                        THEN 'sin-marca'
                        ELSE trim(both '-' from lower(regexp_replace(p."brand", '[^a-zA-Z0-9]+', '-', 'g'))) END AS norm_slug
              FROM "products" p
             WHERE p."brandId" IS NULL
               AND p."id" NOT IN (SELECT "productId" FROM "catalog_m1_done")
             ORDER BY p."id"
             LIMIT batch
               FOR UPDATE SKIP LOCKED
        ), updated AS (
            UPDATE "products" p
               SET "brandId" = b."id"
              FROM picked pk
              JOIN "brands" b ON b."slug" = pk.norm_slug
                            AND b."deleted_at" IS NULL
             WHERE p."id" = pk."id"
            RETURNING p."id"
        )
        INSERT INTO "catalog_m1_done" ("productId")
        SELECT "id" FROM updated
        ON CONFLICT DO NOTHING;

        GET DIAGNOSTICS marked = ROW_COUNT;

        SELECT count(*) INTO remaining
          FROM "products" p
         WHERE p."brandId" IS NULL
           AND p."id" NOT IN (SELECT "productId" FROM "catalog_m1_done");

        -- Contador de estancamiento: un lock transitorio (SKIP LOCKED) no debe
        -- convertirse en fallo inmediato, pero tampoco en bucle infinito.
        IF remaining = prev_remaining THEN
            stall := stall + 1;
        ELSE
            stall := 0;
        END IF;
        prev_remaining := remaining;

        RAISE NOTICE 'M1 iter %: marcados=% remaining=% stall=%', i, marked, remaining, stall;
        EXIT WHEN remaining = 0;
        IF stall >= stall_limit THEN
            RAISE EXCEPTION 'M1 estancado tras % iteraciones sin progreso (remaining=%)', stall_limit, remaining;
        END IF;
        PERFORM pg_sleep(0.05);
    END LOOP;

    IF remaining > 0 THEN
        RAISE EXCEPTION 'M1 backfill incompleto: % productos con marca no vacia siguen sin brandId', remaining;
    END IF;
END $$;

DROP TABLE "catalog_m1_done";
