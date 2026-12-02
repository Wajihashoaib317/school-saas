-- 0005 Staff, salary structure, advances, payroll runs and payslips. Money in bigint paisa.

CREATE TABLE staff (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  employee_code     text NOT NULL,                       -- EMP-0001
  user_id           uuid,                                -- optional login account (own payslips)
  full_name         text NOT NULL,
  gender            text CHECK (gender IS NULL OR gender IN ('male','female','other')),
  phone             text,
  email             citext,
  cnic_enc          text,
  cnic_last4        text,
  designation       text NOT NULL,
  department        text,
  joining_date      date NOT NULL,
  leaving_date      date,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','on_leave','left')),
  bank_name         text,
  bank_account_enc  text,
  bank_last4        text,
  address           text,
  notes             text,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (leaving_date IS NULL OR leaving_date >= joining_date),
  UNIQUE (school_id, employee_code),
  UNIQUE (school_id, id),
  FOREIGN KEY (school_id, user_id) REFERENCES users(school_id, id) ON DELETE SET NULL (user_id)
);
CREATE TRIGGER staff_touch BEFORE UPDATE ON staff FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE UNIQUE INDEX staff_one_per_user ON staff (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX staff_name_trgm ON staff USING gin (lower(full_name) gin_trgm_ops);

-- Basic salary history: the revision in effect for a month is the latest with effective_from <= month end.
CREATE TABLE salary_revisions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       uuid NOT NULL,
  staff_id        uuid NOT NULL,
  basic           bigint NOT NULL CHECK (basic >= 0),
  effective_from  date NOT NULL,
  reason          text NOT NULL,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (staff_id, effective_from),
  FOREIGN KEY (school_id, staff_id) REFERENCES staff(school_id, id) ON DELETE CASCADE
);

-- Recurring monthly allowances (house rent, conveyance…) and deductions (EOBI, provident fund…).
CREATE TABLE salary_components (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id  uuid NOT NULL,
  staff_id   uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('allowance','deduction')),
  name       text NOT NULL,
  amount     bigint NOT NULL CHECK (amount > 0),
  is_active  boolean NOT NULL DEFAULT true,
  FOREIGN KEY (school_id, staff_id) REFERENCES staff(school_id, id) ON DELETE CASCADE
);
CREATE INDEX salary_components_staff_idx ON salary_components (staff_id);

CREATE TABLE staff_advances (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         uuid NOT NULL,
  staff_id          uuid NOT NULL,
  amount            bigint NOT NULL CHECK (amount > 0),
  monthly_recovery  bigint NOT NULL CHECK (monthly_recovery > 0),
  recovered         bigint NOT NULL DEFAULT 0 CHECK (recovered >= 0),
  issued_on         date NOT NULL,
  reason            text NOT NULL,
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (recovered <= amount),
  UNIQUE (school_id, id),
  FOREIGN KEY (school_id, staff_id) REFERENCES staff(school_id, id) ON DELETE CASCADE
);

CREATE TABLE payroll_runs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  period          text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','paid','cancelled')),
  total_gross     bigint NOT NULL DEFAULT 0,
  total_deductions bigint NOT NULL DEFAULT 0,
  total_net       bigint NOT NULL DEFAULT 0,
  prepared_by     uuid,
  approved_by     uuid,
  approved_at     timestamptz,
  paid_by         uuid,
  paid_on         date,
  payment_method  text CHECK (payment_method IS NULL OR payment_method IN ('cash','bank','cheque')),
  cancelled_by    uuid,
  cancel_reason   text,
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, id)
);
CREATE UNIQUE INDEX payroll_runs_one_per_period ON payroll_runs (school_id, period) WHERE status <> 'cancelled';

CREATE TABLE payslips (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         uuid NOT NULL,
  run_id            uuid NOT NULL,
  staff_id          uuid NOT NULL,
  days_in_month     integer NOT NULL,
  days_payable      integer NOT NULL CHECK (days_payable >= 0),
  basic             bigint NOT NULL CHECK (basic >= 0),
  allowances        bigint NOT NULL DEFAULT 0 CHECK (allowances >= 0),
  bonus             bigint NOT NULL DEFAULT 0 CHECK (bonus >= 0),
  deductions        bigint NOT NULL DEFAULT 0 CHECK (deductions >= 0),
  extra_deduction   bigint NOT NULL DEFAULT 0 CHECK (extra_deduction >= 0),
  advance_recovery  bigint NOT NULL DEFAULT 0 CHECK (advance_recovery >= 0),
  net               bigint NOT NULL CHECK (net >= 0),
  lines             jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{kind, name, amount}]
  days_overridden   boolean NOT NULL DEFAULT false,       -- kept when the draft is refreshed
  advance_overridden boolean NOT NULL DEFAULT false,
  note              text,
  CHECK (net = basic + allowances + bonus - deductions - extra_deduction - advance_recovery),
  UNIQUE (run_id, staff_id),
  UNIQUE (school_id, id),
  FOREIGN KEY (school_id, run_id) REFERENCES payroll_runs(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, staff_id) REFERENCES staff(school_id, id) ON DELETE RESTRICT
);
CREATE INDEX payslips_staff_idx ON payslips (school_id, staff_id);

-- Which advance each approved payslip recovered (reversed if an approved run is cancelled).
CREATE TABLE advance_recoveries (
  school_id   uuid NOT NULL,
  payslip_id  uuid NOT NULL,
  advance_id  uuid NOT NULL,
  amount      bigint NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payslip_id, advance_id),
  FOREIGN KEY (school_id, payslip_id) REFERENCES payslips(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, advance_id) REFERENCES staff_advances(school_id, id) ON DELETE RESTRICT
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['staff','salary_revisions','salary_components','staff_advances','payroll_runs','payslips','advance_recoveries']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school()) WITH CHECK (school_id = app_current_school())', t);
  END LOOP;
END $$;
