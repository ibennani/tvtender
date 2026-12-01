-- Player activity dashboard (#5)
ALTER TABLE "PlayerLogin"
  ADD COLUMN "lastIp" TEXT,
  ADD COLUMN "lastCountry" TEXT,
  ADD COLUMN "lastPlayerUa" TEXT,
  ADD COLUMN "lastPlayAt" TIMESTAMP(3),
  ADD COLUMN "lastChannel" TEXT,
  ADD COLUMN "lastListAt" TIMESTAMP(3),
  ADD COLUMN "lastGuideAt" TIMESTAMP(3);

CREATE TYPE "PlayerEventKind" AS ENUM ('PLAY', 'LIST', 'GUIDE');

CREATE TABLE "PlayerEvent" (
    "id" TEXT NOT NULL,
    "loginId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" "PlayerEventKind" NOT NULL,
    "channel" TEXT,
    "country" TEXT,
    CONSTRAINT "PlayerEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlayerEvent_loginId_at_idx" ON "PlayerEvent"("loginId", "at");

ALTER TABLE "PlayerEvent" ADD CONSTRAINT "PlayerEvent_loginId_fkey" FOREIGN KEY ("loginId") REFERENCES "PlayerLogin"("id") ON DELETE CASCADE ON UPDATE CASCADE;
