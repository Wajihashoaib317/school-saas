-- 0008 Subjects, exams, marks and grading. Results are computed from marks; nothing derived is stored.

CREATE TABLE subjects (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name        text NOT NULL,
  code        text,
  sort_order  integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (school_id, name),
  UNIQUE (school_id, id)
);

CREATE TABLE class_subjects (
  school_id   uuid NOT NULL,
  class_id    uuid NOT NULL,
  subject_id  uuid NOT NULL,
  PRIMARY KEY (class_id, subject_id),
  FOREIGN KEY (school_id, class_id) REFERENCES classes(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, subject_id) REFERENCES subjects(school_id, id) ON DELETE CASCADE
);

-- Grade bands, highest first. If a school has none, the default Pakistani scale is used.
CREATE TABLE grade_bands (
  school_id    uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  grade        text NOT NULL,
  min_percent  numeric(5,2) NOT NULL CHECK (min_percent >= 0 AND min_percent <= 100),
  remark       text,
  PRIMARY KEY (school_id, grade)
);

CREATE TABLE exams (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  academic_year_id  uuid NOT NULL,
  name              text NOT NULL,
  start_date        date,
  end_date          date,
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  published_at      timestamptz,
  published_by      uuid,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  UNIQUE (school_id, academic_year_id, name),
  UNIQUE (school_id, id),
  FOREIGN KEY (school_id, academic_year_id) REFERENCES academic_years(school_id, id)
);

CREATE TABLE exam_subjects (
  school_id   uuid NOT NULL,
  exam_id     uuid NOT NULL,
  class_id    uuid NOT NULL,
  subject_id  uuid NOT NULL,
  max_marks   numeric(6,2) NOT NULL CHECK (max_marks > 0),
  pass_marks  numeric(6,2) NOT NULL CHECK (pass_marks >= 0),
  exam_date   date,
  sort_order  integer NOT NULL DEFAULT 0,
  CHECK (pass_marks <= max_marks),
  PRIMARY KEY (exam_id, class_id, subject_id),
  FOREIGN KEY (school_id, exam_id) REFERENCES exams(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, class_id) REFERENCES classes(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, subject_id) REFERENCES subjects(school_id, id)
);

CREATE TABLE marks (
  school_id   uuid NOT NULL,
  exam_id     uuid NOT NULL,
  student_id  uuid NOT NULL,
  subject_id  uuid NOT NULL,
  marks       numeric(6,2) CHECK (marks IS NULL OR marks >= 0),
  absent      boolean NOT NULL DEFAULT false,
  remarks     text,
  entered_by  uuid,
  entered_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (absent AND marks IS NOT NULL)),
  PRIMARY KEY (exam_id, student_id, subject_id),
  FOREIGN KEY (school_id, exam_id) REFERENCES exams(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, subject_id) REFERENCES subjects(school_id, id)
);
CREATE INDEX marks_student_idx ON marks (school_id, student_id);

-- Teacher's remark printed on the report card.
CREATE TABLE exam_remarks (
  school_id   uuid NOT NULL,
  exam_id     uuid NOT NULL,
  student_id  uuid NOT NULL,
  remark      text NOT NULL,
  updated_by  uuid,
  PRIMARY KEY (exam_id, student_id),
  FOREIGN KEY (school_id, exam_id) REFERENCES exams(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, student_id) REFERENCES students(school_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subjects','class_subjects','grade_bands','exams','exam_subjects','marks','exam_remarks']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_current_school()) WITH CHECK (school_id = app_current_school())', t);
  END LOOP;
END $$;
