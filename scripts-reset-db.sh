#!/usr/bin/env bash
# Dev only: drop and recreate a database, then migrate. Usage: ./scripts-reset-db.sh school_saas
set -euo pipefail
DB=${1:-school_saas}
su postgres -c "psql -q -c 'DROP DATABASE IF EXISTS $DB' -c 'CREATE DATABASE $DB OWNER school_owner'"
su postgres -c "psql -q -d $DB -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pgcrypto;'"
