-- Stable player-facing channel id. Starts equal to the provider's stream id, so devices that are
-- already set up keep their favourites and channel lists.
ALTER TABLE "Channel" ADD COLUMN "hubId" INTEGER;
UPDATE "Channel" SET "hubId" = "streamId";
ALTER TABLE "Channel" ALTER COLUMN "hubId" SET NOT NULL;
CREATE UNIQUE INDEX "Channel_sourceId_hubId_key" ON "Channel"("sourceId", "hubId");
