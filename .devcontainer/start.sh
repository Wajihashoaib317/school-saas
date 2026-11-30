#!/usr/bin/env bash
# Starts the API (port 4000) and the web app (port 3000) in the background on every Codespace start.
cd /workspaces/school-saas
mkdir -p .devcontainer/logs
(cd apps/api && nohup node dist/main.js > ../../.devcontainer/logs/api.log 2>&1 &)
(cd apps/web && nohup npx next start -p 3000 > ../../.devcontainer/logs/web.log 2>&1 &)
echo "App starting on port 3000. Super Admin details: .devcontainer/super-admin.txt"
