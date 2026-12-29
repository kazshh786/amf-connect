#!/usr/bin/env bash
set -euo pipefail

# Disposable local fixtures only: no .env, AMF credentials or external Auth calls.
smoke_image="${1:-amf-connect:ci}"
smoke_prefix="amf-smoke-${GITHUB_RUN_ID:-local}-$$"
smoke_network="${smoke_prefix}-network"
smoke_database="${smoke_prefix}-postgres"
smoke_migration="${smoke_prefix}-migration"
smoke_api="${smoke_prefix}-api"

cleanup() {
  smoke_exit=$?
  trap - EXIT INT TERM
  if (( smoke_exit != 0 )); then
    docker logs "$smoke_api" 2>/dev/null || true
    docker logs "$smoke_database" 2>/dev/null || true
  fi
  docker rm --force --volumes "$smoke_api" "$smoke_migration" "$smoke_database" >/dev/null 2>&1 || true
  docker network rm "$smoke_network" >/dev/null 2>&1 || true
  exit "$smoke_exit"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker network create "$smoke_network" >/dev/null
docker run --detach --name "$smoke_database" --network "$smoke_network" --network-alias db \
  --env POSTGRES_DB=amf_smoke --env POSTGRES_USER=amf_ci_owner \
  --env POSTGRES_PASSWORD=ci-owner-only \
  postgres:17-bookworm >/dev/null

smoke_database_ready=false
for smoke_attempt in {1..60}; do
  # TCP avoids treating PostgreSQL's temporary initdb socket as the final server.
  if docker exec "$smoke_database" pg_isready --host=127.0.0.1 --username=amf_ci_owner --dbname=amf_smoke >/dev/null 2>&1; then
    smoke_database_ready=true
    break
  fi
  sleep 1
done
if [[ "$smoke_database_ready" != true ]]; then
  echo 'Disposable PostgreSQL did not become ready.' >&2
  exit 1
fi

# Exercise the image's real migration entry point, including notification DDL
# and the final private-schema revokes/grants. This owner login is never used by the API.
docker run --rm --name "$smoke_migration" --network "$smoke_network" \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --env AMF_MIGRATION_DATABASE_URL=postgresql://amf_ci_owner:ci-owner-only@db:5432/amf_smoke \
  "$smoke_image" node --import tsx scripts/migrate.ts --apply

docker exec --interactive "$smoke_database" psql --no-psqlrc --quiet \
  --username=amf_ci_owner --dbname=amf_smoke --set=ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE amf_ci_runtime LOGIN PASSWORD 'ci-runtime-only'
  INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT amf_app TO amf_ci_runtime;
SQL

docker run --detach --name "$smoke_api" --network "$smoke_network" \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --publish 127.0.0.1::5100 \
  --env NODE_ENV=production --env AMF_DEMO_MODE=false --env HOST=0.0.0.0 --env PORT=5100 \
  --env DATABASE_URL=postgresql://amf_ci_runtime:ci-runtime-only@db:5432/amf_smoke \
  --env SUPABASE_URL=https://auth.amf-smoke.invalid \
  --env SUPABASE_PUBLISHABLE_KEY=sb_publishable_ci_placeholder \
  --env APP_ORIGIN=https://amf-smoke.invalid \
  --env ALLOW_LIVE_DELIVERY=false --env ALLOW_ACCOUNT_INVITES=false --env REQUIRE_ADMIN_MFA=true \
  "$smoke_image" >/dev/null

smoke_binding="$(docker port "$smoke_api" 5100/tcp)"
[[ "$smoke_binding" == 127.0.0.1:* ]] || { echo 'API port is not loopback-only.' >&2; exit 1; }
smoke_url="http://${smoke_binding}"
smoke_ready_status=''
for smoke_attempt in {1..60}; do
  smoke_ready_status="$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 2 "$smoke_url/health/ready" || true)"
  [[ "$smoke_ready_status" == 200 ]] && break
  [[ "$(docker inspect --format '{{.State.Running}}' "$smoke_api")" == true ]] || break
  sleep 1
done
[[ "$smoke_ready_status" == 200 ]] || { echo 'Production readiness check failed.' >&2; exit 1; }
smoke_unauth_status="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' --max-time 5 "$smoke_url/v1/bootstrap")"
[[ "$smoke_unauth_status" == 401 ]] || { echo 'Unauthenticated bootstrap did not return 401.' >&2; exit 1; }
smoke_mail_unauth_status="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' --max-time 5 "$smoke_url/v1/mail/status")"
[[ "$smoke_mail_unauth_status" == 401 ]] || { echo 'Unauthenticated mailbox access did not return 401.' >&2; exit 1; }

# Use the running API container's actual DATABASE_URL, not the migration owner.
docker exec --interactive "$smoke_api" node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {createHash, createCipheriv, randomBytes} from 'node:crypto';
import pg from 'pg';
const client = new pg.Client({connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000});
let transactionOpen = false;
try {
  await client.connect();
  const {rows: [role]} = await client.query(`
    SELECT current_user AS name, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication,
      pg_has_role(current_user,'amf_app','USAGE') AS inherits_server_access
    FROM pg_roles WHERE rolname=current_user
  `);
  assert.equal(role.name, 'amf_ci_runtime');
  for (const field of ['rolsuper','rolbypassrls','rolcreatedb','rolcreaterole','rolreplication']) assert.equal(role[field], false);
  assert.equal(role.inherits_server_access, true);
  const {rows: [ownership]} = await client.query(`
    SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='amf' AND nspowner=current_user::regrole) AS owns_schema,
      EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='amf' AND c.relowner=current_user::regrole) AS owns_object
  `);
  assert.deepEqual(ownership, {owns_schema:false, owns_object:false});
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  transactionOpen = true;
  const {rows: [before]} = await client.query("SELECT value FROM amf.metadata WHERE key='revision' FOR UPDATE");
  assert.ok(before);
  assert.equal((await client.query("UPDATE amf.metadata SET value=(value::bigint+1)::text WHERE key='revision'")).rowCount, 1);
  const probeId = 'container-smoke-probe';
  assert.equal((await client.query("INSERT INTO amf.entities(kind,id,payload) VALUES('audit',$1,$2::jsonb)", [probeId, JSON.stringify({id:probeId,action:'runtime.probe'})])).rowCount, 1);
  assert.equal((await client.query("UPDATE amf.entities SET payload=payload || '{\"checked\":true}'::jsonb WHERE kind='audit' AND id=$1", [probeId])).rowCount, 1);
  assert.equal((await client.query("DELETE FROM amf.entities WHERE kind='audit' AND id=$1", [probeId])).rowCount, 1);
  // The private attachment table uses the same non-owner runtime role. Exercise
  // binary parameters, checksum reads, updates, deletes and parent cascade in
  // this disposable transaction; no probe bytes survive the rollback.
  const planId = 'container-smoke-plan';
  const fileId = 'container-smoke-file';
  const content = Buffer.from('Private lesson resource\n', 'utf8');
  const digest = createHash('sha256').update(content).digest('hex');
  assert.equal((await client.query("INSERT INTO amf.entities(kind,id,payload) VALUES('lessonPlans',$1,$2::jsonb)", [planId, JSON.stringify({id:planId})])).rowCount, 1);
  const addFile = () => client.query('INSERT INTO amf.lesson_files(id,plan_id,name,mime_type,size_bytes,sha256,contents) VALUES($1,$2,$3,$4,$5,$6,$7)', [fileId,planId,'resource.txt','text/plain',content.length,digest,content]);
  assert.equal((await addFile()).rowCount, 1);
  const {rows:[file]} = await client.query("SELECT contents,sha256,encode(sha256(contents),'hex') AS actual_hash,octet_length(contents) AS actual_size FROM amf.lesson_files WHERE id=$1", [fileId]);
  assert.ok(Buffer.from(file.contents).equals(content));
  assert.equal(file.sha256, digest);
  assert.equal(file.actual_hash, digest);
  assert.equal(file.actual_size, content.length);
  assert.equal((await client.query("UPDATE amf.lesson_files SET name='updated-resource.txt' WHERE id=$1", [fileId])).rowCount, 1);
  assert.equal((await client.query('DELETE FROM amf.lesson_files WHERE id=$1', [fileId])).rowCount, 1);
  assert.equal((await addFile()).rowCount, 1);
  assert.equal((await client.query("DELETE FROM amf.entities WHERE kind='lessonPlans' AND id=$1", [planId])).rowCount, 1);
  assert.equal((await client.query('SELECT id FROM amf.lesson_files WHERE id=$1', [fileId])).rowCount, 0);
  // All mailbox state uses the same restricted runtime and remains private.
  // These are synthetic encrypted bytes; no mailbox connection or SMTP request
  // is made. Exercise binary CRUD and rollback for each newly migrated table.
  const mailOwner = 'container-smoke-mail-owner';
  const mailAddress = 'smoke@almahdifoundation.co.uk';
  const draftId = 'container-smoke-mail-draft';
  const operationId = 'container-smoke-mail-operation';
  const fixtureKey = randomBytes(32);
  const encrypted = (label) => {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', fixtureKey, nonce);
    cipher.setAAD(Buffer.from('synthetic-container-smoke'));
    const bytes = Buffer.concat([cipher.update(JSON.stringify({label}), 'utf8'), cipher.final()]);
    return Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), bytes]);
  };
  const connectionBytes = encrypted('connection');
  const draftBytes = encrypted('draft');
  const attemptBytes = encrypted('attempt');
  const changedBytes = encrypted('updated');
  assert.equal((await client.query('INSERT INTO amf.accounts(id,active,payload) VALUES($1,false,$2::jsonb)', [mailOwner, JSON.stringify({id:mailOwner})])).rowCount, 1);
  const addMail = async () => {
    assert.equal((await client.query('INSERT INTO amf.mail_connections(account_id,mailbox,version,payload) VALUES($1,$2,1,$3)', [mailOwner, mailAddress, connectionBytes])).rowCount, 1);
    assert.equal((await client.query('INSERT INTO amf.mail_drafts(account_id,id,mailbox,version,payload) VALUES($1,$2,$3,1,$4)', [mailOwner,draftId,mailAddress,draftBytes])).rowCount, 1);
    assert.equal((await client.query('INSERT INTO amf.mail_send_attempts(account_id,operation_id,draft_id,mailbox,fingerprint,status,result) VALUES($1,$2,$3,$4,$5,$6,$7)', [mailOwner,operationId,draftId,mailAddress,createHash('sha256').update(draftBytes).digest('hex'),'sending',attemptBytes])).rowCount, 1);
  };
  await addMail();
  const mailTables = [['mail_connections','payload',connectionBytes],['mail_drafts','payload',draftBytes],['mail_send_attempts','result',attemptBytes]];
  for (const [table,column,expected] of mailTables) {
    const metadata = (await client.query('SELECT relrowsecurity FROM pg_class WHERE oid=$1::regclass', ['amf.'+table])).rows[0];
    assert.equal(metadata.relrowsecurity, true);
    const actual = (await client.query(`SELECT ${column} AS bytes FROM amf.${table} WHERE account_id=$1`, [mailOwner])).rows[0];
    assert.ok(Buffer.from(actual.bytes).equals(expected));
    assert.equal((await client.query(`UPDATE amf.${table} SET ${column}=$2 WHERE account_id=$1`, [mailOwner,changedBytes])).rowCount, 1);
    assert.ok(Buffer.from((await client.query(`SELECT ${column} AS bytes FROM amf.${table} WHERE account_id=$1`, [mailOwner])).rows[0].bytes).equals(changedBytes));
    assert.equal((await client.query(`DELETE FROM amf.${table} WHERE account_id=$1`, [mailOwner])).rowCount, 1);
  }
  await addMail();
  await client.query('ROLLBACK');
  transactionOpen = false;
  assert.equal((await client.query("SELECT value FROM amf.metadata WHERE key='revision'")).rows[0].value, before.value);
  assert.equal((await client.query("SELECT id FROM amf.entities WHERE kind='audit' AND id=$1", [probeId])).rowCount, 0);
  assert.equal((await client.query("SELECT id FROM amf.entities WHERE kind='lessonPlans' AND id=$1", [planId])).rowCount, 0);
  assert.equal((await client.query('SELECT id FROM amf.lesson_files WHERE id=$1', [fileId])).rowCount, 0);
  assert.equal((await client.query('SELECT id FROM amf.accounts WHERE id=$1', [mailOwner])).rowCount, 0);
  for (const [table] of mailTables) assert.equal((await client.query(`SELECT account_id FROM amf.${table} WHERE account_id=$1`, [mailOwner])).rowCount, 0);
  console.log('Production HTTP checks, non-owner PostgreSQL role, curriculum binary CRUD and private mailbox CRUD/rollback probes passed.');
} finally {
  if (transactionOpen) await client.query('ROLLBACK').catch(() => {});
  await client.end();
}
JS
