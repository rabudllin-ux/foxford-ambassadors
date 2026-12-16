#!/usr/bin/env bash
# Disposable CI runner only. No real bot token or repository push.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${DISPOSABLE_DOCKER_HOST:-} == yes ]] || {
  echo "This test requires an isolated GitHub-hosted runner." >&2; exit 1;
}
scratch=$(mktemp -d)
repo=$PWD
remote="$scratch/remote"
mkdir "$remote"
git archive v1.1.0 | tar -x -C "$remote"
cd "$remote"
git init -q -b main
git config user.name "Docker CI"
git config user.email "ci@example.invalid"
git add .
git commit -qm initial
git clone -q . "$scratch/deployment"
cd "$scratch/deployment"
cat >.env <<'ENV'
APP_URL=https://example.com/foxford-ambassadors/
BOT_TOKEN=TEST_ONLY_TOKEN
BOT_USERNAME=test_bot
OWNER_TELEGRAM_ID=7514879614
PORT=13789
ENV
export COMPOSE_PROJECT_NAME=foxfordci$RANDOM
dc() { docker compose "$@"; }
trap 'dc down -v' EXIT
dc up -d --build --wait --wait-timeout 120
base=http://127.0.0.1:13789/foxford-ambassadors
curl -fsS "$base/admin" | grep -q '<base href="/foxford-ambassadors/">'
curl -fsS "$base/api/public" >/dev/null
curl -fsS "$base/brand/foxford-logo.svg" >/dev/null
[[ $(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:13789/api/public) == 404 ]]
dc exec -T app node --input-type=module -e '
import {DatabaseSync} from "node:sqlite";
const db=new DatabaseSync("/data/club.sqlite");
db.exec("CREATE TABLE ci_marker(value INTEGER); INSERT INTO ci_marker VALUES(17)");
db.close();'
check_value() {
  dc exec -T app node --input-type=module -e '
import {DatabaseSync} from "node:sqlite";
const db=new DatabaseSync("/data/club.sqlite");
if (db.prepare("SELECT value FROM ci_marker").get().value !== +process.argv[1]) process.exit(1);' "$1"
  curl -fsS "$base/api/public" >/dev/null
}
# Existing deployments cannot run the old updater across a Compose change.
git -C "$repo" archive HEAD | tar -x -C "$remote"
git -C "$remote" add .
git -C "$remote" commit -qm proxy
echo "TELEGRAM_PROXY='socks5h://ci-user:ci-test%40pass@proxy.invalid:1080'" >>.env
git fetch --no-tags origin main
bash -c "$(git show FETCH_HEAD:update.sh)"
check_value 17
dc exec -T app node -e 'if(process.env.TELEGRAM_PROXY!=="socks5h://ci-user:ci-test%40pass@proxy.invalid:1080") process.exit(1)'
if dc logs app | grep -Eq 'ci-user|ci-test|proxy\.invalid|TEST_ONLY_TOKEN'; then exit 1; fi
# A malformed URL must produce a safe diagnostic before connecting to anything.
if diagnostic=$(dc run --rm --no-deps -T -e TELEGRAM_PROXY=socks5h://ci-user:ci-test@proxy.invalid:99999 app node vps/manage.mjs telegram-check 2>&1); then exit 1; fi
[[ $diagnostic == *"Invalid TELEGRAM_PROXY"* ]]
if grep -Eq 'ci-user|ci-test|proxy\.invalid|TEST_ONLY_TOKEN' <<<"$diagnostic"; then exit 1; fi
./update.sh
echo 'UPDATE ci_marker SET value = value + 1;' >"$remote/migrations/9001_ci.sql"
git -C "$remote" add migrations
git -C "$remote" commit -qm upgrade
./update.sh
check_value 18
dc up -d --no-build --force-recreate --wait
check_value 18
# Force failure after commit of a new migration to verify restoration, not just SQL rollback.
echo 'UPDATE ci_marker SET value = 99;' >"$remote/migrations/9002_ci.sql"
echo 'throw Error("simulated failure after migrations");' >>"$remote/vps/server.mjs"
git -C "$remote" add migrations vps
git -C "$remote" commit -qm broken
if ./update.sh; then echo "Broken candidate accepted"; exit 1; fi
check_value 18
test "$(git log -1 --format=%s)" = upgrade
dc exec -T app node vps/manage.mjs backup ci-verified.sqlite
dc exec -T app test -s /backups/ci-verified.sqlite
sed -i 's|^APP_URL=.*|APP_URL=https://example.com/|' .env
sed -i '/^TELEGRAM_PROXY=/d' .env
dc up -d --no-build --force-recreate --wait
dc exec -T app node -e 'if(process.env.TELEGRAM_PROXY!=="") process.exit(1)'
base=http://127.0.0.1:13789
curl -fsS "$base/app/profile" | grep -q '<base href="/">'
check_value 18
sed -i 's|data:/data|other:/data|' "$remote/compose.yaml"
git -C "$remote" commit -qam volume-change
if ./update.sh; then echo "Unsafe volume change accepted"; exit 1; fi
check_value 18
echo "Docker install, persistent state, upgrade and rollback passed"
