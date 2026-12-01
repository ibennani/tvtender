#!/bin/sh
# TV Tender installer. Read it first if you like: it only works inside its own folder (default ~/tvtender).
#
#   curl -fsSL https://github.com/tvtender/tvtender/releases/latest/download/install.sh | sh
#
# What it does:
#   1. checks Docker and the Compose plugin are installed
#   2. downloads docker-compose.yml and backup.sh from the latest release into ~/tvtender
#   3. writes .env with freshly generated secrets (only if there isn't one: re-running never touches them)
#   4. pulls the images and starts TV Tender, then prints the address and the one-time setup code
#
# Re-running it updates: newest release, newest images, a restart. Your data and settings stay.
#
# Options (environment variables):
#   TVTENDER_DIR=/opt/tvtender      where to install (default ~/tvtender)
#   DOMAIN=tv.example.com           turn on built-in HTTPS for this domain (asked interactively if not set)
#   PORT=3100                       port on this machine (without HTTPS)
#   TVTENDER_IMAGE=...              a different image (testing)
#   TVTENDER_SRC_DIR=...            take the files from this folder instead of downloading them (testing)
set -eu

DIR="${TVTENDER_DIR:-$HOME/tvtender}"
BASE_URL="${TVTENDER_BASE_URL:-https://github.com/tvtender/tvtender/releases/latest/download}"

say() { printf '%s\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

# 1. Docker -------------------------------------------------------------------------------------------
command -v docker >/dev/null 2>&1 || die "Docker isn't installed. Install it first: https://docs.docker.com/engine/install/ (or: curl -fsSL https://get.docker.com | sh)"
DOCKER="docker"
if ! docker info >/dev/null 2>&1; then
  if command -v sudo >/dev/null 2>&1 && sudo -n docker info >/dev/null 2>&1; then DOCKER="sudo docker"
  elif command -v sudo >/dev/null 2>&1; then
    say "Docker needs sudo on this machine (or add yourself to the docker group: sudo usermod -aG docker \$USER, then log in again)."
    sudo docker info >/dev/null 2>&1 || die "Can't talk to Docker, even with sudo. Is it running?"
    DOCKER="sudo docker"
  else die "Can't talk to Docker. Is it running, and are you in the docker group?"
  fi
fi
$DOCKER compose version >/dev/null 2>&1 || die "The Docker Compose plugin is missing ('docker compose'). See https://docs.docker.com/compose/install/linux/"

# 2. Folder and files -----------------------------------------------------------------------------------
mkdir -p "$DIR"
cd "$DIR"
say "Installing TV Tender in $DIR"
fetch() { # fetch <file>: from TVTENDER_SRC_DIR (testing) or the release; replaced only after a full download
  if [ -n "${TVTENDER_SRC_DIR:-}" ]; then cp "$TVTENDER_SRC_DIR/$1" "$1.new"
  elif command -v curl >/dev/null 2>&1; then curl -fsSL "$BASE_URL/$1" -o "$1.new"
  elif command -v wget >/dev/null 2>&1; then wget -qO "$1.new" "$BASE_URL/$1"
  else die "Needs curl or wget to download $1"
  fi || { rm -f "$1.new"; die "Couldn't download $1 from $BASE_URL"; }
  mv "$1.new" "$1"
}
fetch docker-compose.yml
fetch backup.sh
chmod 700 backup.sh

# 3. .env with generated secrets (first run only) -------------------------------------------------------
secret() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c "$1"; }
ask() { # ask "question" default -> answer (default when there's no terminal, e.g. in CI)
  if [ -r /dev/tty ] && [ -w /dev/tty ] && [ -z "${CI:-}" ]; then
    printf '%s ' "$1" >/dev/tty; read -r a </dev/tty || a=""; printf '%s' "${a:-$2}"
  else printf '%s' "$2"; fi
}
if [ -f .env ]; then
  say "Keeping the existing .env (your secrets and settings)."
