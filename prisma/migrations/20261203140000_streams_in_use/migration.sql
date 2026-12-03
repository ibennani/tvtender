-- Streams in use: the provider's count after a channel start (optional, Settings → Alerts) and the hourly check.
ALTER TYPE "AlertKind" ADD VALUE 'STREAMS_FULL';
ALTER TABLE "AlertSettings" ADD COLUMN "streamsFull" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Source" ADD COLUMN "activeConnections" INTEGER,
ADD COLUMN "activeCheckedAt" TIMESTAMP(3),
ADD COLUMN "streamsFullAt" TIMESTAMP(3),
ADD COLUMN "streamsFullDetail" TEXT;
