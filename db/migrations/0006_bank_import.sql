-- 0006 Bank / wallet statement import: deposits are matched to students and posted as fee payments.

ALTER TABLE fee_settings
  ADD COLUMN bank_key text,
  ADD COLUMN bank_account_title text,
  ADD COLUMN bank_account_no text;

-- Column mapping remembered per school and bank, so the next upload needs no setup.
CREATE TABLE bank_profiles (
  school_id  uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  bank_key   text NOT NULL,
  mapping    jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, bank_key)
);

CREATE TABLE bank_imports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  bank_key    text NOT NULL,
  file_name   text NOT NULL,
  from_date   date,
  to_date     date,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, id)
);

CREATE TABLE bank_import_rows (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     uuid NOT NULL,
  import_id     uuid NOT NULL,
  row_no        integer NOT NULL,
  txn_date      date NOT NULL,
  description   text NOT NULL DEFAULT '',
  reference     text,
  amount        bigint NOT NULL CHECK (amount > 0),
  fingerprint   text NOT NULL,          -- same deposit in a later statement is recognised
  student_id    uuid,
  match_reason  text,                   -- student_id | voucher | admission_no | manual
  status        text NOT NULL CHECK (status IN ('matched','unmatched','review','posted','ignored','duplicate')),
  message       text,
  payment_id    uuid,
  posted_at     timestamptz,
  UNIQUE (school_id, id),
  FOREIGN KEY (school_id, import_id) REFERENCES bank_imports(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE SET NULL (student_id)
);
CREATE INDEX bank_import_rows_import_idx ON bank_import_rows (import_id, row_no);
-- A deposit can be posted only once, however many statements it appears in.
CREATE UNIQUE INDEX bank_import_rows_posted_once ON bank_import_rows (school_id, fingerprint) WHERE status = 'posted';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bank_profiles','bank_imports','bank_import_rows']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school()) WITH CHECK (school_id = app_current_school())', t);
  END LOOP;
END $$;
