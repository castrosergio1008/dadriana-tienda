-- DD-CAT-03 section 4: enriched product card fields.
--
-- Purely additive: no existing column, default or constraint is touched. The
-- rating aggregate is denormalized from `reviews` so the Home/cross-sell card
-- read stays a single query (no N+1) and the admin never edits it by hand.

-- 1) New columns. `ratingCount` defaults to 0 so the card mapper can rely on a
--    non-null total; the rest stay nullable ("sin dato, se omite").
ALTER TABLE "products"
    ADD COLUMN "ratingAverage" DOUBLE PRECISION,
    ADD COLUMN "ratingCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "compareAtPrice" VARCHAR(60),
    ADD COLUMN "stockCount" INTEGER;

-- 2) Integrity bounds Prisma cannot express. The aggregate is a 1..5 average;
--    a negative count or stock would corrupt the card badges.
ALTER TABLE "products" ADD CONSTRAINT "products_ratingAverage_check"
    CHECK ("ratingAverage" IS NULL OR ("ratingAverage" >= 1 AND "ratingAverage" <= 5));
ALTER TABLE "products" ADD CONSTRAINT "products_ratingCount_check"
    CHECK ("ratingCount" >= 0);
ALTER TABLE "products" ADD CONSTRAINT "products_stockCount_check"
    CHECK ("stockCount" IS NULL OR "stockCount" >= 0);

-- 3) Backfill from the approved reviews that already exist. One decimal, the
--    same rounding `buildReviewSummaryFromCounts` applies at runtime. Products
--    without approved reviews keep `ratingAverage = NULL` and
--    `ratingCount = 0`; nothing is invented.
UPDATE "products" p
   SET "ratingAverage" = sub.avg_rating,
       "ratingCount" = sub.cnt
  FROM (
    SELECT "productId",
           ROUND(AVG("rating")::numeric, 1)::double precision AS avg_rating,
           COUNT(*)::integer AS cnt
      FROM "reviews"
     WHERE "status" = 'APPROVED'
     GROUP BY "productId"
  ) sub
 WHERE p."id" = sub."productId";
