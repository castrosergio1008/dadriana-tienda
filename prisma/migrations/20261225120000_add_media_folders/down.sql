-- DD-MEDIA-02 rollback (destructive for folder metadata; requires explicit
-- Commander approval). Reverts the expand-only migration.
ALTER TABLE "media" DROP CONSTRAINT "media_folderId_fkey";
DROP INDEX IF EXISTS "media_folderId_idx";
ALTER TABLE "media" DROP COLUMN "folderId";
DROP TABLE IF EXISTS "media_folders";
