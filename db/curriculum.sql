-- Additive private curriculum migration. Apply as the migration owner, then
-- reapply db/production-role.sql. Never expose the amf schema through the Data API.
ALTER TABLE amf.entities DROP CONSTRAINT IF EXISTS entities_kind_check;
ALTER TABLE amf.entities ADD CONSTRAINT entities_kind_check CHECK (kind IN
 ('subjects','groups','staff','students','sessions','publishedSessions','attendance',
  'leaveRequests','invoices','lessons','lessonPlans','assessments','announcements',
  'threads','pages','deliveries','audit','settings'));
CREATE TABLE IF NOT EXISTS amf.lesson_files (
 id text PRIMARY KEY,
 plan_kind text NOT NULL DEFAULT 'lessonPlans' CHECK (plan_kind='lessonPlans'),
 plan_id text NOT NULL,
 name text NOT NULL,
 mime_type text NOT NULL,
 size_bytes integer NOT NULL CHECK (size_bytes>0 AND size_bytes<=8388608),
 sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
 contents bytea NOT NULL CHECK (octet_length(contents)=size_bytes),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(plan_kind,plan_id) REFERENCES amf.entities(kind,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS amf_lesson_files_plan ON amf.lesson_files(plan_id);
ALTER TABLE amf.lesson_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON amf.lesson_files FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
  EXECUTE format('REVOKE ALL ON amf.lesson_files FROM %I',r);
 END LOOP;
END $$;
UPDATE amf.metadata SET value='2' WHERE key='schema_version';
