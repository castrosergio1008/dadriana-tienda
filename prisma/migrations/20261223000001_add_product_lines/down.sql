-- DD-PROD-LINE-01 PL-M1 rollback (FK-safe order: child constraints/columns first).
DROP FUNCTION IF EXISTS "catalog_promote_product_lines"(integer);
DROP TABLE IF EXISTS "product_line_import";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_lineId_brandId_fkey";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_line_brand_check";
DROP INDEX IF EXISTS "products_lineId_idx";
ALTER TABLE "products" DROP COLUMN IF EXISTS "lineId";
DROP INDEX IF EXISTS "product_lines_bannerMediaId_idx";
DROP INDEX IF EXISTS "product_lines_brandId_is_active_position_idx";
DROP INDEX IF EXISTS "product_lines_id_brandId_key";
DROP INDEX IF EXISTS "product_lines_slug_key";
DROP TABLE IF EXISTS "product_lines";
