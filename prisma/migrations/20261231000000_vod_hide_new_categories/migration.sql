-- Film and series categories that first appear in a sync start hidden unless a playlist turns this off.
-- The default keeps the behaviour playlists already have.
ALTER TABLE "Source" ADD COLUMN "vodHideNewCategories" BOOLEAN NOT NULL DEFAULT true;
