-- DD-CAT-V2 section 4.4 M4 rollback: function, index, constraints, columns.
DROP FUNCTION IF EXISTS "catalog_price_label_to_cents"(text);
DROP INDEX IF EXISTS "products_published_publishedAt_idx";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_taxRateBp_check";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_priceCents_check";
ALTER TABLE "products"
    DROP COLUMN IF EXISTS "publishedAt",
    DROP COLUMN IF EXISTS "taxRateBp",
    DROP COLUMN IF EXISTS "currency",
    DROP COLUMN IF EXISTS "priceCents";
