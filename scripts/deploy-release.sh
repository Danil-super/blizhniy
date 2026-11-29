#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR="${APP_DIR:-/var/www/blizhniy}"
REPO_URL="${REPO_URL:-https://github.com/Danil-super/blizhniy.git}"
BRANCH="${BRANCH:-main}"
COMMIT_SHA="${COMMIT_SHA:-}"
SOURCE_ARCHIVE="${SOURCE_ARCHIVE:-}"
SOURCE_DIR="${SOURCE_DIR:-}"
PREBUILT_RELEASE="${PREBUILT_RELEASE:-false}"
SOURCE_ARCHIVE_SHA256="${SOURCE_ARCHIVE_SHA256:-}"
APP_NAME="${APP_NAME:-blizhniy}"
PORT="${PORT:-3000}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:${PORT}/api/health}"
READY_URL="${READY_URL:-http://127.0.0.1:${PORT}/api/ready}"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
ROLLBACK_CHECK="${SCRIPT_DIR}/check-rollback-readiness.mjs"
PM2_RECOVERY="${SCRIPT_DIR}/deploy-pm2-recovery.mjs"

BASE_DIR="$(dirname "$APP_DIR")"
RELEASES_DIR="${RELEASES_DIR:-${BASE_DIR}/blizhniy-releases}"
TIMESTAMP="$(date -u +%Y%m%d%H%M%S)"
LEGACY_DIR="${APP_DIR}.legacy-${TIMESTAMP}"
SHORT_SHA="${COMMIT_SHA:0:12}"

if [[ -z "$SHORT_SHA" ]]; then
  SHORT_SHA="$TIMESTAMP"
fi

RELEASE_DIR="${RELEASES_DIR}/${TIMESTAMP}-${SHORT_SHA}"
PREVIOUS_RELEASE=""
SERVICE_REPLACED=false
RECOVERY_PREPARED=false

log() {
  printf '[deploy] %s\n' "$*"
}

current_release() {
  if [[ -L "$APP_DIR" ]]; then
    readlink -f "$APP_DIR"
  elif [[ -d "$APP_DIR" ]]; then
    printf '%s\n' "$APP_DIR"
  fi
}

copy_env_files() {
  local source_dir="$1"

  [[ -d "$source_dir" ]] || return 0

  for env_file in .env .env.local .env.production .env.production.local; do
    if [[ -f "${source_dir}/${env_file}" ]]; then
      cp "${source_dir}/${env_file}" "${RELEASE_DIR}/${env_file}"
      chmod 600 "${RELEASE_DIR}/${env_file}" || true
    fi
  done
}

check_endpoint() {
  local url="$1"
  local attempt

  for attempt in $(seq 1 30); do
    if curl -fsS --max-time 5 "$url" >/dev/null; then
      return 0
    fi

    sleep 2
  done

  return 1
}

rollback() {
  if [[ "$SERVICE_REPLACED" != true ]]; then
    log "service was not switched; keeping current release"
    return 0
  fi

  if [[ -n "$PREVIOUS_RELEASE" && -d "$PREVIOUS_RELEASE" && -f "${PREVIOUS_RELEASE}/ecosystem.config.cjs" ]]; then
    local previous_build_id
    if [[ ! -f "$ROLLBACK_CHECK" || -L "$ROLLBACK_CHECK" ]] || ! previous_build_id="$(node "$ROLLBACK_CHECK" --build-id "$PREVIOUS_RELEASE")"; then
      log "previous build cannot be verified; automatic rollback refused"
      return 1
    fi
    log "healthcheck failed; rolling back to ${PREVIOUS_RELEASE}"
    ln -sfn "$PREVIOUS_RELEASE" "${APP_DIR}.next" || return 1
    mv -Tf "${APP_DIR}.next" "$APP_DIR" || return 1
    pm2 delete "$APP_NAME" || true
    mkdir -p "${PREVIOUS_RELEASE}/.pm2" || return 1
    pm2 start "${PREVIOUS_RELEASE}/ecosystem.config.cjs" --update-env </dev/null || return 1
    BLIZHNIY_PROBE_MODULES="$RELEASE_DIR/node_modules" node "$ROLLBACK_CHECK" --probe "$PORT" "$previous_build_id" || return 1
    [[ "$(readlink -f "$APP_DIR")" == "$PREVIOUS_RELEASE" ]] || return 1
    pm2 save </dev/null || return 1
    log "previous release passed readiness checks"
  else
    log "healthcheck failed and no previous release is available"
    return 1
  fi
}

