-- What happens to movie and series categories that first appear on a playlist. Existing playlists keep hiding them.
ALTER TABLE "Source" ADD COLUMN IF NOT EXISTS "vodHideNewCategories" BOOLEAN NOT NULL DEFAULT true;
