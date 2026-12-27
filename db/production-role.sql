-- Execute once as the migration owner after all migrations. AMF schema must stay
-- outside Supabase's exposed schemas. No anon/authenticated grants are needed.
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='amf_app') THEN
  CREATE ROLE amf_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
END $$;
GRANT USAGE ON SCHEMA amf TO amf_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA amf TO amf_app;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA amf TO amf_app;
DO $$ DECLARE t record; BEGIN
 FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='amf' LOOP
  EXECUTE format('ALTER TABLE amf.%I ENABLE ROW LEVEL SECURITY',t.tablename);
  IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='amf' AND tablename=t.tablename AND policyname='amf_backend') THEN
   EXECUTE format('CREATE POLICY amf_backend ON amf.%I TO amf_app USING (true) WITH CHECK (true)',t.tablename);
  END IF;
 END LOOP;
END $$;
-- Create a dedicated LOGIN role with a password using your database administrator
-- interface; grant that role membership in amf_app. Do not paste passwords into Git.
-- The API role must NOT own these tables or be a superuser. The API enforces each
-- authenticated person's authorization; direct public Data API access stays denied.
