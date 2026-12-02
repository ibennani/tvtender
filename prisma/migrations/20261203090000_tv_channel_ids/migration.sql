-- AlterTable
ALTER TABLE "PlayerLogin" ADD COLUMN "pendingTvIds" JSONB;

-- CreateTable
CREATE TABLE "TvChannelId" (
    "loginId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "tvId" INTEGER NOT NULL,

    CONSTRAINT "TvChannelId_pkey" PRIMARY KEY ("loginId","channelId")
);

-- CreateIndex
CREATE UNIQUE INDEX "TvChannelId_loginId_tvId_key" ON "TvChannelId"("loginId", "tvId");

-- CreateIndex
CREATE INDEX "TvChannelId_channelId_idx" ON "TvChannelId"("channelId");

-- AddForeignKey
ALTER TABLE "TvChannelId" ADD CONSTRAINT "TvChannelId_loginId_fkey" FOREIGN KEY ("loginId") REFERENCES "PlayerLogin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TvChannelId" ADD CONSTRAINT "TvChannelId_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
