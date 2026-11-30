#!/usr/bin/env bash
# Starts the School SaaS app in a Codespace. Safe to run again any time:
# builds anything missing, restarts the API (4000) and web app (3000), checks both, and prints the link.
cd /workspaces/school-saas || exit 1
LOGS=.devcontainer/logs
mkdir -p "$LOGS"

say() { printf "\n\033[1;36m==> %s\033[0m\n" "$1"; }
fail() {
  printf "\n\033[1;31mXX  %s\033[0m\n" "$1"
  [ -n "$2" ] && { echo "---- last lines of $2 ----"; tail -40 "$2"; }
  echo; echo "Is poore message ka screenshot bhej dein."
  exit 1
}

say "Checking setup"
[ -d node_modules ] || pnpm install || fail "pnpm install failed"
[ -f apps/api/.env ] || bash .devcontainer/setup.sh || fail "setup failed"
[ -f packages/shared/dist/index.js ] || pnpm --filter @school/shared build || fail "shared build failed"

say "Waiting for the database"
for i in $(seq 1 30); do
  (cd apps/api && node -e "new (require('pg').Client)({connectionString:'postgres://school_owner:owner_dev_pw@db:5432/school_saas'}).connect().then(()=>process.exit(0)).catch(()=>process.exit(1))") 2>/dev/null && break
  [ "$i" = 30 ] && fail "Database is not reachable"
  sleep 2
done
(cd apps/api && pnpm -s db:migrate) > "$LOGS/migrate.log" 2>&1 || fail "Database migration failed" "$LOGS/migrate.log"

if [ ! -f apps/api/dist/main.js ]; then
  say "Building the API"
  pnpm --filter @school/api build > "$LOGS/api-build.log" 2>&1 || fail "API build failed" "$LOGS/api-build.log"
fi
if [ ! -f apps/web/.next/BUILD_ID ]; then
  say "Building the web app (2-4 minutes, please wait)"
  pnpm --filter @school/web build > "$LOGS/web-build.log" 2>&1 || fail "Web build failed" "$LOGS/web-build.log"
fi

say "Starting the API"
pkill -f "node dist/main.js" 2>/dev/null; pkill -f "next start" 2>/dev/null; pkill -f next-server 2>/dev/null; sleep 1
(cd apps/api && setsid nohup node dist/main.js > "../../$LOGS/api.log" 2>&1 < /dev/null &) > /dev/null 2>&1
for i in $(seq 1 30); do
  curl -sf http://localhost:4000/api/v1/health > /dev/null && break
  [ "$i" = 30 ] && fail "API did not start" "$LOGS/api.log"
  sleep 1
done

say "Starting the web app"
(cd apps/web && setsid nohup ./node_modules/.bin/next start -p 3000 > "../../$LOGS/web.log" 2>&1 < /dev/null &) > /dev/null 2>&1
for i in $(seq 1 40); do
  curl -sf -o /dev/null http://localhost:3000/login && break
  [ "$i" = 40 ] && fail "Web app did not start" "$LOGS/web.log"
  sleep 1
done

if [ -n "$CODESPACE_NAME" ]; then
  URL="https://${CODESPACE_NAME}-3000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
else
  URL="http://localhost:3000"
fi
printf "\n\033[1;32m✔  App is running!\033[0m\n\n"
echo "   Super Admin:  $URL/platform/login"
echo "   School login: $URL/login"
echo
[ -f .devcontainer/super-admin.txt ] && sed -n '3,4p' .devcontainer/super-admin.txt
echo
echo "Upar wale link par Ctrl + click karein."