on_deploy_error() {
  trap - ERR
  log "deploy failed"
  if rollback; then
    if [[ "$RECOVERY_PREPARED" == true ]]; then
      APP_DIR="$APP_DIR" RELEASES_DIR="$RELEASES_DIR" APP_NAME="$APP_NAME" node "$PM2_RECOVERY" cancel "$RELEASE_DIR" ||
        log "saved deployment state could not be cleared; intervention required"
    fi
  else
    log "automatic rollback also failed; intervention required"
  fi
}

trap on_deploy_error ERR

if [[ "$PREBUILT_RELEASE" != false && "$PREBUILT_RELEASE" != true ]]; then
  log "invalid prebuilt release mode"
  exit 1
fi
if [[ "$PREBUILT_RELEASE" == true ]]; then
  if [[ -z "$SOURCE_ARCHIVE" || ! -f "$SOURCE_ARCHIVE" || ! "$SOURCE_ARCHIVE_SHA256" =~ ^[a-f0-9]{64}$ ]]; then
    log "prebuilt release requires an archive and trusted SHA256"
    exit 1
  fi
  if [[ "$(node --version)" != v22.* ]]; then
    log "prebuilt release requires Node.js 22 on deployment PATH"
    exit 1
  fi
  printf '%s  %s\n' "$SOURCE_ARCHIVE_SHA256" "$SOURCE_ARCHIVE" | sha256sum --check --status
  umask 077
fi

mkdir -p "$RELEASES_DIR"
PREVIOUS_RELEASE="$(current_release || true)"

if [[ -d "$APP_DIR" && ! -L "$APP_DIR" ]]; then
  log "converting existing app directory to symlink-managed release"
  mv "$APP_DIR" "$LEGACY_DIR"
  ln -sfn "$LEGACY_DIR" "$APP_DIR"
  PREVIOUS_RELEASE="$LEGACY_DIR"
fi

if [[ -n "$SOURCE_ARCHIVE" ]]; then
  log "extracting ${SOURCE_ARCHIVE} into ${RELEASE_DIR}"
  mkdir -p "$RELEASE_DIR"
  tar --no-same-owner --no-same-permissions -xzf "$SOURCE_ARCHIVE" -C "$RELEASE_DIR"
elif [[ -n "$SOURCE_DIR" ]]; then
  log "copying ${SOURCE_DIR} into ${RELEASE_DIR}"
  mkdir -p "$RELEASE_DIR"
  tar -C "$SOURCE_DIR" --exclude .git -cf - . | tar -C "$RELEASE_DIR" -xf -
else
  log "cloning ${BRANCH} into ${RELEASE_DIR}"
  git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$RELEASE_DIR"

  if [[ -n "$COMMIT_SHA" ]]; then
    git -C "$RELEASE_DIR" fetch --depth 1 origin "$COMMIT_SHA"
    git -C "$RELEASE_DIR" checkout --detach "$COMMIT_SHA"
  fi
fi

if [[ "$PREBUILT_RELEASE" == true ]]; then
  test -f "${RELEASE_DIR}/server.js"
  test -f "${RELEASE_DIR}/.next/BUILD_ID"
  test -f "${RELEASE_DIR}/ecosystem.config.cjs"
  test -f "${RELEASE_DIR}/scripts/check-auth-captcha-env.cjs"
  export BLIZHNIY_NODE_PATH="$(command -v node)"
  log "verifying prebuilt commit, inventory, ABI and code permissions"
  node "$RELEASE_DIR/scripts/verify-prebuilt-release.mjs" "$RELEASE_DIR" "$COMMIT_SHA"
fi

# Verify all code before adding private environment files or replacing a process.
copy_env_files "$PREVIOUS_RELEASE"

if [[ "$PREBUILT_RELEASE" != true ]]; then
  log "installing dependencies"
  npm --prefix "$RELEASE_DIR" ci --prefer-online --no-audit --no-fund
fi

log "checking Auth CAPTCHA configuration"
NODE_ENV=production node "$RELEASE_DIR/scripts/check-auth-captcha-env.cjs" "$RELEASE_DIR"

