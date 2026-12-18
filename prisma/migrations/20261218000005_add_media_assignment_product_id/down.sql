-- DD-CAT-V2 section 4.4 M6 rollback: partial index, FK, column index, column.
DROP INDEX IF EXISTS "media_assignments_scope_slot_productId_position_key";
ALTER TABLE "media_assignments" DROP CONSTRAINT IF EXISTS "media_assignments_productId_fkey";
DROP INDEX IF EXISTS "media_assignments_productId_idx";
ALTER TABLE "media_assignments" DROP COLUMN IF EXISTS "productId";
