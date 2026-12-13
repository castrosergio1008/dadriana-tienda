-- CreateEnum
CREATE TYPE "MediaScope" AS ENUM ('HOME', 'PRODUCT');

-- CreateEnum
CREATE TYPE "MediaSlot" AS ENUM ('HERO_DESKTOP', 'HERO_MOBILE', 'LOGO', 'OG_IMAGE', 'EDITORIAL_BANNER', 'HIGHLIGHT');

-- CreateTable
CREATE TABLE "media" (
    "id" UUID NOT NULL,
    "storageKey" VARCHAR(400) NOT NULL,
    "url" VARCHAR(600) NOT NULL,
    "mimeType" VARCHAR(100) NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "alt" VARCHAR(255),
    "checksum" VARCHAR(64) NOT NULL,
    "idempotencyKey" VARCHAR(36),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_assignments" (
    "id" UUID NOT NULL,
    "mediaId" UUID NOT NULL,
    "scope" "MediaScope" NOT NULL DEFAULT 'HOME',
    "slot" "MediaSlot" NOT NULL,
    "refKey" VARCHAR(200),
    "position" INTEGER NOT NULL DEFAULT 0,
    "alt" VARCHAR(255),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_sessions" (
    "jti" UUID NOT NULL,
    "adminId" VARCHAR(120) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "userAgent" VARCHAR(255),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_sessions_pkey" PRIMARY KEY ("jti")
);

-- CreateTable
CREATE TABLE "admin_audit" (
    "id" UUID NOT NULL,
    "actorId" VARCHAR(120) NOT NULL,
    "actorType" VARCHAR(40) NOT NULL,
    "action" VARCHAR(80) NOT NULL,
    "entityType" VARCHAR(80) NOT NULL,
    "entityId" VARCHAR(200),
    "before" JSONB,
    "after" JSONB,
    "userAgent" VARCHAR(255),
    "ipHash" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_limit_events" (
    "key" VARCHAR(200) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "windowEnd" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rate_limit_events_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "media_storageKey_key" ON "media"("storageKey");

-- CreateIndex
CREATE UNIQUE INDEX "media_idempotencyKey_key" ON "media"("idempotencyKey");

-- CreateIndex
CREATE INDEX "media_bytes_idx" ON "media"("bytes");

-- CreateIndex
CREATE INDEX "media_assignments_slot_position_idx" ON "media_assignments"("slot", "position");

-- CreateIndex
CREATE UNIQUE INDEX "media_assignments_scope_slot_position_key" ON "media_assignments"("scope", "slot", "position");

-- CreateIndex
CREATE UNIQUE INDEX "media_assignments_mediaId_scope_slot_key" ON "media_assignments"("mediaId", "scope", "slot");

-- CreateIndex
CREATE INDEX "admin_sessions_adminId_idx" ON "admin_sessions"("adminId");

-- CreateIndex
CREATE INDEX "admin_audit_entityType_entityId_idx" ON "admin_audit"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "admin_audit_actorId_createdAt_idx" ON "admin_audit"("actorId", "createdAt");

-- AddForeignKey
ALTER TABLE "media_assignments" ADD CONSTRAINT "media_assignments_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "media"("id") ON DELETE CASCADE ON UPDATE CASCADE;

