-- Dev-only bootstrap. In production create these roles with strong secrets from your secrets manager.
CREATE ROLE school_owner LOGIN PASSWORD 'owner_dev_pw';
CREATE ROLE school_app LOGIN PASSWORD 'app_dev_pw' NOBYPASSRLS;
CREATE DATABASE school_saas OWNER school_owner;
CREATE DATABASE school_saas_test OWNER school_owner;
\c school_saas
CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pgcrypto;
\c school_saas_test
CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pgcrypto;
