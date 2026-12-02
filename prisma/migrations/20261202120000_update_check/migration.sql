-- CreateTable
CREATE TABLE "UpdateCheck" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "autoCheck" BOOLEAN NOT NULL DEFAULT false,
    "checkedAt" TIMESTAMP(3),
    "latestVersion" TEXT,
    "latestUrl" TEXT,
    "error" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UpdateCheck_pkey" PRIMARY KEY ("id")
);
