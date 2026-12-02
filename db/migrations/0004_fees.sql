-- 0004 Fee management, payments, receipts and the append-only student ledger.
-- All money is stored as bigint paisa (1 rupee = 100 paisa).

CREATE TABLE fee_settings (
  school_id        uuid PRIMARY KEY REFERENCES schools(id) ON DELETE CASCADE,
  due_day          integer NOT NULL DEFAULT 10 CHECK (due_day BETWEEN 1 AND 28),
  late_fee         bigint  NOT NULL DEFAULT 0 CHECK (late_fee >= 0),
  receipt_format   text    NOT NULL DEFAULT 'a5' CHECK (receipt_format IN ('a4','a5','thermal')),
  voucher_note     text,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fee_heads (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name        text NOT NULL,
  frequency   text NOT NULL CHECK (frequency IN ('monthly','one_time','annual')),
  is_active   boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, name),
  UNIQUE (school_id, id)
);

CREATE TABLE fee_structures (
  school_id         uuid NOT NULL,
  academic_year_id  uuid NOT NULL,
  class_id          uuid NOT NULL,
  fee_head_id       uuid NOT NULL,
  amount            bigint NOT NULL CHECK (amount > 0),
  PRIMARY KEY (academic_year_id, class_id, fee_head_id),
  FOREIGN KEY (school_id, academic_year_id) REFERENCES academic_years(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, class_id) REFERENCES classes(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, fee_head_id) REFERENCES fee_heads(school_id, id) ON DELETE CASCADE
);

CREATE TABLE concessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    uuid NOT NULL,
  student_id   uuid NOT NULL,
  fee_head_id  uuid,                                   -- NULL = every head
  kind         text NOT NULL CHECK (kind IN ('discount','scholarship','sibling','staff_child','other')),
  mode         text NOT NULL CHECK (mode IN ('percent','fixed')),
  value        bigint NOT NULL CHECK (value > 0),       -- percent: basis points (1000 = 10%); fixed: paisa per voucher
  reason       text NOT NULL,
  valid_from   date NOT NULL,
  valid_to     date,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_by   uuid,
  revoked_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (mode <> 'percent' OR value <= 10000),
  CHECK (valid_to IS NULL OR valid_to >= valid_from),
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, fee_head_id) REFERENCES fee_heads(school_id, id) ON DELETE CASCADE
);
CREATE INDEX concessions_student_idx ON concessions (school_id, student_id) WHERE status = 'active';

CREATE TABLE invoices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         uuid NOT NULL,
  student_id        uuid NOT NULL,
  invoice_no        text NOT NULL,
  kind              text NOT NULL DEFAULT 'monthly' CHECK (kind IN ('monthly','opening')),  -- opening = previous balance brought forward
  period            text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),   -- fee month, YYYY-MM
  academic_year_id  uuid,
  class_id          uuid,
  issue_date        date NOT NULL,
  due_date          date NOT NULL,
  gross             bigint NOT NULL CHECK (gross >= 0),
  concession        bigint NOT NULL DEFAULT 0 CHECK (concession >= 0),
  late_fee          bigint NOT NULL DEFAULT 0 CHECK (late_fee >= 0),
  total             bigint NOT NULL CHECK (total >= 0),
  paid              bigint NOT NULL DEFAULT 0 CHECK (paid >= 0),
  status            text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','partial','paid','void')),
  void_reason       text,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (total = gross - concession + late_fee),
  CHECK (paid <= total),
  UNIQUE (school_id, invoice_no),
  UNIQUE (school_id, id),
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX invoices_one_per_period ON invoices (student_id, period) WHERE status <> 'void' AND kind = 'monthly';
CREATE UNIQUE INDEX invoices_one_opening ON invoices (student_id) WHERE status <> 'void' AND kind = 'opening';
CREATE INDEX invoices_school_period_idx ON invoices (school_id, period, status);
CREATE INDEX invoices_student_idx ON invoices (school_id, student_id, period);

CREATE TABLE invoice_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    uuid NOT NULL,
  invoice_id   uuid NOT NULL,
  fee_head_id  uuid,
  description  text NOT NULL,
  amount       bigint NOT NULL CHECK (amount >= 0),
  concession   bigint NOT NULL DEFAULT 0 CHECK (concession >= 0 AND concession <= amount),
  FOREIGN KEY (school_id, invoice_id) REFERENCES invoices(school_id, id) ON DELETE CASCADE
);
CREATE INDEX invoice_lines_invoice_idx ON invoice_lines (invoice_id);
CREATE INDEX invoice_lines_head_idx ON invoice_lines (school_id, fee_head_id);

CREATE TABLE payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid NOT NULL,
  student_id       uuid NOT NULL,
  receipt_no       text NOT NULL,
  amount           bigint NOT NULL CHECK (amount > 0),
  method           text NOT NULL CHECK (method IN ('cash','bank','cheque','jazzcash','easypaisa','online')),
  reference        text,
  paid_on          date NOT NULL,
  notes            text,
  status           text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  collected_by     uuid,
  reversed_by      uuid,
  reversed_at      timestamptz,
  reverse_reason   text,
  idempotency_key  text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, receipt_no),
  UNIQUE (school_id, idempotency_key),
  UNIQUE (school_id, id),
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE RESTRICT
);
CREATE INDEX payments_school_date_idx ON payments (school_id, paid_on DESC);
CREATE INDEX payments_student_idx ON payments (school_id, student_id, paid_on DESC);

CREATE TABLE payment_allocations (
  school_id   uuid NOT NULL,
  payment_id  uuid NOT NULL,
  invoice_id  uuid NOT NULL,
  amount      bigint NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payment_id, invoice_id),
  FOREIGN KEY (school_id, payment_id) REFERENCES payments(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, invoice_id) REFERENCES invoices(school_id, id) ON DELETE RESTRICT
);
CREATE INDEX payment_allocations_invoice_idx ON payment_allocations (invoice_id);

-- Append-only: the app role may INSERT and SELECT only (grants are adjusted by the migration runner).
CREATE TABLE student_ledger (
  id           bigserial PRIMARY KEY,
  school_id    uuid NOT NULL,
  student_id   uuid NOT NULL,
  entry_date   date NOT NULL,
  type         text NOT NULL CHECK (type IN ('invoice','late_fee','payment','payment_reversal','invoice_void','opening_balance')),
  ref_id       uuid,
  description  text NOT NULL,
  debit        bigint NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit       bigint NOT NULL DEFAULT 0 CHECK (credit >= 0),
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((debit = 0) <> (credit = 0)),
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE RESTRICT
);
CREATE INDEX student_ledger_student_idx ON student_ledger (school_id, student_id, id);

-- Grants already given to system roles are tracked so new permissions reach existing schools exactly once.
CREATE TABLE permission_rollouts (
  code        text PRIMARY KEY,
  rolled_out  timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fee_settings','fee_heads','fee_structures','concessions','invoices','invoice_lines',
                           'payments','payment_allocations','student_ledger']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school()) WITH CHECK (school_id = app_current_school())', t);
  END LOOP;
END $$;
