-- DD-CAT-02 section 4.2.4: migration A (expand/contract).
--
-- Everything below is additive. The old `howToUse` column is NOT dropped here:
-- migration B (`20261223000000_drop_product_how_to_use`) runs 24 h after this
-- code is live, once no reader references it anymore.

-- 1) New enums (creating a type is safe inside the migration transaction).
CREATE TYPE "SkinType" AS ENUM ('NORMAL', 'DRY', 'OILY', 'MIXED', 'SENSITIVE', 'MATURE');
CREATE TYPE "UsageType" AS ENUM ('DAILY', 'NIGHTLY', 'WEEKLY', 'AS_NEEDED');
CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- 2) Product expansion. No existing column, default or constraint is touched.
ALTER TABLE "products"
    ADD COLUMN "benefits" TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN "instructions" TEXT,
    ADD COLUMN "precautions" TEXT,
    ADD COLUMN "size" VARCHAR(40),
    ADD COLUMN "skinTypes" "SkinType"[] NOT NULL DEFAULT '{}',
    ADD COLUMN "usageTypes" "UsageType"[] NOT NULL DEFAULT '{}';

-- 3) Backfill: `howToUse` -> `instructions` (expand/contract step 1).
UPDATE "products"
   SET "instructions" = "howToUse"
 WHERE "howToUse" IS NOT NULL
   AND "instructions" IS NULL;

-- 4) GIN indexes for the future F3 containment filters.
CREATE INDEX "products_skinTypes_gin" ON "products" USING GIN ("skinTypes");
CREATE INDEX "products_usageTypes_gin" ON "products" USING GIN ("usageTypes");

-- 5) Review table. `rating` is bounded by a CHECK because Prisma cannot
--    express it in the schema; the constraint is intentionally not managed by
--    Prisma (same pattern as the partial Home index in DD-CAT-01).
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "authorName" VARCHAR(80) NOT NULL,
    "authorEmail" VARCHAR(200),
    "verifiedPurchase" BOOLEAN NOT NULL DEFAULT false,
    "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "consentVersion" VARCHAR(20) NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "moderatedAt" TIMESTAMP(3),
    "moderatedBy" VARCHAR(120),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reviews_rating_check" CHECK ("rating" >= 1 AND "rating" <= 5)
);

CREATE INDEX "reviews_productId_status_createdAt_idx"
    ON "reviews"("productId", "status", "createdAt");
CREATE INDEX "reviews_status_createdAt_idx" ON "reviews"("status", "createdAt");

ALTER TABLE "reviews"
    ADD CONSTRAINT "reviews_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "products"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;