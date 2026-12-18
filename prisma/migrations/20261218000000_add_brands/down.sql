-- DD-CAT-V2 section 4.4 M1 rollback. Reverses brands + products.brandId in
-- FK-safe order: child constraint, child index and child column first, then
-- the parent indexes and the parent table.
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_brandId_fkey";
DROP INDEX IF EXISTS "products_brandId_idx";
ALTER TABLE "products" DROP COLUMN IF EXISTS "brandId";
DROP INDEX IF EXISTS "brands_is_active_position_idx";
DROP INDEX IF EXISTS "brands_slug_key";
DROP TABLE IF EXISTS "brands";
