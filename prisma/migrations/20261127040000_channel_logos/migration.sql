-- Fallback logos (hotlinked URLs only) and an admin override per channel.
ALTER TABLE "Channel" ADD COLUMN "libraryLogo" TEXT, ADD COLUMN "guideLogo" TEXT, ADD COLUMN "logoOverride" TEXT;
ALTER TABLE "Source" ADD COLUMN "preferFreeLogos" BOOLEAN NOT NULL DEFAULT false;
