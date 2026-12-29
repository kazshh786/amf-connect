-- Additive staff webmail state. Credentials and compose content are encrypted
-- by the application with a separately protected runtime key. The email host
-- remains authoritative for mailbox messages and folders.
INSERT INTO amf.metadata(key,value) VALUES('mail_storage_revision','0') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS amf.mail_connections (
 account_id text PRIMARY KEY REFERENCES amf.accounts(id) ON DELETE CASCADE,
 mailbox text NOT NULL UNIQUE CHECK (mailbox=lower(mailbox)),
 version integer NOT NULL CHECK (version>0),
 payload bytea NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS amf.mail_drafts (
 account_id text NOT NULL REFERENCES amf.accounts(id) ON DELETE CASCADE,
 id text NOT NULL,
 mailbox text NOT NULL CHECK (mailbox=lower(mailbox)),
 version integer NOT NULL CHECK (version>0),
 payload bytea NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 operation_id text,
 PRIMARY KEY(account_id,id)
);
CREATE INDEX IF NOT EXISTS amf_mail_drafts_owner ON amf.mail_drafts(account_id,mailbox,updated_at);
CREATE TABLE IF NOT EXISTS amf.mail_send_attempts (
 account_id text NOT NULL REFERENCES amf.accounts(id) ON DELETE CASCADE,
 operation_id text NOT NULL,
 draft_id text NOT NULL,
 mailbox text NOT NULL CHECK (mailbox=lower(mailbox)),
 fingerprint text NOT NULL,
 status text NOT NULL CHECK (status IN ('sending','accepted','partial','rejected','unknown')),
 result bytea NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(account_id,operation_id)
);
CREATE INDEX IF NOT EXISTS amf_mail_attempts_owner ON amf.mail_send_attempts(account_id,mailbox,updated_at);
ALTER TABLE amf.mail_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE amf.mail_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE amf.mail_send_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON amf.mail_connections,amf.mail_drafts,amf.mail_send_attempts FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
  EXECUTE format('REVOKE ALL ON amf.mail_connections,amf.mail_drafts,amf.mail_send_attempts FROM %I',r);
 END LOOP;
END $$;
UPDATE amf.metadata SET value='3' WHERE key='schema_version';
