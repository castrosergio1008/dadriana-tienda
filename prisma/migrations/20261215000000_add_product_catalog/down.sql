-- DD-CAT-01 C1.1 rollback: restore the previous assignment uniqueness.
--
-- The global unique index can only be recreated when HOME has no duplicate
-- (scope, slot, position) rows. The caller must verify that before running this
-- script; otherwise PostgreSQL fails the CREATE UNIQUE INDEX and the migration
-- stops, which is the safe outcome.
CREATE UNIQUE INDEX "media_assignments_scope_slot_position_key"
    ON "media_assignments"("scope", "slot", "position");

DROP INDEX "media_assignments_scope_slot_position_home_key";
DROP INDEX "media_assignments_scope_slot_refKey_position_key";

-- The `products` table is intentionally preserved: rolling back the schema must
-- never delete catalog data. Dropping it is a separate, explicit step that
-- requires a backup.
--
-- `PRODUCT_GALLERY` stays as an unused enum value: PostgreSQL cannot remove an
-- enum value, and an unused value is harmless (DD-CAT-01 section 8.2).
