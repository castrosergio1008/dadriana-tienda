-- Documented rollback for `20261212000000_add_media_audit_hash_chain`.
-- Expand-only migration: it only adds nullable columns. The down script drops
-- them; it never touches `app_config` or any other table.
--
-- Usage (maintenance role only, never from the application):
--   psql "$DATABASE_URL" -f down.sql
--
-- Dropping `rowHash`/`prevHash` destroys the SEC-017 chain. Export the audit
-- history to the WORM archive first; this is a forward-fix rollback in practice
-- (DD-MEDIA-01 section 8.4).

ALTER TABLE "admin_audit" DROP COLUMN IF EXISTS "rowHash";
ALTER TABLE "admin_audit" DROP COLUMN IF EXISTS "prevHash";
