#!/usr/bin/env node
// This helper is mounted into the existing Node 24 application image. It never
// starts the API, workers, invitations, or notification delivery.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_ARCHIVE = 320 * 1024 * 1024;
export const LEGACY_FORMAT = 'amf-schema-backup/v1';
export const CURRICULUM_FORMAT = 'amf-schema-backup/v2';
export const CURRENT_FORMAT = 'amf-schema-backup/v3';
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_LIBRARY_BYTES = 128 * 1024 * 1024;
export const MAX_MAIL_BYTES = 128 * 1024 * 1024;
const MAX_PAYLOAD = MAX_ARCHIVE + 65540;
const CHUNK = 64 * 1024;
const MAGIC = Buffer.from('AMFBAK1\n');
const LEGACY_TABLES = {
  accounts: ['id'],
  email_suppressions: ['email'],
  entities: ['kind', 'id'],
  metadata: ['key'],
  outbox: ['id'],
  push_devices: ['token'],
  push_tickets: ['id'],
  webhook_events: ['id'],
};
const CURRICULUM_TABLES = Object.fromEntries(
  Object.entries({ ...LEGACY_TABLES, lesson_files: ['id'] }).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  ),
);
const TABLES = Object.fromEntries(
  Object.entries({
    ...CURRICULUM_TABLES,
    mail_connections: ['account_id'],
    mail_drafts: ['account_id', 'id'],
    mail_send_attempts: ['account_id', 'operation_id'],
  }).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
);
const FORMAT_TABLES = {
  [LEGACY_FORMAT]: LEGACY_TABLES,
  [CURRICULUM_FORMAT]: CURRICULUM_TABLES,
  [CURRENT_FORMAT]: TABLES,
};
const FILE_METADATA = 'id,plan_kind,plan_id,name,mime_type,size_bytes,sha256,created_at';
const FILE_COLUMNS = [
  'id',
  'plan_kind',
  'plan_id',
  'name',
  'mime_type',
  'size_bytes',
  'sha256',
  'contents',
  'created_at',
];
const MAIL_PROJECTIONS = {
  mail_connections: {
    columns: ['account_id', 'mailbox', 'version', 'payload', 'created_at', 'updated_at'],
    binary: 'payload',
  },
  mail_drafts: {
    columns: ['account_id', 'id', 'mailbox', 'version', 'payload', 'updated_at', 'operation_id'],
    binary: 'payload',
  },
  mail_send_attempts: {
    columns: [
      'account_id',
      'operation_id',
      'draft_id',
      'mailbox',
      'fingerprint',
      'status',
      'result',
      'created_at',
      'updated_at',
    ],
    binary: 'result',
  },
};

function assert(ok) {
  if (!ok) throw new Error('Recovery validation failed.');
}

// Standard Node/OpenSSL AES-256-GCM. A new 96-bit nonce is generated for every
// file. Chunked updates avoid an archive-sized intermediate cipher buffer.
// No plaintext is returned on decryption until final() authenticates it. The
// envelope stays byte-compatible with previously completed v1 backups.
export function seal(plaintext, key) {
  assert(key.length === 32 && plaintext.length <= MAX_PAYLOAD);
  const nonce = randomBytes(12);
  const header = Buffer.concat([MAGIC, nonce]);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  cipher.setAAD(header);
  const envelope = Buffer.allocUnsafe(plaintext.length + 36);
  header.copy(envelope);
  let written = header.length;
  for (let offset = 0; offset < plaintext.length; offset += CHUNK) {
    written += cipher.update(plaintext.subarray(offset, offset + CHUNK)).copy(envelope, written);
  }
  written += cipher.final().copy(envelope, written);
  assert(written === envelope.length - 16);
  cipher.getAuthTag().copy(envelope, written);
  return envelope;
}

export function unseal(envelope, key) {
  assert(key.length === 32 && envelope.length >= 36 && envelope.length <= MAX_PAYLOAD + 36);
  assert(envelope.subarray(0, 8).equals(MAGIC));
  const decipher = createDecipheriv('aes-256-gcm', key, envelope.subarray(8, 20), {
    authTagLength: 16,
  });
  decipher.setAAD(envelope.subarray(0, 20));
  decipher.setAuthTag(envelope.subarray(-16));
  const pending = Buffer.allocUnsafe(envelope.length - 36);
  try {
    let written = 0;
    for (let offset = 20; offset < envelope.length - 16; offset += CHUNK) {
      written += decipher
        .update(envelope.subarray(offset, Math.min(offset + CHUNK, envelope.length - 16)))
        .copy(pending, written);
    }
    written += decipher.final().copy(pending, written);
    assert(written === pending.length);
    return pending;
  } catch {
    pending.fill(0);
    throw new Error('Backup authentication failed.');
  }
}

async function input(limit) {
  // Allocate once: retaining chunks and then concatenating them doubles peak
  // memory for a full curriculum archive. Untouched pages are not populated.
  const bytes = Buffer.allocUnsafe(limit);
  let size = 0;
  for await (const chunk of process.stdin) {
    assert(size + chunk.length <= limit);
    chunk.copy(bytes, size);
    size += chunk.length;
  }
  return bytes.subarray(0, size);
}

