#!/usr/bin/env bash
# Pull the latest code from GitHub and redeploy. Run as root:  bash /opt/school-saas/deploy/update.sh
# Asks for a GitHub token (read-only) because the repository is private; the token is not saved.
set -euo pipefail
APP_DIR="${APP_DIR:-/opt/school-saas}"
cd "$APP_DIR"
read -rsp "GitHub token: " GT; echo
runuser -u schoolsaas -- env HOME=/var/lib/school-saas git -C "$APP_DIR" pull --ff-only "https://x-access-token:${GT}@github.com/Wajihashoaib317/school-saas" main
unset GT
bash "$APP_DIR/deploy/install.sh"
