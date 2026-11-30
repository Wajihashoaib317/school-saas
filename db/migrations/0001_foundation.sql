-- 0001 Foundation: platform tables, identity, sessions, audit, sequences.
-- Every tenant table carries school_id and is protected by Row-Level Security.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Current tenant from the transaction-local setting the API sets on every request.
CREATE OR REPLACE FUNCTION app_current_school() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.school_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ===================== Platform level (no tenant) =====================
CREATE TABLE plans (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL UNIQUE,
  price_monthly bigint NOT NULL CHECK (price_monthly >= 0),   -- paisa
  price_yearly  bigint NOT NULL CHECK (price_yearly >= 0),    -- paisa
  max_students  integer CHECK (max_students IS NULL OR max_students > 0),
  features      jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE schools (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  slug        citext NOT NULL UNIQUE,
  status      text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','suspended','cancelled')),
  timezone    text NOT NULL DEFAULT 'Asia/Karachi',
  currency    text NOT NULL DEFAULT 'PKR',
  address     text,
  phone       text,
  email       citext,
  logo_key    text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER schools_touch BEFORE UPDATE ON schools FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE subscriptions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  plan_id        uuid NOT NULL REFERENCES plans(id),
  billing_cycle  text NOT NULL CHECK (billing_cycle IN ('monthly','yearly')),
  status         text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','past_due','cancelled')),
  period_start   date NOT NULL,
  period_end     date NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end > period_start)
);
CREATE INDEX subscriptions_school_idx ON subscriptions (school_id, period_end DESC);

CREATE TABLE school_features (
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  feature_key text NOT NULL,
  enabled     boolean NOT NULL DEFAULT true,
  PRIMARY KEY (school_id, feature_key)
);

CREATE TABLE platform_users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  email          citext NOT NULL UNIQUE,
  password_hash  text NOT NULL,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  failed_logins  integer NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  last_login_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform_sessions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_user_id  uuid NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  token_hash        text NOT NULL,
  family_id         uuid NOT NULL,
  expires_at        timestamptz NOT NULL,
  revoked_at        timestamptz,
  replaced_by       uuid,
  ip                inet,
  user_agent        text,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_sessions_family_idx ON platform_sessions (family_id);

CREATE TABLE platform_audit_logs (
  id         bigserial PRIMARY KEY,
  actor_id   uuid,
  action     text NOT NULL,
  entity     text NOT NULL,
  entity_id  text,
  details    jsonb,
  ip         inet,
  at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE permissions (
  code        text PRIMARY KEY,
  module      text NOT NULL,
  description text NOT NULL
);

-- ===================== Tenant level =====================
CREATE TABLE campuses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name        text NOT NULL,
  address     text,
  is_default  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, name),
  UNIQUE (school_id, id)
);
CREATE UNIQUE INDEX campuses_one_default ON campuses (school_id) WHERE is_default;

CREATE TABLE users (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id            uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name                 text NOT NULL,
  email                citext NOT NULL,
  phone                text,
  password_hash        text NOT NULL,
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  mfa_secret_enc       text,
  mfa_enabled          boolean NOT NULL DEFAULT false,
  failed_logins        integer NOT NULL DEFAULT 0,
  locked_until         timestamptz,
  last_login_at        timestamptz,
  password_changed_at  timestamptz NOT NULL DEFAULT now(),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, email),
  UNIQUE (school_id, id)
);
CREATE TRIGGER users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  key         text,                       -- system role key (owner, principal…) or NULL for custom
  name        text NOT NULL,
  is_system   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, name),
  UNIQUE (school_id, key),
  UNIQUE (school_id, id)
);

CREATE TABLE role_permissions (
  school_id        uuid NOT NULL,
  role_id          uuid NOT NULL,
  permission_code  text NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_code),
  FOREIGN KEY (school_id, role_id) REFERENCES roles(school_id, id) ON DELETE CASCADE
);

CREATE TABLE user_roles (
  school_id  uuid NOT NULL,
  user_id    uuid NOT NULL,
  role_id    uuid NOT NULL,
  campus_id  uuid,
  PRIMARY KEY (user_id, role_id),
  FOREIGN KEY (school_id, user_id) REFERENCES users(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, role_id) REFERENCES roles(school_id, id) ON DELETE CASCADE
);

CREATE TABLE sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     uuid NOT NULL,
  user_id       uuid NOT NULL,
  token_hash    text NOT NULL,
  family_id     uuid NOT NULL,
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  replaced_by   uuid,
  ip            inet,
  user_agent    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, user_id) REFERENCES users(school_id, id) ON DELETE CASCADE
);
CREATE INDEX sessions_family_idx ON sessions (school_id, family_id);
CREATE INDEX sessions_user_idx ON sessions (school_id, user_id);

CREATE TABLE password_reset_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL,
  user_id     uuid NOT NULL,
  token_hash  text NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, user_id) REFERENCES users(school_id, id) ON DELETE CASCADE
);

CREATE TABLE audit_logs (
  id          bigserial PRIMARY KEY,
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  actor_id    uuid,
  actor_type  text NOT NULL CHECK (actor_type IN ('user','system','ai','platform')),
  action      text NOT NULL,
  entity      text NOT NULL,
  entity_id   text,
  before      jsonb,
  after       jsonb,
  ip          inet,
  request_id  text,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_school_at_idx ON audit_logs (school_id, at DESC);
CREATE INDEX audit_logs_entity_idx ON audit_logs (school_id, entity, entity_id);

CREATE TABLE number_sequences (
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  key         text NOT NULL,
  prefix      text NOT NULL,
  pad         integer NOT NULL DEFAULT 6,
  next_value  bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (school_id, key)
);

-- ===================== Row-Level Security =====================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['campuses','users','roles','role_permissions','user_roles','sessions',
                           'password_reset_tokens','audit_logs','number_sequences']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school()) WITH CHECK (school_id = app_current_school())', t);
  END LOOP;
END $$;
