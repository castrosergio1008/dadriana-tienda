-- DD-CAT-V2 section 4.4 M2: categories + product_categories (expand phase).
-- Root categories are seeded here; products are attached through the join
-- table. `slug` uniqueness is a PARTIAL index (deleted rows free the slug).

-- Apertura
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "parentId" UUID,
    "slug" VARCHAR(140) NOT NULL,
    "name" VARCHAR(140) NOT NULL,
    "path" VARCHAR(400) NOT NULL,
    "depth" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "categories_parentId_fkey"
        FOREIGN KEY ("parentId") REFERENCES "categories"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "categories_depth_check" CHECK ("depth" BETWEEN 0 AND 5)
);
CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug") WHERE "deleted_at" IS NULL;
CREATE INDEX "categories_parentId_position_idx" ON "categories"("parentId", "position");
CREATE INDEX "categories_path_idx" ON "categories"("path");

CREATE TABLE "product_categories" (
    "productId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "product_categories_pkey" PRIMARY KEY ("productId", "categoryId"),
    CONSTRAINT "product_categories_productId_fkey"
        FOREIGN KEY ("productId") REFERENCES "products"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "product_categories_categoryId_fkey"
        FOREIGN KEY ("categoryId") REFERENCES "categories"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "product_categories_categoryId_position_idx"
    ON "product_categories"("categoryId", "position");
CREATE UNIQUE INDEX "product_categories_primary_key"
    ON "product_categories"("productId") WHERE "is_primary";

-- Backfill: no hay categorías en F1/F2; solo seed de las rutas que ya existen.
INSERT INTO "categories" ("id", "slug", "name", "path", "depth", "position", "updated_at")
VALUES
    (gen_random_uuid(), 'piel',    'Piel',    '/piel',    0, 0, now()),
    (gen_random_uuid(), 'cabello', 'Cabello', '/cabello', 0, 1, now())
ON CONFLICT ("slug") WHERE "deleted_at" IS NULL DO NOTHING;

-- Cierre: ninguna.
