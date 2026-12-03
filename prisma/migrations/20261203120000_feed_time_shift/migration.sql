-- Admin → Guides: move a feed's programme times by this many minutes (feeds with the wrong time zone).
ALTER TABLE "EpgSource" ADD COLUMN "shiftMinutes" INTEGER NOT NULL DEFAULT 0;
