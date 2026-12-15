-- DD-CAT-02 section 4.2.4: migration A rollback (staging / empty environments).
--
-- In production the new columns and the `reviews` table are additive and are
-- intentionally left in place; rolling back schema must never delete review
-- data. This script is for an environment without data (staging), as documented
-- in the design doc.

DROP TABLE IF EXISTS "reviews";
DROP INDEX IF EXISTS "products_usageTypes_gin";
DROP INDEX IF EXISTS "products_skinTypes_gin";
ALTER TABLE "products"
    DROP COLUMN IF EXISTS "usageTypes",
    DROP COLUMN IF EXISTS "skinTypes",
    DROP COLUMN IF EXISTS "size",
    DROP COLUMN IF EXISTS "precautions",
    DROP COLUMN IF EXISTS "instructions",
    DROP COLUMN IF EXISTS "benefits";
DROP TYPE IF EXISTS "ReviewStatus";
DROP TYPE IF EXISTS "UsageType";
DROP TYPE IF EXISTS "SkinType";