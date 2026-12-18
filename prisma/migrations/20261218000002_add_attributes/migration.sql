-- DD-CAT-V2 section 4.4 M3: attributes, attribute_values and
-- product_attribute_values (expand phase). `skinTypes` / `usageTypes` are
-- copied into `product_attribute_values`; the legacy arrays stay until M8.

-- Apertura
CREATE TYPE "AttributeType" AS ENUM ('SELECT', 'TEXT', 'BOOLEAN');

CREATE TABLE "attributes" (
    "id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "type" "AttributeType" NOT NULL DEFAULT 'SELECT',
    "is_filterable" BOOLEAN NOT NULL DEFAULT false,
    "is_variant_axis" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "attributes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "attributes_code_key" ON "attributes"("code");

CREATE TABLE "attribute_values" (
    "id" UUID NOT NULL,
    "attributeId" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "hex_color" VARCHAR(7),
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "attribute_values_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "attribute_values_attributeId_fkey"
        FOREIGN KEY ("attributeId") REFERENCES "attributes"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "attribute_values_attributeId_code_key"
    ON "attribute_values"("attributeId", "code");

CREATE TABLE "product_attribute_values" (
    "productId" UUID NOT NULL,
    "attributeId" UUID NOT NULL,
    "attributeValueId" UUID NOT NULL,
    CONSTRAINT "product_attribute_values_pkey"
        PRIMARY KEY ("productId", "attributeId", "attributeValueId"),
    CONSTRAINT "product_attribute_values_productId_fkey"
        FOREIGN KEY ("productId") REFERENCES "products"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "product_attribute_values_attributeId_fkey"
        FOREIGN KEY ("attributeId") REFERENCES "attributes"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "product_attribute_values_attributeValueId_fkey"
        FOREIGN KEY ("attributeValueId") REFERENCES "attribute_values"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "product_attribute_values_attribute_idx"
    ON "product_attribute_values"("attributeId", "attributeValueId");

-- Seed de los dos attributes que ya existen como arrays.
INSERT INTO "attributes" ("id", "code", "name", "type", "is_filterable", "is_variant_axis", "position", "updated_at")
VALUES
    (gen_random_uuid(), 'skin_type',  'Tipo de piel', 'SELECT', true, false, 0, now()),
    (gen_random_uuid(), 'usage_type', 'Uso',         'SELECT', true, false, 1, now())
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "attribute_values" ("id", "attributeId", "code", "label", "position")
SELECT gen_random_uuid(), a."id", v.code, v.label, v.position
  FROM "attributes" a
  JOIN (VALUES
    ('NORMAL','Normal',0), ('DRY','Seca',1), ('OILY','Grasa',2),
    ('MIXED','Mixta',3), ('SENSITIVE','Sensible',4), ('MATURE','Madura',5)
  ) AS v(code, label, position) ON true
 WHERE a."code" = 'skin_type'
ON CONFLICT DO NOTHING;

INSERT INTO "attribute_values" ("id", "attributeId", "code", "label", "position")
SELECT gen_random_uuid(), a."id", v.code, v.label, v.position
  FROM "attributes" a
  JOIN (VALUES
    ('DAILY','Diario',0), ('NIGHTLY','Nocturno',1),
    ('WEEKLY','Semanal',2), ('AS_NEEDED','Cuando sea necesario',3)
  ) AS v(code, label, position) ON true
 WHERE a."code" = 'usage_type'
ON CONFLICT DO NOTHING;

-- Backfill: casts ::text / ::text[] (el enum[] no compara con varchar) y
-- reintento por par (productId, attributeId) gracias a la vista de pares faltantes.
CREATE TEMPORARY VIEW "catalog_m3_missing" AS
SELECT pr."productId", pr."attributeId", pr."attributeValueId"
  FROM (
        SELECT p."id" AS "productId", a."id" AS "attributeId", av."id" AS "attributeValueId"
          FROM "products" p
          JOIN "attributes" a ON a."code" IN ('skin_type', 'usage_type')
          JOIN LATERAL unnest(
                CASE WHEN a."code" = 'skin_type'
                     THEN p."skinTypes"::text[]
                     ELSE p."usageTypes"::text[]
                END) AS v(code) ON true
          JOIN "attribute_values" av
            ON av."attributeId" = a."id" AND av."code" = v.code
         WHERE p."skinTypes" <> '{}'::"SkinType"[]
            OR p."usageTypes" <> '{}'::"UsageType"[]
       ) pr
  LEFT JOIN "product_attribute_values" pav
    ON pav."productId" = pr."productId"
   AND pav."attributeId" = pr."attributeId"
   AND pav."attributeValueId" = pr."attributeValueId"
 WHERE pav."productId" IS NULL;

DO $$
DECLARE
    batch constant integer := 1000;
    max_iter constant integer := 10000;
    i integer := 0;
    affected integer := 0;
    remaining integer := 1;
    stall integer := 0;
BEGIN
    LOOP
        i := i + 1;
        EXIT WHEN i > max_iter;

        WITH picked AS (
            SELECT "productId", "attributeId", "attributeValueId"
              FROM "catalog_m3_missing"
             ORDER BY "productId", "attributeId", "attributeValueId"
             LIMIT batch
        ), inserted AS (
            INSERT INTO "product_attribute_values" ("productId", "attributeId", "attributeValueId")
            SELECT "productId", "attributeId", "attributeValueId" FROM picked
            ON CONFLICT DO NOTHING
            RETURNING 1
        )
        SELECT count(*) INTO affected FROM inserted;

        SELECT count(*) INTO remaining FROM "catalog_m3_missing";
        IF affected = 0 THEN stall := stall + 1; ELSE stall := 0; END IF;
        RAISE NOTICE 'M3 iter %: insertados=% remaining=% stall=%', i, affected, remaining, stall;
        EXIT WHEN remaining = 0;
        IF stall >= 3 THEN
            RAISE EXCEPTION 'M3 estancado: no se insertan filas y quedan % pares', remaining;
        END IF;
        PERFORM pg_sleep(0.05);
    END LOOP;

    IF remaining > 0 THEN
        RAISE EXCEPTION 'M3 backfill incompleto: % pares (producto, atributo, valor) sin copiar', remaining;
    END IF;
END $$;

DROP VIEW "catalog_m3_missing";
