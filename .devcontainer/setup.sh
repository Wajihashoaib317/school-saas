#!/usr/bin/env bash
# One-time setup: installs packages, creates secrets, migrates the database, creates a Super Admin.
set -euo pipefail
cd /workspaces/school-saas
sudo corepack enable >/dev/null 2>&1 || npm install -g pnpm
pnpm install
pnpm --filter @school/shared build

ENV=apps/api/.env
if [ ! -f "$ENV" ]; then
  cp apps/api/.env.example "$ENV"
  sed -i "s|@localhost:5432|@db:5432|g" "$ENV"
  sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64'))")|" "$ENV"
  sed -i "s|^ENCRYPTION_MASTER_KEY=.*|ENCRYPTION_MASTER_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")|" "$ENV"
fi

echo "Waiting for the database…"
until (cd apps/api && node -e "new (require('pg').Client)({connectionString:'postgres://school_owner:owner_dev_pw@db:5432/school_saas'}).connect().then(()=>process.exit(0)).catch(()=>process.exit(1))" 2>/dev/null); do sleep 2; done
(cd apps/api && pnpm db:migrate)

CRED=.devcontainer/super-admin.txt
if [ ! -f "$CRED" ]; then
  PW="Admin$(node -e "console.log(require('crypto').randomBytes(6).toString('hex'))")9"
  (cd apps/api && pnpm create-super-admin --email admin@platform.local --name "Platform Admin" --password "$PW")
  printf "Super Admin login\nURL:      <app link>/platform/login\nEmail:    admin@platform.local\nPassword: %s\n" "$PW" > "$CRED"
fi
pnpm --filter @school/api build
pnpm --filter @school/web build
echo; cat "$CRED"
