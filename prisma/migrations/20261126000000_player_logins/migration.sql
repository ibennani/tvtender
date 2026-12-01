-- DropForeignKey
ALTER TABLE "PlaylistToken" DROP CONSTRAINT "PlaylistToken_userId_fkey";

-- DropForeignKey
ALTER TABLE "PlaylistToken" DROP CONSTRAINT "PlaylistToken_profileId_fkey";

-- AlterTable
ALTER TABLE "Source" ADD COLUMN     "hideNewCategories" BOOLEAN NOT NULL DEFAULT false;

-- DropTable
DROP TABLE "PlaylistToken";

-- CreateTable
CREATE TABLE "PlayerLogin" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "passwordEnc" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "lastUserAgent" TEXT,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "PlayerLogin_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlayerLogin_username_key" ON "PlayerLogin"("username");

-- CreateIndex
CREATE INDEX "PlayerLogin_userId_idx" ON "PlayerLogin"("userId");

-- CreateIndex
CREATE INDEX "PlayerLogin_sourceId_idx" ON "PlayerLogin"("sourceId");

-- AddForeignKey
ALTER TABLE "PlayerLogin" ADD CONSTRAINT "PlayerLogin_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerLogin" ADD CONSTRAINT "PlayerLogin_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