export async function manifest(client, expectedRole, format = CURRENT_FORMAT) {
  assert(Object.hasOwn(FORMAT_TABLES, format));
  const expectedTables = FORMAT_TABLES[format];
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
  assert(JSON.stringify(tables.map((t) => t.name)) === JSON.stringify(Object.keys(expectedTables)));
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
  if (format !== LEGACY_FORMAT) {
    // Explicit projection must cover every metadata column. A future column
    // addition stops backup instead of silently excluding new information.
    assert(
      JSON.stringify(columns.filter((c) => c.relname === 'lesson_files').map((c) => c.attname)) ===
        JSON.stringify(FILE_COLUMNS),
    );
  }
  if (format === CURRENT_FORMAT) {
    for (const [table, projection] of Object.entries(MAIL_PROJECTIONS)) {
      assert(
        JSON.stringify(columns.filter((c) => c.relname === table).map((c) => c.attname)) ===
          JSON.stringify(projection.columns),
      );
    }
  }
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
  let mailBytes = 0;
  for (const [table, keys] of Object.entries(expectedTables)) {
    const files = table === 'lesson_files';
    const mail = MAIL_PROJECTIONS[table];
    // Do not call to_jsonb(lesson_files) then remove contents: that would first
    // materialize the whole bytea as a potentially huge hex string. PostgreSQL
    // computes the byte digest and returns only this compact typed projection.
    const projection = files
      ? `(SELECT ${FILE_METADATA}, encode(sha256(contents),'hex') AS content_sha256,
          octet_length(contents) AS content_size_bytes FROM amf.lesson_files)`
      : mail
        ? `(SELECT ${mail.columns.filter((column) => column !== mail.binary).join(',')},
            encode(sha256(${mail.binary}),'hex') AS encrypted_sha256,
            octet_length(${mail.binary}) AS encrypted_size_bytes FROM amf.${table})`
        : `amf.${table}`;
    const size = (
      await client.query(`SELECT count(*) AS rows,
      coalesce(sum(octet_length(to_jsonb(t)::text)),0) AS bytes
      FROM ${
        files
          ? `(SELECT ${FILE_METADATA}, repeat('0',64) AS content_sha256,
        size_bytes AS content_size_bytes FROM amf.lesson_files)`
          : projection
      } t`)
    ).rows[0];
    totalBytes += Number(size.bytes);
    assert(Number(size.rows) <= 100000 && totalBytes <= 16 * 1024 * 1024);
    let fileBytes = 0;
    if (files) {
      const totals = (
        await client.query(`SELECT coalesce(sum(octet_length(contents)),0) AS bytes,
        coalesce(bool_and(octet_length(contents)=size_bytes AND size_bytes>0 AND size_bytes<=${MAX_FILE_BYTES}),true)
        AS valid FROM amf.lesson_files`)
      ).rows[0];
      fileBytes = Number(totals.bytes);
      assert(totals.valid && fileBytes <= MAX_LIBRARY_BYTES);
    }
    if (mail) {
      const totals = (
        await client.query(`SELECT coalesce(sum(octet_length(${mail.binary})),0) AS bytes,
          coalesce(bool_and(octet_length(${mail.binary})>0),true) AS valid FROM amf.${table}`)
      ).rows[0];
      fileBytes = Number(totals.bytes);
      mailBytes += fileBytes;
      assert(totals.valid && mailBytes <= MAX_MAIL_BYTES);
    }
    const rows = (
      await client.query(`SELECT to_jsonb(t)::text AS value${
        files ? ', sha256=content_sha256 AND size_bytes=content_size_bytes AS content_valid' : ''
      }
      FROM ${projection} t
      ORDER BY ${keys.map((k) => `"${k}" COLLATE "C"`).join(',')}`)
    ).rows;
    assert(rows.length === Number(size.rows));
    const hash = createHash('sha256');
    for (const row of rows) {
      assert(!files || row.content_valid === true);
      hash.update(row.value).update('\n');
    }
    contents.push({
      name: table,
      rows: rows.length,
      sha256: hash.digest('hex'),
      ...(files || mail ? { bytes: fileBytes } : {}),
    });
  }
  return { format, pgMajor: 17, schema, tables: contents };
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
  const format = operation === 'source' ? CURRENT_FORMAT : process.env.AMF_RECOVERY_FORMAT;
  assert(Object.hasOwn(FORMAT_TABLES, format));
  const require = createRequire('/app/package.json');
  const { Client } = require('pg');
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 10000,
    query_timeout: 300000,
    application_name: 'amf-recovery-check',
  });
  try {
    await client.connect();
    await client.query(
      "SET statement_timeout='300s'; SET idle_in_transaction_session_timeout='600s'",
    );
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot =
      operation === 'source'
        ? (await client.query('SELECT pg_export_snapshot() AS snapshot')).rows[0].snapshot
        : undefined;
    const result = await manifest(
      client,
      operation === 'source' ? 'amf_staging_runtime' : 'amf_recovery_reader',
      format,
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
  }, 660000);
  try {
    await main();
  } catch {
    process.stderr.write('AMF recovery helper failed safely.\n');
    process.exitCode = 1;
  }
  clearTimeout(deadline);
}
