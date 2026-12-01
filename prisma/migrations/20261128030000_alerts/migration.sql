-- Admin alerts (#2)
ALTER TABLE "PlayerLogin" ADD COLUMN "idleAlerts" BOOLEAN NOT NULL DEFAULT true;

CREATE TYPE "AlertKind" AS ENUM ('SOURCE_ERROR', 'GUIDE_FAILING', 'EXPIRING', 'IDLE_DEVICE', 'MIRROR_DOWN');

CREATE TABLE "Alert" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" "AlertKind" NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "href" TEXT,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Alert_key_resolvedAt_idx" ON "Alert"("key", "resolvedAt");
CREATE INDEX "Alert_resolvedAt_openedAt_idx" ON "Alert"("resolvedAt", "openedAt");