else
  # Data from an earlier install (the volume outlives the folder) can only be opened with that install's .env.
  # New secrets would lock the app out of its own database, so stop and let the user choose. Never delete it here.
  if $DOCKER volume inspect tvtender_db >/dev/null 2>&1; then
    die "Found data from an earlier TV Tender install (Docker volume tvtender_db), but no .env in $DIR.
  To keep that data: put your backed-up .env in $DIR and run this again.
  To start fresh instead (deletes everything in it): docker volume rm tvtender_db, then run this again."
  fi
  domain="${DOMAIN-__ask__}"
  if [ "$domain" = "__ask__" ]; then
    domain=$(ask "Domain for built-in HTTPS, e.g. tv.example.com (Enter to skip and use http on port ${PORT:-3100}):" "")
  fi
  umask 077
  {
    say "# TV Tender settings. Keep a copy somewhere safe: APP_SECRET is needed to read stored provider logins."
    say "# All options: https://github.com/tvtender/tvtender/blob/main/install/.env.example"
    say "POSTGRES_PASSWORD=$(secret 32)"
    say "APP_SECRET=$(secret 48)"
    if [ -n "${TVTENDER_IMAGE:-}" ]; then say "TVTENDER_IMAGE=$TVTENDER_IMAGE"; fi
    if [ -n "$domain" ]; then
      say "COMPOSE_PROFILES=https"
      say "DOMAIN=$domain"
      say "PUBLIC_URL=https://$domain"
    else
      say "COMPOSE_PROFILES=http"
      say "PORT=${PORT:-3100}"
    fi
  } > .env
  chmod 600 .env
  say "Wrote .env with new secrets."
fi

# 4. Start --------------------------------------------------------------------------------------------
[ -n "${TVTENDER_SKIP_PULL:-}" ] || $DOCKER compose pull --quiet
$DOCKER compose up -d --remove-orphans

say "Waiting for TV Tender to start…"
i=0
until [ "$($DOCKER inspect -f '{{.State.Health.Status}}' "$($DOCKER compose ps -q app)" 2>/dev/null)" = "healthy" ]; do
  i=$((i + 1)); [ $i -le 60 ] || die "It didn't start within 3 minutes. See: cd $DIR && docker compose logs app"
  sleep 3
done

# The proxy in front (http or https) has no health check of its own: make sure it stays up.
profile=$(sed -n 's/^COMPOSE_PROFILES=//p' .env | tail -n 1)
if [ -n "$profile" ]; then
  sleep 5
  proxy=$($DOCKER compose ps -q "$profile" 2>/dev/null || true)
  state=$([ -n "$proxy" ] && $DOCKER inspect -f '{{.State.Status}} {{.RestartCount}}' "$proxy" 2>/dev/null || true)
  [ "$state" = "running 0" ] || die "The $profile proxy isn't running (${state:-not started}). See: cd $DIR && docker compose logs $profile"
fi

domain=$(sed -n 's/^DOMAIN=//p' .env | tail -n 1)
port=$(sed -n 's/^PORT=//p' .env | tail -n 1)
case "$profile" in
  https) url="https://$domain" ;;
  http) ip=$(hostname -I 2>/dev/null | awk '{print $1}'); url="http://${ip:-<this-server>}:${port:-3100}" ;;
  *) url=$(sed -n 's/^PUBLIC_URL=//p' .env | tail -n 1); url="${url:-your reverse proxy's address}" ;;
esac
# Only this start's log: an old, already used code from before an update mustn't be shown again.
app=$($DOCKER compose ps -q app)
started=$($DOCKER inspect -f '{{.State.StartedAt}}' "$app" 2>/dev/null || true)
code=$($DOCKER logs ${started:+--since "$started"} "$app" 2>&1 | sed -n 's/.*Setup code: \([A-Z0-9-]*\).*/\1/p' | tail -n 1)

say ""
say "TV Tender is running."
if [ -n "$code" ]; then
  say "  Open:        $url/setup"
  say "  Setup code:  $code"
  say "Create your admin account there. The code works once."
else
  say "  Open:        $url"
fi
say ""
say "Back up $DIR/.env somewhere safe. Nightly backups: see backup.sh. Update any time by running this installer again."
