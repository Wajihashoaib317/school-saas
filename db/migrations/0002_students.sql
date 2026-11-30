-- 0002 School setup + Student management (Student 360° profile foundations).

CREATE TABLE academic_years (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name        text NOT NULL,
  start_date  date NOT NULL,
  end_date    date NOT NULL,
  is_current  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date > start_date),
  UNIQUE (school_id, name),
  UNIQUE (school_id, id)
);
CREATE UNIQUE INDEX academic_years_one_current ON academic_years (school_id) WHERE is_current;

CREATE TABLE classes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL,
  campus_id   uuid NOT NULL,
  name        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, campus_id, name),
  UNIQUE (school_id, id),
  FOREIGN KEY (school_id, campus_id) REFERENCES campuses(school_id, id) ON DELETE RESTRICT
);

CREATE TABLE sections (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         uuid NOT NULL,
  class_id          uuid NOT NULL,
  name              text NOT NULL,
  capacity          integer CHECK (capacity IS NULL OR capacity > 0),
  class_teacher_id  uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (class_id, name),
  UNIQUE (school_id, id),
  FOREIGN KEY (school_id, class_id) REFERENCES classes(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, class_teacher_id) REFERENCES users(school_id, id) ON DELETE SET NULL (class_teacher_id)
);

CREATE TABLE teacher_assignments (
  school_id   uuid NOT NULL,
  user_id     uuid NOT NULL,
  section_id  uuid NOT NULL,
  PRIMARY KEY (user_id, section_id),
  FOREIGN KEY (school_id, user_id) REFERENCES users(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, section_id) REFERENCES sections(school_id, id) ON DELETE CASCADE
);

CREATE TABLE students (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id          uuid NOT NULL,
  campus_id          uuid NOT NULL,
  student_code       text NOT NULL,                 -- STU-000123, generated per school
  admission_no       text NOT NULL,
  first_name         text NOT NULL,
  last_name          text,
  full_name          text GENERATED ALWAYS AS (first_name || COALESCE(' ' || last_name, '')) STORED,
  gender             text NOT NULL CHECK (gender IN ('male','female','other')),
  date_of_birth      date NOT NULL,
  admission_date     date NOT NULL,
  blood_group        text CHECK (blood_group IS NULL OR blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
  address            text,
  previous_school    text,
  medical_notes_enc  text,                          -- AES-256-GCM, per-tenant key
  photo_key          text,
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','graduated','withdrawn')),
  status_reason      text,
  status_changed_at  timestamptz,
  custom_fields      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by         uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (date_of_birth < admission_date),
  UNIQUE (school_id, student_code),
  UNIQUE (school_id, admission_no),
  UNIQUE (school_id, id),
  FOREIGN KEY (school_id, campus_id) REFERENCES campuses(school_id, id) ON DELETE RESTRICT
);
CREATE TRIGGER students_touch BEFORE UPDATE ON students FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX students_school_status_idx ON students (school_id, status);
CREATE INDEX students_name_trgm ON students USING gin (lower(full_name) gin_trgm_ops);
CREATE INDEX students_code_trgm ON students USING gin (lower(student_code) gin_trgm_ops);
CREATE INDEX students_admno_trgm ON students USING gin (lower(admission_no) gin_trgm_ops);

CREATE TABLE guardians (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name         text NOT NULL,
  phone        text NOT NULL,
  alt_phone    text,
  email        citext,
  cnic_enc     text,                                -- encrypted
  cnic_last4   text,                                -- for display / matching
  occupation   text,
  address      text,
  user_id      uuid,                                -- future parent portal login
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, id)
);
CREATE TRIGGER guardians_touch BEFORE UPDATE ON guardians FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX guardians_phone_idx ON guardians (school_id, phone);

CREATE TABLE student_guardians (
  school_id             uuid NOT NULL,
  student_id            uuid NOT NULL,
  guardian_id           uuid NOT NULL,
  relationship          text NOT NULL CHECK (relationship IN ('father','mother','guardian','grandparent','sibling','other')),
  is_primary            boolean NOT NULL DEFAULT false,
  is_emergency_contact  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (student_id, guardian_id),
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, guardian_id) REFERENCES guardians(school_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX student_guardians_one_primary ON student_guardians (student_id) WHERE is_primary;
CREATE INDEX student_guardians_guardian_idx ON student_guardians (guardian_id);

CREATE TABLE enrollments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         uuid NOT NULL,
  student_id        uuid NOT NULL,
  academic_year_id  uuid NOT NULL,
  class_id          uuid NOT NULL,
  section_id        uuid NOT NULL,
  roll_no           text,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','promoted','repeated','transferred','left','graduated')),
  start_date        date NOT NULL,
  end_date          date,
  created_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, academic_year_id) REFERENCES academic_years(school_id, id),
  FOREIGN KEY (school_id, class_id) REFERENCES classes(school_id, id),
  FOREIGN KEY (school_id, section_id) REFERENCES sections(school_id, id)
);
CREATE UNIQUE INDEX enrollments_one_active ON enrollments (student_id) WHERE status = 'active';
CREATE UNIQUE INDEX enrollments_roll_unique ON enrollments (section_id, academic_year_id, roll_no)
  WHERE status = 'active' AND roll_no IS NOT NULL;
CREATE INDEX enrollments_section_idx ON enrollments (school_id, section_id, status);

CREATE TABLE student_status_history (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       uuid NOT NULL,
  student_id      uuid NOT NULL,
  from_status     text,
  to_status       text NOT NULL,
  reason          text NOT NULL,
  effective_date  date NOT NULL,
  changed_by      uuid,
  at              timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE CASCADE
);

CREATE TABLE student_notes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL,
  student_id  uuid NOT NULL,
  type        text NOT NULL CHECK (type IN ('general','discipline','medical','achievement')),
  body        text NOT NULL,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE CASCADE
);

CREATE TABLE documents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  owner_type   text NOT NULL CHECK (owner_type IN ('student','staff','school')),
  owner_id     uuid NOT NULL,
  kind         text NOT NULL,
  file_name    text NOT NULL,
  storage_key  text NOT NULL,
  mime         text NOT NULL,
  size_bytes   integer NOT NULL CHECK (size_bytes > 0),
  uploaded_by  uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);
CREATE INDEX documents_owner_idx ON documents (school_id, owner_type, owner_id) WHERE deleted_at IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['academic_years','classes','sections','teacher_assignments','students','guardians',
                           'student_guardians','enrollments','student_status_history','student_notes','documents']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school()) WITH CHECK (school_id = app_current_school())', t);
  END LOOP;
END $$;
