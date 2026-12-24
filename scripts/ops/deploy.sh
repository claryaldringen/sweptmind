#!/usr/bin/env bash
# SweptMind deployment – run ON the server, in the app directory's repository.
#
#   scripts/ops/deploy.sh                 deploy origin/main
#   scripts/ops/deploy.sh <ref>           deploy a tag / commit / branch
#   scripts/ops/deploy.sh --plan [<ref>]  only show what would change
#   scripts/ops/deploy.sh --prepare [<ref>]
#                                         build the new version aside and stop (the
#                                         running app is not touched)
#   scripts/ops/deploy.sh --schema-done [<ref>]
#                                         deploy although the DB schema files changed –
#                                         only after the schema was applied by hand
#   scripts/ops/deploy.sh --rollback      back to the previously deployed commit
#
# The new version is built in a separate git worktree (BUILD_DIR), so a failed install
# or build leaves the running app, its node_modules and its .next untouched. Only after
# a successful build is the app directory switched to the new commit, the finished
# .next moved into place (the old one is kept as .next.previous) and pm2 restarted.
#
# Schema changes are never applied from here: when src/server/db/schema or drizzle/
# differs between the running and the target commit, the script stops and says what to do.
#
# Details and assumptions about the server: scripts/ops/README.md

set -euo pipefail

APP_DIR="${APP_DIR:-/opt/sweptmind}"
BUILD_DIR="${BUILD_DIR:-/opt/sweptmind-build}"
PM2_APP="${PM2_APP:-sweptmind}"
APP_PORT="${APP_PORT:-3005}"
REMOTE="${REMOTE:-origin}"
DEFAULT_REF="${DEFAULT_REF:-origin/main}"
# 1 = also copy public/ and .next/static into .next/standalone (needed when pm2 runs
# .next/standalone/server.js directly; harmless otherwise).
COPY_STANDALONE_ASSETS="${COPY_STANDALONE_ASSETS:-1}"
HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-30}"
STATE_FILE="$APP_DIR/.deploy-previous"
SCHEMA_PATHS=(src/server/db/schema drizzle)

log() { printf '\n==> %s\n' "$*"; }
die() {
  printf '\nERROR: %s\n' "$*" >&2
  exit 1
}

MODE=deploy
SCHEMA_DONE=0
TARGET_REF=""
for arg in "$@"; do
  case "$arg" in
    --plan) MODE=plan ;;
    --prepare) MODE=prepare ;;
    --rollback) MODE=rollback ;;
    --schema-done) SCHEMA_DONE=1 ;;
    -h | --help)
      sed -n '2,23p' "$0"
      exit 0
      ;;
    -*) die "unknown option $arg" ;;
    *) TARGET_REF="$arg" ;;
  esac
done

for tool in git yarn pm2 curl; do
  command -v "$tool" >/dev/null || die "$tool not found"
done
cd "$APP_DIR"
git rev-parse --git-dir >/dev/null 2>&1 || die "$APP_DIR is not a git repository"

exec 9>"$APP_DIR/.deploy.lock"
if command -v flock >/dev/null; then
  flock -n 9 || die "another deployment is running"
fi

# The app answers on localhost; Caddy is not involved in the check.
running_build_id() {
  curl -fsS --max-time 5 "http://127.0.0.1:$APP_PORT/api/version" 2>/dev/null |
    sed -n 's/.*"buildId":"\([^"]*\)".*/\1/p'
}

health_check() {
  local expected_sha="$1" attempt build_id health
  for ((attempt = 1; attempt <= HEALTH_ATTEMPTS; attempt++)); do
    health="$(curl -fsS --max-time 5 "http://127.0.0.1:$APP_PORT/api/health" 2>/dev/null || true)"
    if [[ "$health" == *'"status":"ok"'* ]]; then
      build_id="$(running_build_id)"
      # buildId is the short commit hash the build was made from.
      if [[ -n "$build_id" && "$expected_sha" == "$build_id"* ]]; then
        return 0
      fi
    fi
    sleep 2
  done
  return 1
}

print_rollback_help() {
  local previous="$1"
  cat >&2 <<EOF

The app did NOT pass the health check (http://127.0.0.1:$APP_PORT/api/health must
answer {"status":"ok"} and /api/version must report the new commit).

  Look first:   pm2 logs $PM2_APP --lines 100
  Roll back:    scripts/ops/deploy.sh --rollback
  By hand:      cd $APP_DIR && git checkout $previous && yarn install --immutable \\
                  && yarn build && pm2 restart $PM2_APP

If this release changed the database schema, the old code may not run against the new
schema – restoring the backup taken before the release is then part of the rollback
(scripts/ops/restore.md).
EOF
}

