-- Documented rollback for `20261211000000_add_media_admin`.
--
-- This migration is intentionally expand-only. The down script below removes
-- the new tables ONLY when they are empty. If any table holds rows, the
-- rollback is a forward-fix (DD-MEDIA-01 section 4.2.3 / 8.4): do not run a
-- destructive down. Customer content and audit history are never dropped by a
-- rollback.
--
-- Usage (maintenance role only, never from the application):
--   psql "$DATABASE_URL" -f down.sql
--
-- The guards below abort instead of deleting data. Remove a guard manually only
-- after exporting the rows that must be preserved.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "media_assignments") THEN
    RAISE EXCEPTION 'media_assignments is not empty; forward-fix required';
  END IF;
  IF EXISTS (SELECT 1 FROM "media") THEN
    RAISE EXCEPTION 'media is not empty; forward-fix required';
  END IF;
  IF EXISTS (SELECT 1 FROM "admin_sessions") THEN
    RAISE EXCEPTION 'admin_sessions is not empty; forward-fix required';
  END IF;
  IF EXISTS (SELECT 1 FROM "admin_audit") THEN
    RAISE EXCEPTION 'admin_audit is not empty; forward-fix required';
  END IF;
  IF EXISTS (SELECT 1 FROM "rate_limit_events") THEN
    RAISE EXCEPTION 'rate_limit_events is not empty; forward-fix required';
  END IF;
END
$$;

DROP TABLE IF EXISTS "media_assignments";
DROP TABLE IF EXISTS "media";
DROP TABLE IF EXISTS "admin_sessions";
DROP TABLE IF EXISTS "admin_audit";
DROP TABLE IF EXISTS "rate_limit_events";
DROP TYPE IF EXISTS "MediaSlot";
DROP TYPE IF EXISTS "MediaScope";
