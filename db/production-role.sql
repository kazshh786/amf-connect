-- Reapply as the migration owner after ALL table creation, including notification DDL.
-- db:migrate runs this final step automatically. Keep amf outside exposed schemas.
-- One DO statement keeps the privilege change atomic and works with PGlite query().
DO $amf_privileges$
DECLARE r text; t record;
BEGIN
 REVOKE ALL ON SCHEMA amf FROM PUBLIC;
 REVOKE ALL ON ALL TABLES IN SCHEMA amf FROM PUBLIC;
 REVOKE ALL ON ALL SEQUENCES IN SCHEMA amf FROM PUBLIC;
 -- Hosted defaults can grant privileges when later tables are created. Revoke
 -- those explicit grants too; BYPASSRLS never replaces schema/table privileges.
 -- The role-existence check keeps local databases without Supabase roles valid.
 FOR r IN SELECT rolname FROM pg_roles
          WHERE rolname IN ('anon','authenticated','service_role') LOOP
  EXECUTE format('REVOKE ALL ON SCHEMA amf FROM %I',r);
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA amf FROM %I',r);
  EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA amf FROM %I',r);
 END LOOP;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='amf_app') THEN
  CREATE ROLE amf_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
 GRANT USAGE ON SCHEMA amf TO amf_app;
 GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA amf TO amf_app;
 GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA amf TO amf_app;
 FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='amf' LOOP
  EXECUTE format('ALTER TABLE amf.%I ENABLE ROW LEVEL SECURITY',t.tablename);
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='amf' AND tablename=t.tablename AND policyname='amf_backend') THEN
   EXECUTE format('CREATE POLICY amf_backend ON amf.%I TO amf_app USING (true) WITH CHECK (true)',t.tablename);
  END IF;
 END LOOP;
END
$amf_privileges$;
-- Create a dedicated LOGIN role with a password using your database administrator
-- interface; grant that role membership in amf_app. Do not paste passwords into Git.
-- The API role must NOT own these tables or be a superuser. The API enforces each
-- authenticated person's authorization; direct public Data API access stays denied.
