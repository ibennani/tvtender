-- CreateTable
-- Starts empty on an existing database too. A series missing here keeps the old answer (its info's category only)
-- until the series list is asked again.
CREATE TABLE "VodSeries" (
    "sourceId" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "category" TEXT NOT NULL,

    CONSTRAINT "VodSeries_pkey" PRIMARY KEY ("sourceId","seriesId")
);

-- AddForeignKey
ALTER TABLE "VodSeries" ADD CONSTRAINT "VodSeries_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;