# Moves a finished .next into the app directory; the current one becomes .next.previous.
swap_next() {
  local new_next="$1"
  rm -rf "$APP_DIR/.next.previous"
  if [[ -d "$APP_DIR/.next" ]]; then
    mv "$APP_DIR/.next" "$APP_DIR/.next.previous"
  fi
  mv "$new_next" "$APP_DIR/.next"
}

checkout_app_dir() {
  local sha="$1" branch
  branch="$(git symbolic-ref --quiet --short HEAD || true)"
  # Stay on the branch when this is a plain fast-forward (keeps `git pull` working).
  if [[ -n "$branch" ]] && git merge-base --is-ancestor HEAD "$sha"; then
    git merge --ff-only --quiet "$sha"
  else
    git checkout --quiet --detach "$sha"
  fi
}

HEAD_SHA="$(git rev-parse HEAD)"
# "Current" is what is actually running (the build id is the commit the build was made
# from); the checkout may already be ahead of it, e.g. after a manual `git pull`.
CURRENT_SHA="$HEAD_SHA"
LIVE_BUILD="$(running_build_id || true)"
if [[ -n "$LIVE_BUILD" && "$HEAD_SHA" != "$LIVE_BUILD"* ]]; then
  if LIVE_SHA="$(git rev-parse --verify --quiet "$LIVE_BUILD^{commit}")"; then
    printf '\nNOTE: the running app is build %s, the checkout is at %s – comparing with the running build.\n' \
      "$LIVE_BUILD" "${HEAD_SHA:0:7}"
    CURRENT_SHA="$LIVE_SHA"
  else
    printf '\nWARNING: the running app reports build %s, which is not a known commit.\n' \
      "$LIVE_BUILD" >&2
  fi
fi

# --- rollback ----------------------------------------------------------------

if [[ "$MODE" == rollback ]]; then
  [[ -r "$STATE_FILE" ]] || die "no previous deployment recorded in $STATE_FILE"
  PREVIOUS_SHA="$(<"$STATE_FILE")"
  git cat-file -e "$PREVIOUS_SHA^{commit}" 2>/dev/null || die "unknown commit in $STATE_FILE"
  [[ "$PREVIOUS_SHA" != "$CURRENT_SHA" ]] || die "$PREVIOUS_SHA is already running"

  if ! git diff --quiet "$PREVIOUS_SHA" "$CURRENT_SHA" -- "${SCHEMA_PATHS[@]}"; then
    printf '\nWARNING: the schema files differ between the two commits. The old code may\n' >&2
    printf 'not work with the current database – see scripts/ops/restore.md.\n' >&2
  fi

  log "rolling back $CURRENT_SHA -> $PREVIOUS_SHA"
  git checkout --quiet --detach "$PREVIOUS_SHA"
  yarn install --immutable
  if [[ -d "$APP_DIR/.next.previous" ]]; then
    log "reusing the previous build (.next.previous)"
    rm -rf "$APP_DIR/.next.failed"
    mv "$APP_DIR/.next" "$APP_DIR/.next.failed"
    mv "$APP_DIR/.next.previous" "$APP_DIR/.next"
  else
    log "no .next.previous – rebuilding in place"
    yarn build
  fi
  pm2 restart "$PM2_APP"
  if health_check "$PREVIOUS_SHA"; then
    rm -f "$STATE_FILE"
    log "rolled back to $PREVIOUS_SHA (detached HEAD – deploy.sh will move on from here)"
    exit 0
  fi
  die "the app is not healthy after the rollback – check: pm2 logs $PM2_APP --lines 100"
fi

# --- what will change --------------------------------------------------------

log "fetching $REMOTE"
git fetch --prune --tags "$REMOTE"

TARGET_REF="${TARGET_REF:-$DEFAULT_REF}"
TARGET_SHA="$(git rev-parse --verify --quiet "$TARGET_REF^{commit}")" ||
  die "unknown ref $TARGET_REF"

if [[ "$TARGET_SHA" == "$CURRENT_SHA" ]]; then
  log "already at $TARGET_REF (${TARGET_SHA:0:7}) – nothing to deploy"
  exit 0
fi

log "changes ${CURRENT_SHA:0:7} -> ${TARGET_SHA:0:7} ($TARGET_REF)"
git --no-pager log --oneline --no-decorate "$CURRENT_SHA..$TARGET_SHA" | head -n 50
echo
git --no-pager diff --stat "$CURRENT_SHA" "$TARGET_SHA" | tail -n 1
if ! git merge-base --is-ancestor "$CURRENT_SHA" "$TARGET_SHA"; then
  printf '\nNOTE: the target is not a descendant of the current commit (going back or sideways).\n'
fi

SCHEMA_CHANGED=0
if ! git diff --quiet "$CURRENT_SHA" "$TARGET_SHA" -- "${SCHEMA_PATHS[@]}"; then
  SCHEMA_CHANGED=1
  printf '\nDatabase schema files changed:\n'
  git --no-pager diff --stat "$CURRENT_SHA" "$TARGET_SHA" -- "${SCHEMA_PATHS[@]}"
