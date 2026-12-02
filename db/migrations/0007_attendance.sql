-- 0007 Daily attendance for students (per section) and staff, plus school holidays.

CREATE TABLE attendance_sessions (
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  section_id  uuid NOT NULL,
  date        date NOT NULL,
  marked_by   uuid,
  marked_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (section_id, date),
  FOREIGN KEY (school_id, section_id) REFERENCES sections(school_id, id) ON DELETE CASCADE
);
CREATE INDEX attendance_sessions_date_idx ON attendance_sessions (school_id, date);

CREATE TABLE student_attendance (
  school_id   uuid NOT NULL,
  student_id  uuid NOT NULL,
  section_id  uuid NOT NULL,
  date        date NOT NULL,
  status      text NOT NULL CHECK (status IN ('present','absent','late','leave')),
  note        text,
  marked_by   uuid,
  marked_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, date),
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, section_id) REFERENCES sections(school_id, id) ON DELETE CASCADE
);
CREATE INDEX student_attendance_section_idx ON student_attendance (section_id, date);
CREATE INDEX student_attendance_school_date_idx ON student_attendance (school_id, date);

CREATE TABLE staff_attendance (
  school_id   uuid NOT NULL,
  staff_id    uuid NOT NULL,
  date        date NOT NULL,
  status      text NOT NULL CHECK (status IN ('present','absent','late','leave','half_day')),
  note        text,
  marked_by   uuid,
  marked_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (staff_id, date),
  FOREIGN KEY (school_id, staff_id) REFERENCES staff(school_id, id) ON DELETE CASCADE
);
CREATE INDEX staff_attendance_school_date_idx ON staff_attendance (school_id, date);

CREATE TABLE holidays (
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  date        date NOT NULL,
  name        text NOT NULL,
  PRIMARY KEY (school_id, date)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_sessions','student_attendance','staff_attendance','holidays']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school()) WITH CHECK (school_id = app_current_school())', t);
  END LOOP;
END $$;
