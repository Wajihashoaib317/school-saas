-- 0003 Database-backed file storage (used when STORAGE_DRIVER=db, e.g. on hosts without a persistent disk).
CREATE TABLE file_blobs (
  key         text PRIMARY KEY,                -- always starts with "<school_id>/"
  school_id   uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  data        bytea NOT NULL,
  size_bytes  integer NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (key LIKE school_id::text || '/%')
);
ALTER TABLE file_blobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_blobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON file_blobs
  USING (school_id = app_current_school()) WITH CHECK (school_id = app_current_school());
