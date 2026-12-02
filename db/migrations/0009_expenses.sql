-- 0009 School expenses (money going out, other than salaries which come from payroll).

CREATE TABLE expense_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name        text NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (school_id, name),
  UNIQUE (school_id, id)
);

CREATE TABLE expenses (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  voucher_no    text NOT NULL,                  -- EXP-000001
  category_id   uuid NOT NULL,
  spent_on      date NOT NULL,
  amount        bigint NOT NULL CHECK (amount > 0),
  paid_to       text,
  method        text NOT NULL CHECK (method IN ('cash','bank','cheque','jazzcash','easypaisa','online')),
  reference     text,
  description   text NOT NULL,
  status        text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','void')),
  void_reason   text,
  voided_by     uuid,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, voucher_no),
  FOREIGN KEY (school_id, category_id) REFERENCES expense_categories(school_id, id)
);
CREATE INDEX expenses_date_idx ON expenses (school_id, spent_on);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['expense_categories','expenses']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school()) WITH CHECK (school_id = app_current_school())', t);
  END LOOP;
END $$;
