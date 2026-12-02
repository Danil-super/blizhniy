#!/bin/bash
set -euo pipefail

root=$(git rev-parse --show-toplevel)
cd "$root"
base=${1:-}
head=$(git rev-parse HEAD)
plans=(tests/changed-coverage-ci.json)
[[ $# == 1 && "$base" =~ ^[a-f0-9]{40}$ && "$base" != "$head" && $(git merge-base "$base" "$head") == "$base" ]]
test -z "$(git status --porcelain --untracked-files=no)"

app_changes=$(git diff --name-only "$base" "$head" -- src/components/SquareImageCropper.tsx \
  scripts/check-local-application-contact-views.mjs scripts/check-local-application-contact-views-ui.mjs)
telegram_changes=$(git diff --name-only "$base" "$head" -- database/candidates/0099-telegram-phone-attempt-expiry{,.down}.sql)
if [[ -z "$app_changes" && -z "$telegram_changes" ]]; then
  exec node scripts/run-changed-coverage.mjs "$base" "${plans[@]}"
fi

scratch=$(mktemp -d)
scratch=$(realpath -- "$scratch")
clone="$scratch/source"
app=
export NODE_ENV=test BLIZHNIY_LOCAL_PRIMARY_FIXTURE_DIR="$scratch/fixture"
cleanup() {
  local status=$?
  trap - EXIT
  if [[ -n "$app" ]]; then
    kill -TERM "$app" 2>/dev/null || true
    wait "$app" 2>/dev/null || true
  fi
  if [[ -s "$BLIZHNIY_LOCAL_PRIMARY_FIXTURE_DIR/state.json" ]]; then
    if ! node --experimental-strip-types --input-type=module >&2 <<'JS'
import { docker, stateFile } from './scripts/local-primary-fixture.mjs';
import { readLocalPrimaryState, validateLocalPrimaryContainerDefinition } from './scripts/local-primary-config.mjs';
const state = readLocalPrimaryState(stateFile, process.cwd());
const [metadata] = JSON.parse(await docker(['inspect', state.containerId]));
validateLocalPrimaryContainerDefinition(metadata, state);
if (metadata.State.Running) await docker(['stop', '-t', '2', state.containerId]);
await docker(['rm', '--volumes', state.containerId]);
JS
    then
      printf 'Owned runtime coverage fixture requires cleanup at %s\n' "$scratch" >&2
      exit 1
    fi
  elif [[ -n "$app" ]] &&
    [[ -n $(docker --host unix:///var/run/docker.sock container ls --all --quiet --filter "label=blizhniy.primary-local=$clone") ]]; then
    printf 'Runtime coverage fixture has no cleanup state at %s\n' "$scratch" >&2
    exit 1
  fi
  cd "$root"
  if [[ -e "$clone/.git" ]]; then
    git -C "$clone" restore --worktree -- next.config.ts
    if [[ -L "$clone/node_modules" ]]; then unlink "$clone/node_modules"; fi
    git worktree remove "$clone"
  fi
  rmdir "$BLIZHNIY_LOCAL_PRIMARY_FIXTURE_DIR" 2>/dev/null || {
    # The disposable directory was created above with mktemp and is never reused.
    rm -r -- "$BLIZHNIY_LOCAL_PRIMARY_FIXTURE_DIR"
  }
  rmdir "$scratch"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ports_free() {
  local listening
  listening=$(ss -H -ltn 'sport = :3045 or sport = :3046') || return 1
  if [[ -n "$listening" ]]; then
    printf 'Runtime coverage requires free loopback ports 3045 and 3046\n' >&2
    return 1
  fi
}

mkdir -m 700 "$BLIZHNIY_LOCAL_PRIMARY_FIXTURE_DIR"
git worktree add --detach "$clone" "$head" >&2
ln -s "$root/node_modules" "$clone/node_modules"
cd "$clone"
if [[ -n "$app_changes" ]]; then
  ports_free
  # Browser maps stay in the disposable checkout and are excluded from release packaging.
  test "$(grep -cFx '  output: "standalone",' next.config.ts)" = 1
  sed -i '/^  output: "standalone",$/a\  productionBrowserSourceMaps: true,' next.config.ts
  env -i PATH="$PATH" HOME="$HOME" BLIZHNIY_BUILD_COMMIT="$head" __NEXT_PROCESSED_ENV=true \
    NEXT_TELEMETRY_DISABLED=1 npm run build >&2
  git restore --worktree -- next.config.ts
  test "$(cat .next/BUILD_ID)" = "$head"
  ports_free

  env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test BLIZHNIY_LOCAL_PRIMARY_FIXTURE_DIR="$BLIZHNIY_LOCAL_PRIMARY_FIXTURE_DIR" \
    node --experimental-strip-types scripts/local-primary.mjs --start >&2 &
  app=$!
  ready=false
  for attempt in {1..120}; do
    if [[ -s "$BLIZHNIY_LOCAL_PRIMARY_FIXTURE_DIR/tls-cert.pem" ]] &&
      curl -fsS --noproxy 127.0.0.1 --cacert "$BLIZHNIY_LOCAL_PRIMARY_FIXTURE_DIR/tls-cert.pem" --max-time 1 \
        https://127.0.0.1:3045/api/ready >/dev/null 2>&1; then
      ready=true
      break
    fi
    kill -0 "$app"
    sleep .25
  done
  test "$ready" = true
  node --experimental-strip-types tests/capture-changed-crop-coverage.mjs
  plans+=(tests/changed-coverage-runtime.json)
fi

if [[ -n "$telegram_changes" ]]; then
  mkdir -p .next
  env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test BLIZHNIY_TEST_TELEGRAM_SQL_BASE="$base" \
    node --experimental-strip-types --test tests/telegram-phone-postgres-integration.mjs >&2
  plans+=(tests/changed-coverage-telegram-sql.json)
fi

node scripts/run-changed-coverage.mjs "$base" "${plans[@]}"
