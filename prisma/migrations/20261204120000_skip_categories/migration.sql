-- "Don't import" categories: their channels are not stored at sync.
ALTER TABLE "Category" ADD COLUMN "skipped" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Category" ADD COLUMN "providerChannels" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Source" ADD COLUMN "skipNewCategories" BOOLEAN NOT NULL DEFAULT false;
-- Until the next sync, the stored count is the best guess.
UPDATE "Category" c SET "providerChannels" = (SELECT count(*) FROM "Channel" h WHERE h."categoryId" = c.id);
