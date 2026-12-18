-- DD-CAT-V2 section 4.4 M5: product variants + variant attribute values.
-- `sku` / `barcode` / `is_default` unicity is PARTIAL (deleted rows free them).

-- Apertura
CREATE TYPE "VariantStatus" AS ENUM ('ACTIVE', 'OUT_OF_STOCK', 'DISCONTINUED');

CREATE TABLE "product_variants" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "sku" VARCHAR(60),
    "barcode" VARCHAR(60),
    "presentation" VARCHAR(60),
    "priceCents" BIGINT,
    "compareAtPriceCents" BIGINT,
    "costCents" BIGINT,
    "status" "VariantStatus" NOT NULL DEFAULT 'ACTIVE',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "product_variants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_variants_productId_fkey"
        FOREIGN KEY ("productId") REFERENCES "products"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "product_variants_price_check"
        CHECK ("priceCents" IS NULL OR "priceCents" >= 0),
    CONSTRAINT "product_variants_compare_at_check"
        CHECK ("compareAtPriceCents" IS NULL OR "compareAtPriceCents" >= 0),
    CONSTRAINT "product_variants_cost_check"
        CHECK ("costCents" IS NULL OR "costCents" >= 0),
    CONSTRAINT "product_variants_offer_check"
        CHECK ("compareAtPriceCents" IS NULL OR "priceCents" IS NULL OR "compareAtPriceCents" > "priceCents")
);
-- Únicos y default excluyen borrados lógicos.
CREATE UNIQUE INDEX "product_variants_sku_key"
    ON "product_variants"("sku") WHERE "sku" IS NOT NULL AND "deleted_at" IS NULL;
CREATE UNIQUE INDEX "product_variants_barcode_key"
    ON "product_variants"("barcode") WHERE "barcode" IS NOT NULL AND "deleted_at" IS NULL;
CREATE INDEX "product_variants_productId_position_idx"
    ON "product_variants"("productId", "position");
CREATE UNIQUE INDEX "product_variants_default_key"
    ON "product_variants"("productId") WHERE "is_default" AND "deleted_at" IS NULL;

CREATE TABLE "variant_attribute_values" (
    "variantId" UUID NOT NULL,
    "attributeId" UUID NOT NULL,
    "attributeValueId" UUID NOT NULL,
    CONSTRAINT "variant_attribute_values_pkey" PRIMARY KEY ("variantId", "attributeId"),
    CONSTRAINT "variant_attribute_values_variantId_fkey"
        FOREIGN KEY ("variantId") REFERENCES "product_variants"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "variant_attribute_values_attributeId_fkey"
        FOREIGN KEY ("attributeId") REFERENCES "attributes"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "variant_attribute_values_attributeValueId_fkey"
        FOREIGN KEY ("attributeValueId") REFERENCES "attribute_values"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Backfill: una variante por defecto por producto; size -> presentation (DD-CAT2-Q7).
-- sku queda NULL a propósito: no se inventan códigos.
INSERT INTO "product_variants"
    ("id", "productId", "sku", "presentation", "priceCents", "status", "is_default", "position", "updated_at")
SELECT gen_random_uuid(), p."id", NULL, p."size", p."priceCents", 'ACTIVE', true, 0, now()
  FROM "products" p
 WHERE p."deletedAt" IS NULL
   AND NOT EXISTS (
       SELECT 1 FROM "product_variants" v
        WHERE v."productId" = p."id" AND v."is_default" AND v."deleted_at" IS NULL
   )
ON CONFLICT DO NOTHING;

-- Cierre: ninguna.