fi

if [[ "$MODE" == plan ]]; then
  if ((SCHEMA_CHANGED)); then
    printf '\nA real run would stop here – the schema has to be applied by hand first.\n'
  fi
  exit 0
fi

if [[ "$MODE" == deploy ]] && ((SCHEMA_CHANGED)) && ! ((SCHEMA_DONE)); then
  cat >&2 <<EOF

STOPPED: this release changes the database schema; that step stays manual.

  1. Back up:      scripts/ops/backup.sh
  2. Build aside:  scripts/ops/deploy.sh --prepare ${TARGET_REF}
  3. Read the release notes in scripts/release/ (data preparation, drizzle-kit prompts)
     and apply the schema from the build directory, which has the new schema files:
                   cd $BUILD_DIR && yarn db:push
                   (or yarn db:migrate – see CLAUDE.md "Workflow pravidla")
  4. Switch:       scripts/ops/deploy.sh --schema-done ${TARGET_REF}
EOF
  exit 2
fi

if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  git status --short --untracked-files=no >&2
  die "the app directory has local changes to tracked files – resolve them first"
fi

# --- build aside -------------------------------------------------------------

log "preparing the build directory $BUILD_DIR"
if [[ -e "$BUILD_DIR/.git" ]]; then
  git -C "$BUILD_DIR" checkout --quiet --detach --force "$TARGET_SHA"
  git -C "$BUILD_DIR" clean -fdq -e node_modules -e .yarn -e .next
else
  [[ ! -e "$BUILD_DIR" ]] || die "$BUILD_DIR exists and is not a git worktree of $APP_DIR"
  git worktree prune
  git worktree add --detach "$BUILD_DIR" "$TARGET_SHA"
fi

# Next.js reads the environment (NEXT_PUBLIC_* are inlined) from .env.local at build time.
[[ -f "$APP_DIR/.env.local" ]] || die "$APP_DIR/.env.local is missing"
ln -sfn "$APP_DIR/.env.local" "$BUILD_DIR/.env.local"

BUILT_MARKER="$BUILD_DIR/.next/.built-commit"
if [[ -r "$BUILT_MARKER" && "$(<"$BUILT_MARKER")" == "$TARGET_SHA" ]]; then
  log "reusing the finished build of ${TARGET_SHA:0:7} (from --prepare)"
else
  log "installing dependencies (build directory)"
  (cd "$BUILD_DIR" && yarn install --immutable)

  log "building (the running app is not touched)"
  rm -rf "$BUILD_DIR/.next"
  (cd "$BUILD_DIR" && yarn build)

  [[ -f "$BUILD_DIR/.next/BUILD_ID" ]] || die "the build finished without .next/BUILD_ID"
  if [[ "$COPY_STANDALONE_ASSETS" == 1 && -d "$BUILD_DIR/.next/standalone" ]]; then
    mkdir -p "$BUILD_DIR/.next/standalone/.next"
    cp -R "$BUILD_DIR/public" "$BUILD_DIR/.next/standalone/"
    cp -R "$BUILD_DIR/.next/static" "$BUILD_DIR/.next/standalone/.next/"
  fi
  printf '%s\n' "$TARGET_SHA" >"$BUILT_MARKER"
fi

if [[ "$MODE" == prepare ]]; then
  log "build of ${TARGET_SHA:0:7} is ready in $BUILD_DIR – nothing was switched"
  if ((SCHEMA_CHANGED)); then
    printf 'Apply the schema now (see scripts/release/), then: scripts/ops/deploy.sh --schema-done %s\n' "$TARGET_REF"
  else
    printf 'Switch with: scripts/ops/deploy.sh %s\n' "$TARGET_REF"
  fi
  exit 0
fi

# --- switch ------------------------------------------------------------------
# From here on the running app is affected; everything above can fail safely.

log "switching $APP_DIR to ${TARGET_SHA:0:7}"
printf '%s\n' "$CURRENT_SHA" >"$STATE_FILE"
checkout_app_dir "$TARGET_SHA"
if ! yarn install --immutable; then
  # The same install has just worked in the build directory, so this is unexpected;
  # put the checkout back so it matches the build that is still running.
  git checkout --quiet --detach "$HEAD_SHA"
  yarn install --immutable || true
  die "yarn install failed in $APP_DIR – the checkout was put back, the app was not restarted"
fi
swap_next "$BUILD_DIR/.next"

log "restarting $PM2_APP"
pm2 restart "$PM2_APP"

log "health check"
if health_check "$TARGET_SHA"; then
  log "deployed ${TARGET_SHA:0:7} – healthy"
  exit 0
fi

print_rollback_help "$CURRENT_SHA"
exit 1
