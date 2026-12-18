-- Restores the legacy default removed by the forward migration. Idempotent:
-- setting a default that is already present is a no-op.
ALTER TABLE "app_config" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
