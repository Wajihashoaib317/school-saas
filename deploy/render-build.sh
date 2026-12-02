#!/usr/bin/env bash
# Render build step: install and build the shared package, API and web app.
set -euo pipefail
export NODE_OPTIONS="--max-old-space-size=1536"
export NEXT_TELEMETRY_DISABLED=1
export API_INTERNAL_URL=http://127.0.0.1:4000   # baked into the Next.js proxy at build time
PNPM="npx --yes pnpm@10.28.0"
$PNPM install --frozen-lockfile
$PNPM --filter @school/shared build
$PNPM --filter @school/api build
$PNPM --filter @school/web build
