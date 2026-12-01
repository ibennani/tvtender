#!/bin/sh
set -e

echo "[entrypoint] applying database migrations"
prisma migrate deploy --schema ./prisma/schema.prisma

node ./scripts/bootstrap.mjs

echo "[entrypoint] starting app on :${PORT}"
exec node server.js
