-- When the provider was last contacted, for the home page service status.
ALTER TABLE "Source" ADD COLUMN "lastCheckedAt" TIMESTAMP(3);
UPDATE "Source" SET "lastCheckedAt" = "lastSyncAt";