if [[ "$PREBUILT_RELEASE" == true ]]; then
  log "using verified prebuilt release; no install or build on VPS"
else
  log "building release"
  npm --prefix "$RELEASE_DIR" run build
fi

log "preparing managed web runtime permissions"
node "$RELEASE_DIR/scripts/web-runtime.cjs" --prepare "$RELEASE_DIR"

if [[ "$PREBUILT_RELEASE" == true && -n "${DEPLOY_RECORD:-}" ]]; then
  cmp -s -- "$PM2_RECOVERY" "$RELEASE_DIR/scripts/deploy-pm2-recovery.mjs"
  if [[ "$APP_DIR" == /var/www/blizhniy ]]; then
    installed=/usr/local/lib/blizhniy/deploy-pm2-recovery.mjs
    startup="/usr/bin/flock -w 30 /var/www/.blizhniy-release.lock /opt/blizhniy-node22/bin/node $installed recover"
    if [[ "$RELEASES_DIR" != /var/www/blizhniy-releases || "$APP_NAME" != blizhniy || "${PM2_HOME:-/root/.pm2}" != /root/.pm2 ||
          -n "${RELEASE_LOCK_FILE:-}" ]] ||
       ! cmp -s -- "$installed" "$PM2_RECOVERY" ||
       ! systemctl is-active --quiet pm2-root.service ||
       ! systemctl show pm2-root.service --value -p ExecStartPre | grep -Fq -- "$startup"; then
      log "install and verify the PM2 boot recovery hook before deploying"
      false
    fi
  fi
  APP_DIR="$APP_DIR" RELEASES_DIR="$RELEASES_DIR" APP_NAME="$APP_NAME" node "$PM2_RECOVERY" prepare "$RELEASE_DIR"
  RECOVERY_PREPARED=true
fi

if [[ -e "${APP_DIR}-static" || -L "${APP_DIR}-static" ]]; then
  node "$RELEASE_DIR/scripts/retain-web-assets.mjs" "${APP_DIR}-static" "$PREVIOUS_RELEASE" "$RELEASE_DIR"
fi

log "starting ${APP_NAME} from ${RELEASE_DIR}"
mkdir -p "${RELEASE_DIR}/.pm2"
if [[ -n "${DEPLOY_RECORD:-}" ]]; then
  (umask 077; set -o noclobber; printf '%s\n' "$RELEASE_DIR" > "$DEPLOY_RECORD")
fi
SERVICE_REPLACED=true
pm2 delete "$APP_NAME" || true
pm2 start "${RELEASE_DIR}/ecosystem.config.cjs" --update-env </dev/null

log "checking ${HEALTH_URL}"
check_endpoint "$HEALTH_URL"

log "checking ${READY_URL}"
check_endpoint "$READY_URL"

log "checking public homepage"
homepage_status="$(curl --noproxy '*' --silent --show-error --max-time 10 --output /dev/null \
  --write-out '%{http_code}' "http://127.0.0.1:${PORT}/")" || homepage_status=unavailable
log "public homepage HTTP status: ${homepage_status}"
[[ "$homepage_status" == 200 ]]

log "promoting release"
# The CI job can run browser checks only after the public endpoint switches.
# Keep the exact previous release so a failed post-deploy check can reverse it.
printf '%s\n' "$PREVIOUS_RELEASE" > "${RELEASE_DIR}/.previous-release"
chmod 600 "${RELEASE_DIR}/.previous-release"
ln -sfn "$RELEASE_DIR" "${APP_DIR}.next"
mv -Tf "${APP_DIR}.next" "$APP_DIR"
pm2 save </dev/null
if [[ "$RECOVERY_PREPARED" == true ]]; then
  sync -f "$RELEASE_DIR"
fi

log "pruning old releases"
find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' |
  sort -rn |
  awk -v keep="$KEEP_RELEASES" 'NR > keep {print $2}' |
  while read -r old_release; do
    if [[ -n "$old_release" && "$old_release" != "$RELEASE_DIR" && "$old_release" != "$PREVIOUS_RELEASE" ]]; then
      rm -rf "$old_release"
    fi
  done

if [[ -d "${RELEASE_DIR}/.git" ]]; then
  log "deployed $(git -C "$RELEASE_DIR" rev-parse --short HEAD)"
else
  log "deployed ${SHORT_SHA}"
fi
