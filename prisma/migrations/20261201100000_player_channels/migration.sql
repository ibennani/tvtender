-- AlterTable
ALTER TABLE "PlayerLogin" ADD COLUMN "customList" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "PlayerChannel" (
    "id" TEXT NOT NULL,
    "loginId" TEXT NOT NULL,
    "channelId" TEXT,
    "position" INTEGER NOT NULL,
    "group" TEXT,
    "name" TEXT NOT NULL,
    "categoryName" TEXT,

    CONSTRAINT "PlayerChannel_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlayerChannel_channelId_idx" ON "PlayerChannel"("channelId");

-- CreateIndex
CREATE UNIQUE INDEX "PlayerChannel_loginId_position_key" ON "PlayerChannel"("loginId", "position");

-- AddForeignKey
ALTER TABLE "PlayerChannel" ADD CONSTRAINT "PlayerChannel_loginId_fkey" FOREIGN KEY ("loginId") REFERENCES "PlayerLogin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerChannel" ADD CONSTRAINT "PlayerChannel_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE SET NULL ON UPDATE CASCADE;
