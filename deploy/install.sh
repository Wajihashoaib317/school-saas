#!/usr/bin/env bash
# School SaaS — one-command production install for a fresh Ubuntu 24.04 VPS (e.g. Hostinger KVM).
# Installs PostgreSQL 16, Node.js 22, Caddy (automatic HTTPS), builds the app, runs it with systemd,
# opens only ports 22/80/443, and sets up daily database backups.
# Safe to run again: existing secrets, database and data are kept.
#
# Usage (as root):  bash /opt/school-saas/deploy/install.sh
# Testing flags:    SKIP_SYSTEM=1 (no apt/systemd/ufw/caddy), APP_DIR=..., DATA_DIR=...
set -Eeuo pipefail

APP_DIR="${APP_DIR:-/opt/school-saas}"
DATA_DIR="${DATA_DIR:-/var/lib/school-saas}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/school-saas}"
APP_USER="${APP_USER:-schoolsaas}"
CRED_FILE="${CRED_FILE:-/root/school-saas-credentials.txt}"
ENV_FILE="$APP_DIR/apps/api/.env"
SKIP_SYSTEM="${SKIP_SYSTEM:-0}"

say()  { printf "\n\033[1;36m==> %s\033[0m\n" "$*"; }
ok()   { printf "\033[1;32m✔  %s\033[0m\n" "$*"; }
die()  { printf "\n\033[1;31mXX  %s\033[0m\n\nIs message ka screenshot bhej dein.\n" "$*"; exit 1; }
rand() { node -e "console.log(require('crypto').randomBytes($1).toString('$2'))"; }
trap 'die "Step failed at line $LINENO (command: $BASH_COMMAND)"' ERR
as_app() { if [ "$SKIP_SYSTEM" = 1 ]; then bash -c "$1"; else runuser -u "$APP_USER" -- env HOME="$DATA_DIR" bash -c "$1"; fi; }
psql_su() { runuser -u postgres -- psql -v ON_ERROR_STOP=1 -q "$@"; }

[ "$(id -u)" = 0 ] || die "Run this as root (Hostinger browser terminal is root by default)."
[ -f "$APP_DIR/package.json" ] || die "App code not found in $APP_DIR"

# ---------------------------------------------------------------- questions
CONF="$APP_DIR/deploy/.install.conf"
[ -f "$CONF" ] && . "$CONF"
if [ -z "${DOMAIN+x}" ]; then
  echo
  echo "Aap ka domain kya hai? (masalan: app.myschool.pk)"
  echo "Abhi domain nahi hai to sirf Enter dabayein — app server ke IP par chalegi."
  read -rp "Domain: " DOMAIN
fi
DOMAIN="$(echo "${DOMAIN:-}" | tr 'A-Z' 'a-z' | sed 's#^https\?://##; s#/.*##')"
if [ -z "${ADMIN_EMAIL:-}" ]; then
  read -rp "Super Admin email (aap ka email): " ADMIN_EMAIL
fi
echo "$ADMIN_EMAIL" | grep -Eq '^[^@ ]+@[^@ ]+\.[^@ ]+$' || die "Email sahi nahi hai: $ADMIN_EMAIL"
printf 'DOMAIN=%q\nADMIN_EMAIL=%q\n' "$DOMAIN" "$ADMIN_EMAIL" > "$CONF"; chmod 600 "$CONF"

PUBLIC_IP="$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
if [ -n "$DOMAIN" ]; then ORIGIN="https://$DOMAIN"; SECURE=true; else ORIGIN="http://$PUBLIC_IP"; SECURE=false; fi

# ---------------------------------------------------------------- system packages
if [ "$SKIP_SYSTEM" != 1 ]; then
  say "Installing system packages (5-10 minutes the first time)"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y curl git ca-certificates gnupg ufw debian-keyring debian-archive-keyring apt-transport-https postgresql postgresql-contrib
  if ! command -v node >/dev/null || ! node -v | grep -q '^v22\.'; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
  fi
  if ! command -v caddy >/dev/null; then
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -y && apt-get install -y caddy
  fi
  corepack enable
  id "$APP_USER" >/dev/null 2>&1 || useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin "$APP_USER"
  systemctl enable --now postgresql
  ok "System packages ready"
fi
mkdir -p "$DATA_DIR/storage" "$BACKUP_DIR"
[ "$SKIP_SYSTEM" = 1 ] || chown -R "$APP_USER:$APP_USER" "$APP_DIR" "$DATA_DIR"
chmod 750 "$DATA_DIR"

# ---------------------------------------------------------------- secrets & database
say "Preparing database"
if [ -f "$ENV_FILE" ] && grep -q '^ENCRYPTION_MASTER_KEY=.\+' "$ENV_FILE"; then
  # Re-run: keep every secret. Changing ENCRYPTION_MASTER_KEY would make encrypted data unreadable.
  get() { grep "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2-; }
  OWNER_PW="$(get DATABASE_OWNER_URL | sed -E 's#.*://[^:]+:([^@]+)@.*#\1#')"
  APP_PW="$(get DATABASE_URL | sed -E 's#.*://[^:]+:([^@]+)@.*#\1#')"
  JWT="$(get JWT_SECRET)"; KEY="$(get ENCRYPTION_MASTER_KEY)"
  ok "Existing secrets kept"
else
  OWNER_PW="$(rand 24 hex)"; APP_PW="$(rand 24 hex)"; JWT="$(rand 48 base64)"; KEY="$(rand 32 base64)"
fi

psql_su <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'school_owner') THEN CREATE ROLE school_owner LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'school_app') THEN CREATE ROLE school_app LOGIN NOBYPASSRLS; END IF;
END \$\$;
ALTER ROLE school_owner PASSWORD '$OWNER_PW';
ALTER ROLE school_app PASSWORD '$APP_PW' NOBYPASSRLS;
SQL
if ! psql_su -tAc "SELECT 1 FROM pg_database WHERE datname='school_saas'" | grep -q 1; then
  psql_su -c "CREATE DATABASE school_saas OWNER school_owner"
