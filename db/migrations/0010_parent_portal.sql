-- 0010 Parent portal: guardians sign in with their phone number and a password they set
-- using a one-time code from the school. Sessions are opaque tokens: <school>.<session>.<secret>.

CREATE TABLE guardian_accounts (
  school_id         uuid NOT NULL,
  guardian_id       uuid PRIMARY KEY,
  phone             text NOT NULL,          -- normalised 03XXXXXXXXX, unique among enabled accounts
  password_hash     text,
  setup_code_hash   text,
  setup_expires_at  timestamptz,
  enabled           boolean NOT NULL DEFAULT true,
  failed_logins     integer NOT NULL DEFAULT 0,
  locked_until      timestamptz,
  last_login_at     timestamptz,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, guardian_id) REFERENCES guardians(school_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX guardian_accounts_phone ON guardian_accounts (school_id, phone) WHERE enabled;

CREATE TABLE parent_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    uuid NOT NULL,
  guardian_id  uuid NOT NULL REFERENCES guardian_accounts(guardian_id) ON DELETE CASCADE,
  token_hash   text NOT NULL,
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE INDEX parent_sessions_guardian_idx ON parent_sessions (guardian_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['guardian_accounts','parent_sessions']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school()) WITH CHECK (school_id = app_current_school())', t);
  END LOOP;
END $$;
