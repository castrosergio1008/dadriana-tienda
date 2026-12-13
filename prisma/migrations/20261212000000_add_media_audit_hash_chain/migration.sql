-- AlterTable
ALTER TABLE "admin_audit" ADD COLUMN     "prevHash" VARCHAR(64),
ADD COLUMN     "rowHash" VARCHAR(64);