fi
psql_su -d school_saas -c "CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pgcrypto;"

cat > "$ENV_FILE" <<ENV
NODE_ENV=production
HOST=127.0.0.1
PORT=4000
DATABASE_URL=postgres://school_app:$APP_PW@127.0.0.1:5432/school_saas
DATABASE_OWNER_URL=postgres://school_owner:$OWNER_PW@127.0.0.1:5432/school_saas
DATABASE_APP_ROLE=school_app
JWT_SECRET=$JWT
ENCRYPTION_MASTER_KEY=$KEY
WEB_ORIGIN=$ORIGIN
TENANT_BASE_DOMAIN=
STORAGE_DIR=$DATA_DIR/storage
COOKIE_SECURE=$SECURE
TRUST_PROXY_HOPS=1
ENV
chmod 600 "$ENV_FILE"
[ "$SKIP_SYSTEM" = 1 ] || chown "$APP_USER:$APP_USER" "$ENV_FILE"
ok "Database ready"

# ---------------------------------------------------------------- build
say "Building the app (3-6 minutes)"
as_app "cd '$APP_DIR' && corepack pnpm install --frozen-lockfile && corepack pnpm --filter @school/shared build && corepack pnpm --filter @school/api build && corepack pnpm --filter @school/web build" \
  || die "Build failed"
ok "Build complete"

say "Updating database tables"
as_app "cd '$APP_DIR/apps/api' && node dist/db/migrate.js" || die "Database migration failed"

if [ ! -f "$CRED_FILE" ]; then
  ADMIN_PW="Sa$(rand 8 hex)9"
  as_app "cd '$APP_DIR/apps/api' && node dist/scripts/create-super-admin.js --email '$ADMIN_EMAIL' --name 'Platform Admin' --password '$ADMIN_PW'" \
    || die "Could not create the Super Admin"
  printf "School SaaS — Super Admin\nLink:     %s/platform/login\nEmail:    %s\nPassword: %s\n" "$ORIGIN" "$ADMIN_EMAIL" "$ADMIN_PW" > "$CRED_FILE"
  chmod 600 "$CRED_FILE"
fi

# ---------------------------------------------------------------- services
if [ "$SKIP_SYSTEM" != 1 ]; then
  say "Starting services"
  cat > /etc/systemd/system/school-api.service <<UNIT
[Unit]
Description=School SaaS API
After=network.target postgresql.service
Requires=postgresql.service

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR/apps/api
ExecStart=/usr/bin/node dist/main.js
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
  cat > /etc/systemd/system/school-web.service <<UNIT
[Unit]
Description=School SaaS Web
After=network.target school-api.service

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR/apps/web
Environment=NODE_ENV=production
ExecStart=$APP_DIR/apps/web/node_modules/.bin/next start -p 3000 -H 127.0.0.1
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
  if [ -n "$DOMAIN" ]; then SITE="$DOMAIN"; else SITE=":80"; fi
  cat > /etc/caddy/Caddyfile <<CADDY
$SITE {
	encode zstd gzip
	request_body {
		max_size 15MB
	}
	reverse_proxy 127.0.0.1:3000
}
CADDY
  systemctl daemon-reload
  systemctl enable --now school-api school-web
  systemctl restart school-api school-web
  systemctl enable caddy && systemctl restart caddy

  ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null

  # Daily backups: database dump + uploaded files, keep 14 days.
  cat > /etc/cron.daily/school-saas-backup <<CRON
#!/bin/sh
set -e
D=\$(date +%F)
mkdir -p $BACKUP_DIR
runuser -u postgres -- pg_dump -Fc school_saas > $BACKUP_DIR/db-\$D.dump
tar -czf $BACKUP_DIR/files-\$D.tar.gz -C $DATA_DIR storage
find $BACKUP_DIR -type f -mtime +14 -delete
CRON
  chmod 755 /etc/cron.daily/school-saas-backup
  chmod 700 "$BACKUP_DIR"
fi

# ---------------------------------------------------------------- health check
say "Checking"
if [ "$SKIP_SYSTEM" != 1 ]; then
  for i in $(seq 1 40); do curl -sf http://127.0.0.1:4000/api/v1/health >/dev/null && break; [ "$i" = 40 ] && { journalctl -u school-api -n 30 --no-pager; die "API did not start"; }; sleep 1; done
  for i in $(seq 1 60); do curl -sf -o /dev/null http://127.0.0.1:3000/login && break; [ "$i" = 60 ] && { journalctl -u school-web -n 30 --no-pager; die "Web app did not start"; }; sleep 1; done
fi

printf "\n\033[1;32m✔  School SaaS is installed and running!\033[0m\n\n"
cat "$CRED_FILE"
echo
echo "School login:  $ORIGIN/login"
if [ -n "$DOMAIN" ]; then
  echo
  echo "Note: Domain ka DNS 'A record' is server ke IP ($PUBLIC_IP) par hona chahiye."
  echo "      DNS lagne ke baad HTTPS certificate khud ban jata hai (kuch minute)."
fi
echo
echo "Yeh login details is file mein bhi hain: $CRED_FILE"
