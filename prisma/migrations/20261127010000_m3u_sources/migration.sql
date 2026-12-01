-- M3U playlist sources alongside Xtream Codes
CREATE TYPE "SourceType" AS ENUM ('XTREAM', 'M3U');
ALTER TABLE "Source" ADD COLUMN "type" "SourceType" NOT NULL DEFAULT 'XTREAM',
  ADD COLUMN "playlistUrlEnc" TEXT;
ALTER TABLE "Channel" ADD COLUMN "streamUrlEnc" TEXT;
