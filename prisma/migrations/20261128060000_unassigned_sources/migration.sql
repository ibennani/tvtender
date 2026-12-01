-- Unassigned playlists: a source may have no owner yet
ALTER TABLE "Source" DROP CONSTRAINT "Source_ownerUserId_fkey";
ALTER TABLE "Source" ALTER COLUMN "ownerUserId" DROP NOT NULL;
ALTER TABLE "Source" ADD CONSTRAINT "Source_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
