#!/usr/bin/env node
// This helper is mounted into the existing Node 24 application image. It never
// starts the API, workers, invitations, or notification delivery.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_ARCHIVE = 32 * 1024 * 1024;
const MAX_PAYLOAD = MAX_ARCHIVE + 65540;
const MAGIC = Buffer.from('AMFBAK1\n');
const TABLES = {
  accounts: ['id'],
  email_suppressions: ['email'],
  entities: ['kind', 'id'],
  metadata: ['key'],
  outbox: ['id'],
  push_devices: ['token'],
  push_tickets: ['id'],
  webhook_events: ['id'],
};

function assert(ok) {
  if (!ok) throw new Error('Recovery validation failed.');
}

// Standard Node/OpenSSL AES-256-GCM. A new 96-bit nonce is generated for every
// file. No plaintext is returned on decryption until final() authenticates it.
export function seal(plaintext, key) {
  assert(key.length === 32 && plaintext.length <= MAX_PAYLOAD);
  const nonce = randomBytes(12);
  const header = Buffer.concat([MAGIC, nonce]);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  cipher.setAAD(header);
  return Buffer.concat([header, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

export function unseal(envelope, key) {
  assert(key.length === 32 && envelope.length >= 36 && envelope.length <= MAX_PAYLOAD + 36);
  assert(envelope.subarray(0, 8).equals(MAGIC));
  const decipher = createDecipheriv('aes-256-gcm', key, envelope.subarray(8, 20), {
    authTagLength: 16,
  });
  decipher.setAAD(envelope.subarray(0, 20));
  decipher.setAuthTag(envelope.subarray(-16));
  const pending = decipher.update(envelope.subarray(20, -16));
  try {
    return Buffer.concat([pending, decipher.final()]);
  } catch {
    pending.fill(0);
    throw new Error('Backup authentication failed.');
  }
}

async function input(limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    assert(size <= limit);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function manifest(client, expectedRole) {
  await client.query(
    "SET timezone='UTC'; SET datestyle='ISO, YMD'; SET extra_float_digits=3; SET search_path=pg_catalog,amf",
  );
  const version = (await client.query('SHOW server_version_num')).rows[0].server_version_num;
  assert(Math.floor(Number(version) / 10000) === 17 && Number(version) >= 170012);
  const role = (
    await client.query(`SELECT current_user AS name, rolsuper, rolbypassrls,
    rolcreatedb, rolcreaterole, rolreplication, rolinherit,
    pg_has_role(current_user,'amf_app','USAGE') AS member
    FROM pg_roles WHERE rolname=current_user`)
  ).rows[0];
  assert(
    role.name === expectedRole &&
      role.rolinherit &&
      role.member &&
      !role.rolsuper &&
      !role.rolbypassrls &&
      !role.rolcreatedb &&
      !role.rolcreaterole &&
      !role.rolreplication,
  );
  const tables = (
    await client.query(`SELECT c.relname AS name, c.relrowsecurity AS rls,
    c.relforcerowsecurity AS forced, has_table_privilege(c.oid,'SELECT') AS readable,
    row_security_active(c.oid) AS active, pg_has_role(current_user,c.relowner,'USAGE') AS owner
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='amf' AND c.relkind='r' ORDER BY c.relname COLLATE "C"`)
  ).rows;
  assert(JSON.stringify(tables.map((t) => t.name)) === JSON.stringify(Object.keys(TABLES)));
  assert(tables.every((t) => t.rls && t.readable && t.active && !t.owner));
  const unexpected = (
    await client.query(`SELECT
    (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='amf' AND c.relkind NOT IN ('r','i')) +
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='amf') +
    (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='amf' AND NOT t.tgisinternal) +
    (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
      WHERE n.nspname='amf' AND t.typrelid=0 AND t.typelem=0) +
    (SELECT count(*) FROM pg_constraint x JOIN pg_class c ON c.oid=x.conrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_class f ON f.oid=x.confrelid
      WHERE n.nspname='amf' AND f.relnamespace <> n.oid) +
    (SELECT count(*) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_type t ON t.oid=a.atttypid
      WHERE n.nspname='amf' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
      AND t.typnamespace <> 'pg_catalog'::regnamespace) AS total`)
  ).rows[0].total;
  assert(Number(unexpected) === 0);
  const policies = (
    await client.query(`SELECT tablename,policyname,permissive,roles::text[] AS roles,cmd,qual,with_check
    FROM pg_policies WHERE schemaname='amf' ORDER BY tablename COLLATE "C",policyname COLLATE "C"`)
  ).rows;
  assert(
    policies.length === tables.length &&
      policies.every(
        (p, i) =>
          p.tablename === tables[i].name &&
          p.policyname === 'amf_backend' &&
          p.permissive === 'PERMISSIVE' &&
          p.cmd === 'ALL' &&
          JSON.stringify(p.roles) === '["amf_app"]' &&
          p.qual === 'true' &&
          p.with_check === 'true',
      ),
  );
  const columns = (
    await client.query(`SELECT c.relname,a.attname,a.attnum,
    format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull,a.attidentity,a.attgenerated,
    pg_get_expr(d.adbin,d.adrelid) AS default_expr
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid
    LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
    WHERE n.nspname='amf' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
    ORDER BY c.relname COLLATE "C",a.attnum`)
  ).rows;
  const constraints = (
    await client.query(`SELECT c.relname,x.conname,x.contype,
    pg_get_constraintdef(x.oid,true) AS definition
    FROM pg_constraint x JOIN pg_class c ON c.oid=x.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='amf' ORDER BY c.relname COLLATE "C",x.conname COLLATE "C"`)
  ).rows;
  const indexes = (
    await client.query(`SELECT tablename,indexname,indexdef FROM pg_indexes
    WHERE schemaname='amf' ORDER BY tablename COLLATE "C",indexname COLLATE "C"`)
  ).rows;
  const schema = createHash('sha256')
    .update(
      JSON.stringify({
        tables: tables.map(({ name, rls, forced }) => ({ name, rls, forced })),
        columns,
        constraints,
        indexes,
        policies,
      }),
    )
    .digest('hex');
  const contents = [];
  let totalBytes = 0;
  for (const [table, keys] of Object.entries(TABLES)) {
    const size = (
      await client.query(`SELECT count(*) AS rows,
      coalesce(sum(octet_length(to_jsonb(t)::text)),0) AS bytes FROM amf.${table} t`)
    ).rows[0];
    totalBytes += Number(size.bytes);
    assert(Number(size.rows) <= 100000 && totalBytes <= 16 * 1024 * 1024);
    const rows = (
      await client.query(`SELECT to_jsonb(t)::text AS value FROM amf.${table} t
      ORDER BY ${keys.map((k) => `"${k}" COLLATE "C"`).join(',')}`)
    ).rows;
    const hash = createHash('sha256');
    for (const row of rows) hash.update(row.value).update('\n');
    contents.push({ name: table, rows: rows.length, sha256: hash.digest('hex') });
  }
  return { format: 'amf-schema-backup/v1', pgMajor: 17, schema, tables: contents };
}

async function main() {
  assert(Number(process.versions.node.split('.')[0]) === 24);
  const operation = process.argv[2];
  if (operation === 'encrypt' || operation === 'decrypt') {
    const stat = lstatSync('/run/amf-recovery/key');
    assert(
      stat.isFile() &&
        !stat.isSymbolicLink() &&
        stat.nlink === 1 &&
        (stat.mode & 0o7777) === 0o600 &&
        stat.uid === process.geteuid(),
    );
    const key = readFileSync('/run/amf-recovery/key');
    const bytes = await input(MAX_PAYLOAD + 36);
    const result = operation === 'encrypt' ? seal(bytes, key) : unseal(bytes, key);
    key.fill(0);
    process.stdout.write(result);
    return;
  }
  assert(operation === 'source' || operation === 'verify');
  const require = createRequire('/app/package.json');
  const { Client } = require('pg');
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 10000,
    query_timeout: 90000,
    application_name: 'amf-recovery-check',
  });
  try {
    await client.connect();
    await client.query(
      "SET statement_timeout='90s'; SET idle_in_transaction_session_timeout='150s'",
    );
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot =
      operation === 'source'
        ? (await client.query('SELECT pg_export_snapshot() AS snapshot')).rows[0].snapshot
        : undefined;
    const result = await manifest(
      client,
      operation === 'source' ? 'amf_staging_runtime' : 'amf_recovery_reader',
    );
    process.stdout.write(JSON.stringify({ snapshot, manifest: result }) + '\n');
    // Keep the read-only snapshot alive while pg_dump imports it on its own
    // connection. The host closes stdin on success, failure, or cancellation.
    if (operation === 'source') await input(16);
    await client.query('ROLLBACK');
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const deadline = setTimeout(() => {
    process.stderr.write('Recovery helper timed out.\n');
    process.exit(1);
  }, 180000);
  try {
    await main();
  } catch {
    process.stderr.write('AMF recovery helper failed safely.\n');
    process.exitCode = 1;
  }
  clearTimeout(deadline);
}
