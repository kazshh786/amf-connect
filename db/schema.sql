-- AMF private API persistence. Compatible with PostgreSQL and local PGlite.
-- Apply using the migration owner, never a browser credential.
CREATE SCHEMA IF NOT EXISTS amf;
REVOKE ALL ON SCHEMA amf FROM PUBLIC;
CREATE TABLE IF NOT EXISTS amf.metadata (
 key text PRIMARY KEY,
 value text NOT NULL
);
INSERT INTO amf.metadata(key,value) VALUES ('revision','0'),('schema_version','1') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS amf.accounts (
 id text PRIMARY KEY,
 auth_subject text UNIQUE,
 active boolean NOT NULL DEFAULT false,
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND payload->>'id'=id)
);
CREATE TABLE IF NOT EXISTS amf.entities (
 kind text NOT NULL,
 id text NOT NULL,
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 PRIMARY KEY (kind,id),
 CHECK (kind IN ('subjects','groups','staff','students','sessions','publishedSessions','attendance','leaveRequests','invoices','lessons','assessments','announcements','threads','pages','deliveries','audit','settings'))
);
CREATE INDEX IF NOT EXISTS amf_entities_payload ON amf.entities USING gin(payload jsonb_path_ops);
CREATE TABLE IF NOT EXISTS amf.outbox (
 id text PRIMARY KEY,
 recipient_id text NOT NULL REFERENCES amf.accounts(id),
 channel text NOT NULL CHECK(channel IN ('email','push','inapp')),
 subject text NOT NULL,
 body text NOT NULL,
 dedupe_key text NOT NULL UNIQUE,
 status text NOT NULL CHECK(status IN ('queued','processing','sending','sent','delivered','bounced','complained','failed','suppressed','preview')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 available_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL,
 provider_id text,
 last_error text,
 recipient_address text,
 locked_at timestamptz,
 sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS amf_outbox_pending ON amf.outbox(status,available_at);
CREATE INDEX IF NOT EXISTS amf_outbox_recipient ON amf.outbox(recipient_id);
CREATE TABLE IF NOT EXISTS amf.push_devices (
 token text PRIMARY KEY,
 account_id text NOT NULL REFERENCES amf.accounts(id) ON DELETE CASCADE,
 platform text NOT NULL CHECK(platform IN ('ios','android')),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS amf_push_devices_account ON amf.push_devices(account_id);
ALTER TABLE amf.metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE amf.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE amf.entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE amf.outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE amf.push_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA amf FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
  EXECUTE format('REVOKE ALL ON SCHEMA amf FROM %I',r);
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA amf FROM %I',r);
 END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS amf.email_suppressions(email text PRIMARY KEY,reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS amf.webhook_events(id text PRIMARY KEY,created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE amf.email_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE amf.webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON amf.email_suppressions,amf.webhook_events FROM PUBLIC;
