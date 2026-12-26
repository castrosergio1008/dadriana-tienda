-- DD-MEDIA-02: add flat media folders. Expand-only: no INSERTs, no backfill.
-- Existing media rows keep folderId IS NULL ("Sin carpeta").

CREATE TABLE "media_folders" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "description" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "media_folders_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "media_folders_slug_key"
    ON "media_folders"("slug") WHERE "deleted_at" IS NULL;

CREATE INDEX "media_folders_position_created_at_id_idx"
    ON "media_folders"("position", "created_at" DESC, "id" DESC);

ALTER TABLE "media" ADD COLUMN "folderId" UUID;

CREATE INDEX "media_folderId_idx" ON "media"("folderId");

ALTER TABLE "media" ADD CONSTRAINT "media_folderId_fkey"
    FOREIGN KEY ("folderId") REFERENCES "media_folders"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
