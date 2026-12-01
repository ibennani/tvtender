-- CreateTable
CREATE TABLE "GuideSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "ignoreWords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "guideDays" INTEGER,
    "logoLibrary" BOOLEAN,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GuideSettings_pkey" PRIMARY KEY ("id")
);
