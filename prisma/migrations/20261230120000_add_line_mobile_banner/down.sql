ALTER TABLE "product_lines" DROP CONSTRAINT IF EXISTS "product_lines_mobileBannerMediaId_fkey";
DROP INDEX IF EXISTS "product_lines_mobileBannerMediaId_idx";
ALTER TABLE "product_lines" DROP COLUMN IF EXISTS "mobileBannerMediaId";
