-- DD-CAT-V2 section 4.4 M5 rollback: join table, indexes, table, enum.
DROP TABLE IF EXISTS "variant_attribute_values";
DROP INDEX IF EXISTS "product_variants_default_key";
DROP INDEX IF EXISTS "product_variants_productId_position_idx";
DROP INDEX IF EXISTS "product_variants_barcode_key";
DROP INDEX IF EXISTS "product_variants_sku_key";
DROP TABLE IF EXISTS "product_variants";
DROP TYPE IF EXISTS "VariantStatus";
