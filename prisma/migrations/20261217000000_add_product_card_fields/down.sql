-- DD-CAT-03 section 4 rollback (staging / empty environments).
--
-- The columns are additive; in production they are left in place. This script
-- is for an environment without card data, as documented in the design doc.

ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_stockCount_check";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_ratingCount_check";
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_ratingAverage_check";
ALTER TABLE "products"
    DROP COLUMN IF EXISTS "stockCount",
    DROP COLUMN IF EXISTS "compareAtPrice",
    DROP COLUMN IF EXISTS "ratingCount",
    DROP COLUMN IF EXISTS "ratingAverage";
