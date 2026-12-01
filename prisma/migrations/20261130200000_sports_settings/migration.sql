-- CreateTable
CREATE TABLE "SportsSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "eventGuide" BOOLEAN NOT NULL DEFAULT false,
    "favoriteTeams" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SportsSettings_pkey" PRIMARY KEY ("id")
);
