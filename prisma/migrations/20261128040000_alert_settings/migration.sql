-- Alert settings editable in the admin UI (replaces ALERT_IDLE_DAYS / ALERT_EXPIRY_DAYS)
CREATE TABLE "AlertSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "sourceErrors" BOOLEAN NOT NULL DEFAULT true,
    "sourceGraceHours" INTEGER NOT NULL DEFAULT 2,
    "guideFailing" BOOLEAN NOT NULL DEFAULT true,
    "guideFailures" INTEGER NOT NULL DEFAULT 2,
    "expiring" BOOLEAN NOT NULL DEFAULT true,
    "expiryDays" INTEGER NOT NULL DEFAULT 7,
    "mirrorDown" BOOLEAN NOT NULL DEFAULT true,
    "idleDevices" BOOLEAN NOT NULL DEFAULT true,
    "idleDays" INTEGER NOT NULL DEFAULT 3,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AlertSettings_pkey" PRIMARY KEY ("id")
);
