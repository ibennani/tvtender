-- Guide (EPG) ingest and channel matching
ALTER TABLE "Source" ADD COLUMN "guideRequestedAt" TIMESTAMP(3);

ALTER TABLE "Channel" ADD COLUMN "epgMatch" TEXT,
  ADD COLUMN "epgMatchFeedId" TEXT,
  ADD COLUMN "epgMatchHow" TEXT;

ALTER TABLE "EpgSource" ADD COLUMN "lastError" TEXT,
  ADD COLUMN "channelCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "programCount" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "EpgChannel" (
  "id" TEXT NOT NULL,
  "epgSourceId" TEXT NOT NULL,
  "xmltvId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "icon" TEXT,
  CONSTRAINT "EpgChannel_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EpgChannel_epgSourceId_xmltvId_key" ON "EpgChannel"("epgSourceId", "xmltvId");
ALTER TABLE "EpgChannel" ADD CONSTRAINT "EpgChannel_epgSourceId_fkey" FOREIGN KEY ("epgSourceId") REFERENCES "EpgSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
