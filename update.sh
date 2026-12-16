#!/usr/bin/env bash
# Run from a clean, dedicated clone of main on the Linux host.
set -Eeuo pipefail
cd "$(dirname "$0")"
exec 9>.git/foxford-update.lock
flock -n 9 || { echo "Another update is running" >&2; exit 1; }
[[ $(git branch --show-current) == main && -z $(git status --porcelain) ]] || {
  echo "Use a clean checkout of main. Keep secrets in .env." >&2; exit 1;
}
git fetch --no-tags origin main
target=$(git rev-parse FETCH_HEAD)
git merge-base --is-ancestor HEAD "$target" || { echo "Not a fast-forward" >&2; exit 1; }
if [[ $(git rev-parse HEAD) == "$target" ]]; then echo "Already up to date"; exit 0; fi
dc() { docker compose "$@"; }
candidate() { dc "$@"; }
# The v1.1.0 upgrade may add only this optional variable. Keep the original
# manifest for the backup and rollback, but start the new image with its own.
if ! git diff --quiet HEAD "$target" -- compose.yaml; then
  expected=$(git show HEAD:compose.yaml | sed '/^      BOT_TOKEN: /a\      TELEGRAM_PROXY: ${TELEGRAM_PROXY:-}' | git hash-object --stdin)
  if [[ $(git rev-parse "$target:compose.yaml") != "$expected" ]]; then
    echo "Compose configuration changed. Review volumes and follow the manual upgrade guide." >&2
    exit 1
  fi
  candidate() {
    git show "$target:compose.yaml" | docker compose --project-directory "$PWD" -f - "$@"
  }
  candidate config --quiet
fi
admin() { dc run --rm --no-deps -T app node vps/manage.mjs "$@"; }
dc exec -T app node vps/manage.mjs health
old=$(docker inspect -f '{{.Image}}' "$(dc ps -q app)")
docker tag "$old" foxford-ambassadors:previous
name="upgrade-$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD).sqlite"
echo "Preparing $target. Recovery snapshot: $name"
# Only tracked files enter the build. No working tree changes or downtime yet.
git archive "$target" | docker build -t foxford-ambassadors:candidate -
stage=running
rollback() {
  local result=$?
  trap - EXIT INT TERM
  if [[ $stage == running ]]; then exit "$result"; fi
  if [[ $stage == verified ]]; then
    echo "New version verified. Check maintenance state before resuming $name." >&2
    exit "$result"
  fi
  echo "Update failed. Restarting previous image." >&2
  dc stop app
  docker tag "$old" foxford-ambassadors:local
  if [[ $stage == held ]]; then
    admin restore "$name" --offline
    admin resume "$name"
  fi
  dc up -d --no-build --wait --wait-timeout 120 app
  exit "$result"
}
trap rollback EXIT
trap 'exit 130' INT TERM
stage=stopping
dc stop app
docker tag "$old" foxford-ambassadors:local
admin hold "$name"
stage=held
docker tag foxford-ambassadors:candidate foxford-ambassadors:local
candidate up -d --no-build --force-recreate --wait --wait-timeout 120 app
candidate exec -T app node vps/manage.mjs health
git merge --ff-only "$target"
# No automatic restore after reopening writes, even if the CLI loses its response.
stage=verified
dc exec -T app node vps/manage.mjs resume "$name"
trap - EXIT INT TERM
echo "Updated to $target"
