#!/usr/bin/env bash
# Render start step. Uses ONE database connection string (the Neon owner role) and derives the rest:
#  1. creates/updates the restricted app role (APP_DB_ROLE, default takhti_app; no BYPASSRLS) with APP_DB_PASSWORD
#  2. runs migrations (as owner) and creates/updates the Super Admin
#  3. starts the API on 127.0.0.1:4000 and the web app on $PORT (public)
set -euo pipefail
cd "$(dirname "$0")/.."

: "${DATABASE_OWNER_URL:?Set DATABASE_OWNER_URL (Neon connection string) in Render → Environment}"
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD missing}"
: "${JWT_SECRET:?JWT_SECRET missing}"
: "${ENCRYPTION_SEED:?ENCRYPTION_SEED missing}"
WEB_PORT="${PORT:-3000}"

# Derived settings (the API reads these from the environment).
export NODE_ENV=production
export HOST=127.0.0.1
export DATABASE_APP_ROLE="${APP_DB_ROLE:-takhti_app}"
export ENCRYPTION_MASTER_KEY="$(node -e "console.log(require('crypto').createHash('sha256').update(process.env.ENCRYPTION_SEED).digest('base64'))")"
export DATABASE_URL="$(node -e "
  const u = new URL(process.env.DATABASE_OWNER_URL);
  u.username = process.env.DATABASE_APP_ROLE;
  u.password = encodeURIComponent(process.env.APP_DB_PASSWORD);
  console.log(u.toString());
")"
export WEB_ORIGIN="${WEB_ORIGIN:-${RENDER_EXTERNAL_URL:-http://localhost:$WEB_PORT}}"
[ ${#JWT_SECRET} -ge 32 ] || export JWT_SECRET="$(node -e "console.log(require('crypto').createHash('sha512').update(process.env.JWT_SECRET).digest('base64'))")"

echo "==> Preparing database role"
(cd apps/api && node -e "
  const { Client } = require('pg');
  const c = new Client({ connectionString: process.env.DATABASE_OWNER_URL });
  const pw = process.env.APP_DB_PASSWORD.replace(/'/g, \"''\");
  const role = process.env.DATABASE_APP_ROLE;
  if (!/^[a-z_][a-z0-9_]*$/.test(role)) { console.error('Invalid APP_DB_ROLE'); process.exit(1); }
  (async () => {
    await c.connect();
    const exists = (await c.query('SELECT 1 FROM pg_roles WHERE rolname = \$1', [role])).rowCount > 0;
    // CREATE sets NOBYPASSRLS; on later starts only the password is refreshed (changing BYPASSRLS needs extra rights).
    await c.query(exists
      ? 'ALTER ROLE ' + role + \" WITH LOGIN PASSWORD '\" + pw + \"'\"
      : 'CREATE ROLE ' + role + \" WITH LOGIN NOBYPASSRLS PASSWORD '\" + pw + \"'\");
    const r = await c.query('SELECT rolbypassrls FROM pg_roles WHERE rolname = \$1', [role]);
    if (r.rows[0].rolbypassrls) { console.error('Refusing to run: role ' + role + ' can bypass row-level security'); process.exit(1); }
    await c.end();
  })().catch((e) => { console.error('Database role setup failed:', e.message); process.exit(1); });
")

echo "==> Migrating"
(cd apps/api && node dist/db/migrate.js)

if [ -n "${SUPER_ADMIN_EMAIL:-}" ] && [ -n "${SUPER_ADMIN_PASSWORD:-}" ]; then
  echo "==> Super Admin"
  # Keeps a password changed in the console. Set SUPER_ADMIN_RESET_PASSWORD=true once to force SUPER_ADMIN_PASSWORD back.
  KEEP="--keep-password"
  [ "${SUPER_ADMIN_RESET_PASSWORD:-}" = "true" ] && KEEP=""
  (cd apps/api && node dist/scripts/create-super-admin.js --email "$SUPER_ADMIN_EMAIL" --name "Platform Admin" --password "$SUPER_ADMIN_PASSWORD" $KEEP) \
    || echo "WARNING: Super Admin not created (password must be 10+ characters with letters and numbers)"
fi

echo "==> Starting API"
(cd apps/api && PORT=4000 node dist/main.js) &
API_PID=$!
for i in $(seq 1 30); do
  node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" && break
  kill -0 "$API_PID" 2>/dev/null || { echo "API exited during startup"; exit 1; }
  sleep 1
done

echo "==> Starting web on port $WEB_PORT"
cd apps/web
API_INTERNAL_URL=http://127.0.0.1:4000 ./node_modules/.bin/next start -p "$WEB_PORT" -H 0.0.0.0 &
WEB_PID=$!
# If either process dies, exit so Render restarts the service.
wait -n "$API_PID" "$WEB_PID"
echo "A process exited; stopping so Render restarts the service."
exit 1
