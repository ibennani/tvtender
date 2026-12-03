-- Settings → Guide: channels without a guide get one made from their name (24/7 channels always do).
ALTER TABLE "GuideSettings" ADD COLUMN "namedGuides" BOOLEAN NOT NULL DEFAULT false;
