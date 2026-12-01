#!/bin/sh
# Database backup for TV Tender. Run it from anywhere; it works in its own folder (next to docker-compose.yml)
# and keeps the newest 14 dumps in ./backups. Nightly, from your crontab (no sudo needed if you're in the
# docker group):
#   (crontab -l 2>/dev/null; echo "15 3 * * * $HOME/tvtender/backup.sh >> $HOME/tvtender/backups/backup.log 2>&1") | crontab -
# Restore: see the README ("Backups").
#
# Guide programmes and feed channel lists are skipped: the next guide refresh rebuilds them.
# Provider passwords in the dump are encrypted with APP_SECRET from .env, which is NOT in the dump:
# keep a copy of .env somewhere safe, separately.
set -eu
cd "$(dirname "$0")"
KEEP="${KEEP:-14}"
mkdir -p backups
chmod 700 backups

f="backups/tvtender-$(date +%Y%m%d-%H%M%S).dump"
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc \
  --exclude-table-data="\"Program\"" --exclude-table-data="\"EpgChannel\""' > "$f.tmp"

if [ ! -s "$f.tmp" ]; then
  echo "$(date -Is) backup FAILED: empty dump" >&2
  rm -f "$f.tmp"
  exit 1
fi
mv "$f.tmp" "$f"
chmod 600 "$f"

# Keep the newest $KEEP dumps.
ls -1t backups/tvtender-*.dump | tail -n +$((KEEP + 1)) | while read -r old; do rm -f -- "$old"; done
echo "$(date -Is) backup OK: $f ($(du -h "$f" | cut -f1))"
