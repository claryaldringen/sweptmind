#!/usr/bin/env bash
# SweptMind backup: PostgreSQL dump (custom format) + tar of the attachments directory
# into a timestamped local folder, with retention and an optional off-site copy.
#
# Runs on the server (systemd timer in scripts/ops/systemd/). Configuration comes from
# an env file (default /etc/sweptmind/backup.env, see backup.env.example); every value
# has a default, and the database connection falls back to DATABASE_URL in the app's
# .env.local. Credentials are never printed and never passed on a command line.
#
# Restore: scripts/ops/restore.md

set -euo pipefail
umask 077

ENV_FILE="${SWEPTMIND_BACKUP_ENV:-/etc/sweptmind/backup.env}"
if [[ -r "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

APP_DIR="${APP_DIR:-/opt/sweptmind}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/sweptmind}"
RETENTION_COUNT="${RETENTION_COUNT:-14}"
RCLONE_REMOTE="${RCLONE_REMOTE:-}"
REMOTE_RETENTION_DAYS="${REMOTE_RETENTION_DAYS:-}"
RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-}"
RESTIC_KEEP_DAILY="${RESTIC_KEEP_DAILY:-30}"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() {
  log "ERROR: $*" >&2
  exit 1
}

# Value of KEY from the app's .env.local (last occurrence, surrounding quotes removed).
read_app_env() {
  local key="$1" file="$APP_DIR/.env.local" line value
  [[ -r "$file" ]] || return 0
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "$file" | tail -n 1 || true)"
  [[ -n "$line" ]] || return 0
  value="${line#*=}"
  value="${value%$'\r'}"
  if [[ "$value" == \"*\" || "$value" == \'*\' ]]; then
    value="${value:1:${#value}-2}"
  fi
  printf '%s' "$value"
}

urldecode() {
  printf '%b' "${1//%/\\x}"
}

# Turns a postgres:// URL into libpq environment variables, so the password never
# appears in the process list.
export_pg_env_from_url() {
  local url="$1"
  local re='^postgres(ql)?://([^:@/?]+)(:([^@/?]*))?@([^:/?]+)(:([0-9]+))?/([^?]+)(\?(.*))?$'
  [[ "$url" =~ $re ]] ||
    die "DATABASE_URL is not in the form postgres://user:password@host:port/db – set PGHOST, PGPORT, PGUSER, PGPASSWORD and PGDATABASE in $ENV_FILE instead"
  PGUSER="$(urldecode "${BASH_REMATCH[2]}")"
  PGPASSWORD="$(urldecode "${BASH_REMATCH[4]}")"
  PGHOST="${BASH_REMATCH[5]}"
  PGPORT="${BASH_REMATCH[7]:-5432}"
  PGDATABASE="$(urldecode "${BASH_REMATCH[8]}")"
  export PGUSER PGPASSWORD PGHOST PGPORT PGDATABASE
  if [[ "${BASH_REMATCH[10]}" =~ (^|&)sslmode=([^&]+) ]]; then
    export PGSSLMODE="${BASH_REMATCH[2]}"
  fi
}

# --- configuration -----------------------------------------------------------

[[ "$RETENTION_COUNT" =~ ^[1-9][0-9]*$ ]] || die "RETENTION_COUNT must be a positive number"

if [[ -z "${PGDATABASE:-}" ]]; then
  DATABASE_URL="${DATABASE_URL:-$(read_app_env DATABASE_URL)}"
  [[ -n "$DATABASE_URL" ]] ||
    die "no database configured: set PGDATABASE (and friends) or DATABASE_URL in $ENV_FILE, or DATABASE_URL in $APP_DIR/.env.local"
  export_pg_env_from_url "$DATABASE_URL"
fi
unset DATABASE_URL

UPLOADS_PATH="${UPLOADS_PATH:-$(read_app_env UPLOADS_PATH)}"
UPLOADS_PATH="${UPLOADS_PATH:-/opt/sweptmind-uploads}"
UPLOADS_PATH="${UPLOADS_PATH%/}"

for tool in pg_dump pg_restore tar sha256sum; do
  command -v "$tool" >/dev/null || die "$tool not found"
done
[[ -d "$UPLOADS_PATH" ]] || die "uploads directory $UPLOADS_PATH does not exist"

mkdir -p "$BACKUP_DIR"

# One run at a time.
if command -v flock >/dev/null; then
  exec 9>"$BACKUP_DIR/.lock"
  flock -n 9 || die "another backup is running"
fi

# --- local backup ------------------------------------------------------------

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FINAL="$BACKUP_DIR/$STAMP"
WORK="$BACKUP_DIR/.partial-$STAMP"

cleanup() {
  [[ -d "$WORK" ]] && rm -rf -- "$WORK"
  return 0
}
trap cleanup EXIT

# Leftovers of runs that were killed.
find "$BACKUP_DIR" -maxdepth 1 -type d -name '.partial-*' -exec rm -rf -- {} +
mkdir "$WORK"

# A dump written by a newer pg_dump does not restore cleanly into an older server, and Debian's
# wrapper picks the newest installed client for a TCP connection – so use the server's own version
# when its binaries are installed.
PG_DUMP=pg_dump
PG_RESTORE=pg_restore
if command -v psql >/dev/null; then
  server_major="$(psql -XAtc 'SHOW server_version_num' 2>/dev/null | cut -c1-2 || true)"
  if [[ "$server_major" =~ ^[0-9]+$ && -x "/usr/lib/postgresql/$server_major/bin/pg_dump" ]]; then
    PG_DUMP="/usr/lib/postgresql/$server_major/bin/pg_dump"
    PG_RESTORE="/usr/lib/postgresql/$server_major/bin/pg_restore"
  fi
fi

log "dumping database $PGDATABASE"
"$PG_DUMP" --format=custom --no-owner --no-privileges --file="$WORK/db.dump"
# A dump that cannot be listed is not a backup.
"$PG_RESTORE" --list "$WORK/db.dump" >/dev/null

log "archiving $UPLOADS_PATH"
tar_status=0
tar -C "$(dirname "$UPLOADS_PATH")" -czf "$WORK/uploads.tar.gz" "$(basename "$UPLOADS_PATH")" ||
  tar_status=$?
# GNU tar exits 1 when a file changed while being read (an upload in progress) – the
# archive is still usable; anything above 1 is a real failure.
if ((tar_status > 1)); then
  die "tar failed with status $tar_status"
elif ((tar_status == 1)); then
  log "WARNING: some files changed while they were being archived"
fi

(
  cd "$WORK"
  sha256sum db.dump uploads.tar.gz >SHA256SUMS
  {
    echo "created_utc=$STAMP"
    echo "database=$PGDATABASE"
    echo "uploads_path=$UPLOADS_PATH"
    echo "pg_dump=$("$PG_DUMP" --version)"
    echo "app_commit=$(git -C "$APP_DIR" rev-parse HEAD 2>/dev/null || echo unknown)"
  } >MANIFEST
)

mv "$WORK" "$FINAL"
log "backup stored in $FINAL ($(du -sh "$FINAL" | cut -f1))"

# --- retention (count based: if backups stop, old ones are never removed) -----

mapfile -t all_backups < <(
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20[0-9][0-9]*T*Z' | sort
)
if ((${#all_backups[@]} > RETENTION_COUNT)); then
  remove_count=$((${#all_backups[@]} - RETENTION_COUNT))
  for old in "${all_backups[@]:0:remove_count}"; do
    log "removing old backup $old"
    rm -rf -- "$old"
  done
fi

# --- optional off-site copy --------------------------------------------------
# A failure here makes the run fail (so the systemd unit shows it), but the local
# backup above is already complete.

if [[ -n "$RCLONE_REMOTE" ]]; then
  command -v rclone >/dev/null || die "RCLONE_REMOTE is set but rclone is not installed"
  log "copying to the rclone remote"
  rclone copy "$FINAL" "${RCLONE_REMOTE%/}/$STAMP"
  if [[ "$REMOTE_RETENTION_DAYS" =~ ^[1-9][0-9]*$ ]]; then
    rclone delete --min-age "${REMOTE_RETENTION_DAYS}d" "${RCLONE_REMOTE%/}"
    rclone rmdirs --leave-root "${RCLONE_REMOTE%/}"
  fi
fi

if [[ -n "$RESTIC_REPOSITORY" ]]; then
  command -v restic >/dev/null || die "RESTIC_REPOSITORY is set but restic is not installed"
  export RESTIC_REPOSITORY
  log "copying to the restic repository"
  # RESTIC_PASSWORD_FILE (and the storage credentials) come from the env file.
  restic backup --quiet --tag sweptmind "$FINAL"
  restic forget --quiet --tag sweptmind --keep-daily "$RESTIC_KEEP_DAILY" --prune
fi

log "done"
