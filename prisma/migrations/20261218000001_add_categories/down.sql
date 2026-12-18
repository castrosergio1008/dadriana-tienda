-- DD-CAT-V2 section 4.4 M2 rollback: join table first, then categories.
DROP INDEX IF EXISTS "product_categories_primary_key";
DROP INDEX IF EXISTS "product_categories_categoryId_position_idx";
DROP TABLE IF EXISTS "product_categories";
DROP INDEX IF EXISTS "categories_path_idx";
DROP INDEX IF EXISTS "categories_parentId_position_idx";
DROP INDEX IF EXISTS "categories_slug_key";
DROP TABLE IF EXISTS "categories";
