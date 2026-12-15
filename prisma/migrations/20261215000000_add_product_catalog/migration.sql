-- DD-CAT-01 C1.1: product catalog expansion (expand/contract).
--
-- 1) Enum: a new value only; PostgreSQL cannot remove an enum value in place.
ALTER TYPE "MediaSlot" ADD VALUE 'PRODUCT_GALLERY';

-- 2) New table; no existing column, default or constraint is touched.
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(180) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "brand" VARCHAR(120) NOT NULL,
    "shortDescription" VARCHAR(400),
    "description" TEXT,
    "howToUse" TEXT,
    "ingredients" TEXT,
    "priceLabel" VARCHAR(60),
    "available" BOOLEAN NOT NULL DEFAULT true,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "seoTitle" VARCHAR(200),
    "seoDescription" VARCHAR(400),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- 3) Catalog indexes.
CREATE UNIQUE INDEX "products_slug_key" ON "products"("slug");
CREATE INDEX "products_published_available_idx" ON "products"("published", "available");

-- 4) Assignment uniqueness becomes per-product: refKey is the product slug for
--    PRODUCT_GALLERY. In HOME, refKey is usually NULL and PostgreSQL does not
--    enforce a unique constraint when a column is NULL, hence step 5.
CREATE UNIQUE INDEX "media_assignments_scope_slot_refKey_position_key"
    ON "media_assignments"("scope", "slot", "refKey", "position");

-- 5) Partial unique index preserving the original Home rule ("one image per
--    slot and position") without affecting PRODUCT galleries.
CREATE UNIQUE INDEX "media_assignments_scope_slot_position_home_key"
    ON "media_assignments"("scope", "slot", "position")
    WHERE "scope" = 'HOME';

-- 6) Contract: drop the previous global unique index. The new indexes are
--    created first so there is never a window without uniqueness.
DROP INDEX "media_assignments_scope_slot_position_key";
