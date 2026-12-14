-- HDHomeRun emulation: a secret path token per player login (see src/lib/hdhomerun.ts). Existing logins
-- get one too: a volatile default is evaluated for every existing row.
ALTER TABLE "PlayerLogin" ADD COLUMN "hdhrToken" TEXT NOT NULL DEFAULT (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));

-- CreateIndex
CREATE UNIQUE INDEX "PlayerLogin_hdhrToken_key" ON "PlayerLogin"("hdhrToken");
