-- Add optional mobile banner variant for product line landing pages.
-- Expansion only: nullable column, new index, new FK (RESTRICT like desktop banner).

ALTER TABLE "product_lines" ADD COLUMN "mobileBannerMediaId" UUID;

CREATE INDEX "product_lines_mobileBannerMediaId_idx"
    ON "product_lines"("mobileBannerMediaId");

ALTER TABLE "product_lines" ADD CONSTRAINT "product_lines_mobileBannerMediaId_fkey"
    FOREIGN KEY ("mobileBannerMediaId") REFERENCES "media"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
