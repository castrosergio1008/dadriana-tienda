-- DD-CAT-V2 section 4.4 M6: media_assignments.productId (expand phase).
-- `refKey` is still written during the dual-write window; M8 retires it.

-- Apertura
ALTER TABLE "media_assignments" ADD COLUMN "productId" UUID;
CREATE INDEX "media_assignments_productId_idx" ON "media_assignments"("productId");
ALTER TABLE "media_assignments" ADD CONSTRAINT "media_assignments_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "products"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill con marcador: se itera hasta que no quede ningún assignment sin
-- procesar y, al final, se exige 0 huérfanos.
CREATE TEMPORARY TABLE "catalog_m6_done" ("assignmentId" UUID PRIMARY KEY);
CREATE TEMPORARY TABLE "catalog_m6_batch" ("assignmentId" UUID PRIMARY KEY);

DO $$
DECLARE
    batch constant integer := 1000;
    max_iter constant integer := 10000;
    stall_limit constant integer := 3;
    i integer := 0;
    picked integer := 0;
    assigned integer := 0;
    remaining integer := 0;
    stall integer := 0;
BEGIN
    LOOP
        i := i + 1;
        EXIT WHEN i > max_iter;

        DELETE FROM "catalog_m6_batch";
        INSERT INTO "catalog_m6_batch" ("assignmentId")
        SELECT ma."id"
          FROM "media_assignments" ma
         WHERE ma."scope" = 'PRODUCT'
           AND ma."slot" = 'PRODUCT_GALLERY'
           AND ma."productId" IS NULL
           AND ma."id" NOT IN (SELECT "assignmentId" FROM "catalog_m6_done")
         ORDER BY ma."id"
         LIMIT batch;
        GET DIAGNOSTICS picked = ROW_COUNT;
        EXIT WHEN picked = 0;

        -- Solo se marcan las filas realmente asignadas; las huerfanas quedan sin
        -- marcar y el contador de estancamiento dispara el RAISE EXCEPTION.
        WITH updated AS (
            UPDATE "media_assignments" ma
               SET "productId" = p."id"
              FROM "products" p
             WHERE ma."id" IN (SELECT "assignmentId" FROM "catalog_m6_batch")
               AND ma."refKey" = p."slug"
            RETURNING ma."id"
        )
        INSERT INTO "catalog_m6_done" ("assignmentId")
        SELECT "id" FROM updated
        ON CONFLICT DO NOTHING;

        GET DIAGNOSTICS assigned = ROW_COUNT;

        SELECT count(*) INTO remaining
          FROM "media_assignments" ma
         WHERE ma."scope" = 'PRODUCT'
           AND ma."slot" = 'PRODUCT_GALLERY'
           AND ma."productId" IS NULL;

        IF assigned = 0 THEN stall := stall + 1; ELSE stall := 0; END IF;
        RAISE NOTICE 'M6 iter %: lote=% asignados=% remaining=% stall=%', i, picked, assigned, remaining, stall;
        IF stall >= stall_limit THEN
            RAISE EXCEPTION
                'M6: % assignments PRODUCT_GALLERY con productId NULL (huerfanos) tras % iteraciones sin avance. Revisar refKey sin producto y decidir cuarentena o borrado.',
                remaining, stall_limit;
        END IF;
        PERFORM pg_sleep(0.05);
    END LOOP;

    -- Recálculo final fuera del bucle: si la tabla está vacía, `picked = 0`
    -- sale antes de actualizar `remaining` y el mensaje no debe ser falso.
    SELECT count(*) INTO remaining
      FROM "media_assignments" ma
     WHERE ma."scope" = 'PRODUCT'
       AND ma."slot" = 'PRODUCT_GALLERY'
       AND ma."productId" IS NULL;

    IF remaining > 0 THEN
        RAISE EXCEPTION
            'M6 backfill incompleto: % assignments PRODUCT_GALLERY con productId NULL (huerfanos). Revisar refKey sin producto y decidir cuarentena o borrado.',
            remaining;
    END IF;
END $$;

DROP TABLE "catalog_m6_batch";
DROP TABLE "catalog_m6_done";

-- Unicidad por FK para el ámbito PRODUCT; la regla (scope, slot, refKey, position)
-- y el índice parcial HOME se mantienen intactos.
CREATE UNIQUE INDEX "media_assignments_scope_slot_productId_position_key"
    ON "media_assignments"("scope", "slot", "productId", "position")
    WHERE "scope" = 'PRODUCT';

-- Cierre: ninguna (refKey se sigue escribiendo en dual-write hasta M8).
