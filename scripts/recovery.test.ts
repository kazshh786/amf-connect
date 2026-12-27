import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import {
  seal,
  unseal,
  manifest,
  CURRENT_FORMAT,
  LEGACY_FORMAT,
  MAX_FILE_BYTES,
} from '../deploy/staging/recovery-helper.mjs';
import { Store, type Query } from '../apps/api/src/store.js';
import { ensureNotificationSchema } from '../packages/notifications/src/index.js';

test('manifest rejects servers older than PostgreSQL 17.12 and other major versions', async () => {
  for (const version of ['160012', '170010', '170011', '180000']) {
    const queries: string[] = [];
    const client = {
      query: async (sql: string) => {
        queries.push(sql);
        return { rows: sql === 'SHOW server_version_num' ? [{ server_version_num: version }] : [] };
      },
    };
    await assert.rejects(() => manifest(client, 'amf_staging_runtime'));
    assert.equal(queries.length, 2);
    assert.equal(queries[1], 'SHOW server_version_num');
  }
});

test('backup encryption authenticates every envelope component and uses fresh nonces', () => {
  const key = randomBytes(32);
  const body = Buffer.from('PGDMP synthetic archive: Urdu اردو and Arabic العربية\n');
  const first = seal(body, key);
  const second = seal(body, key);
  assert.notDeepEqual(first, second);
  assert.deepEqual(unseal(first, key), body);
  assert.deepEqual(unseal(second, key), body);
  for (const offset of [0, 8, 20, first.length - 1]) {
    const damaged = Buffer.from(first);
    damaged[offset] ^= 1;
    assert.throws(() => unseal(damaged, key));
  }
  for (const size of [0, 8, 20, first.length - 1]) {
    assert.throws(() => unseal(first.subarray(0, size), key));
  }
  assert.throws(() => unseal(first, randomBytes(32)));
});

test('chunked encryption interoperates with the original envelope and handles larger archives', () => {
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const header = Buffer.concat([Buffer.from('AMFBAK1\n'), nonce]);
  const original = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  original.setAAD(header);
  const legacyBytes = randomBytes(100003);
  const legacyEnvelope = Buffer.concat([
    header,
    original.update(legacyBytes),
    original.final(),
    original.getAuthTag(),
  ]);
  assert.deepEqual(unseal(legacyEnvelope, key), legacyBytes);

  // Larger than the old 32 MiB archive ceiling, with an incomplete final chunk.
  const larger = Buffer.alloc(33 * 1024 * 1024 + 7, 0xa7);
  const current = seal(larger, key);
  const reader = createDecipheriv('aes-256-gcm', key, current.subarray(8, 20), {
    authTagLength: 16,
  });
  reader.setAAD(current.subarray(0, 20));
  reader.setAuthTag(current.subarray(-16));
  assert.deepEqual(
    Buffer.concat([reader.update(current.subarray(20, -16)), reader.final()]),
    larger,
  );
  assert.deepEqual(unseal(current, key), larger);
});

test('failed authentication emits no decrypted bytes', () => {
  const key = randomBytes(32);
  const damaged = seal(Buffer.from('synthetic private records'), key);
  damaged[damaged.length - 1] ^= 1;
  const helper = new URL('../deploy/staging/recovery-helper.mjs', import.meta.url).href;
  const script = `import { readFileSync } from 'node:fs';
    import { unseal } from ${JSON.stringify(helper)};
    const { key, body } = JSON.parse(readFileSync(0, 'utf8'));
    try { process.stdout.write(unseal(Buffer.from(body,'base64'),Buffer.from(key,'base64'))); }
    catch { process.exitCode=1; }`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    input: JSON.stringify({ key: key.toString('base64'), body: damaged.toString('base64') }),
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout.length, 0);
  assert.equal(result.stderr.length, 0);
});

test('manifest checks inherited RLS access and detects content, policy, and schema changes', async () => {
  const store = await new Store({ databasePath: 'memory://', demo: false }).init();
  try {
    await ensureNotificationSchema(store);
    await store.query(
      await readFile(new URL('../db/production-role.sql', import.meta.url), 'utf8'),
    );
    await store.query(
      'CREATE ROLE amf_staging_runtime LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION',
    );
    await store.query('GRANT amf_app TO amf_staging_runtime');
    await store.query(
      "INSERT INTO amf.email_suppressions(email,reason) VALUES ('synthetic@example.invalid','test')",
    );
    const get = () =>
      store.transaction(async (q: Query) => {
        await q('SET LOCAL ROLE amf_staging_runtime');
        // PGlite currently embeds a newer PostgreSQL engine. These fixture checks
        // exercise catalogue/RLS/hash logic; the actual PG17 gate is the separate
        // Docker restore rehearsal, never claimed by this synthetic test.
        const client = {
          query: async (sql: string) => {
            if (sql === 'SHOW server_version_num')
              return { rows: [{ server_version_num: '170012' }] };
            if (sql.startsWith('SET timezone=')) {
              for (const setting of sql.split(';')) await q(setting);
              return { rows: [] };
            }
            return q(sql);
          },
        };
        return manifest(client, 'amf_staging_runtime');
      });
    const first = await get();
    assert.equal(first.format, CURRENT_FORMAT);
    assert.equal(first.tables.length, 9);
    assert.deepEqual(await get(), first);
    await store.query(
      "UPDATE amf.email_suppressions SET reason='changed' WHERE email='synthetic@example.invalid'",
    );
    const changed = await get();
    assert.equal(changed.schema, first.schema);
    assert.notDeepEqual(changed.tables, first.tables);
    await store.query('ALTER POLICY amf_backend ON amf.accounts USING (false)');
    await assert.rejects(get);
    await store.query('ALTER POLICY amf_backend ON amf.accounts USING (true)');
    await store.query('CREATE TABLE amf.unexpected(id text PRIMARY KEY)');
    await assert.rejects(get);
  } finally {
    await store.close();
  }
});

async function fixture(format: string) {
  const db = new PGlite();
  await db.waitReady;
  // Explicit schema construction keeps the old eight-table fixture independent
  // of Store.init(), which now automatically installs the curriculum migration.
  await db.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.exec(`ALTER TABLE amf.webhook_events ADD COLUMN payload jsonb;
    ALTER TABLE amf.webhook_events ADD COLUMN processed_at timestamptz;
    CREATE TABLE amf.push_tickets(id text PRIMARY KEY, notification_id text NOT NULL, token text NOT NULL,
      ticket_id text, status text NOT NULL DEFAULT 'accepted', error text, checked_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(notification_id,token));
    ALTER TABLE amf.push_tickets ADD COLUMN registration_updated_at timestamptz;`);
  if (format === CURRENT_FORMAT) {
    await db.exec(await readFile(new URL('../db/curriculum.sql', import.meta.url), 'utf8'));
  }
  await db.exec(await readFile(new URL('../db/production-role.sql', import.meta.url), 'utf8'));
  await db.exec(`CREATE ROLE amf_staging_runtime LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
    CREATE ROLE amf_recovery_reader LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
    GRANT amf_app TO amf_staging_runtime,amf_recovery_reader;`);
  return db;
}

async function fixtureManifest(
  db: PGlite,
  role: 'amf_staging_runtime' | 'amf_recovery_reader',
  format: string,
) {
  return db.transaction(async (tx) => {
    await tx.query(`SET LOCAL ROLE ${role}`);
    return manifest(
      {
        query: async (sql: string) => {
          // The installed PGlite engine is newer than 17. These are synthetic SQL
          // and binary-restoration checks, never a claim of pg_dump 17 integration.
          if (sql === 'SHOW server_version_num')
            return { rows: [{ server_version_num: '170012' }] };
          if (sql.startsWith('SET timezone=')) {
            for (const setting of sql.split(';')) await tx.query(setting);
            return { rows: [] };
          }
          return tx.query(sql);
        },
      },
      role,
      format,
    );
  });
}

test('legacy eight-table backups retain explicit v1 manifest and restored-reader compatibility', async () => {
  const source = await fixture(LEGACY_FORMAT);
  let restored: PGlite | undefined;
  try {
    const expected = await fixtureManifest(source, 'amf_staging_runtime', LEGACY_FORMAT);
    assert.equal(expected.format, LEGACY_FORMAT);
    assert.equal(expected.tables.length, 8);
    await assert.rejects(() => fixtureManifest(source, 'amf_staging_runtime', CURRENT_FORMAT));
    restored = new PGlite({ loadDataDir: await source.dumpDataDir('none') });
    await restored.waitReady;
    assert.deepEqual(
      await fixtureManifest(restored, 'amf_recovery_reader', LEGACY_FORMAT),
      expected,
    );
  } finally {
    await restored?.close();
    await source.close();
  }
});

test('curriculum binary restoration verifies bytes and all metadata under the restricted reader', async () => {
  const source = await fixture(CURRENT_FORMAT);
  let restored: PGlite | undefined;
  try {
    // A maximum-size file contains every byte value, including NUL and invalid
    // UTF-8. It would exceed the old row-manifest budget if converted to hex.
    const bytes = Buffer.alloc(MAX_FILE_BYTES);
    for (let index = 0; index < bytes.length; index++) bytes[index] = index % 256;
    const digest = createHash('sha256').update(bytes).digest('hex');
    await source.query(`INSERT INTO amf.entities(kind,id,payload)
      VALUES ('lessonPlans','fixture-plan','{"id":"fixture-plan"}'::jsonb)`);
    await source.query(
      `INSERT INTO amf.lesson_files(id,plan_id,name,mime_type,size_bytes,sha256,contents,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        'fixture-file',
        'fixture-plan',
        'Synthetic اردو العربية.bin',
        'application/octet-stream',
        bytes.length,
        digest,
        bytes,
        '2026-12-27T14:30:00.123Z',
      ],
    );
    const expected = await fixtureManifest(source, 'amf_staging_runtime', CURRENT_FORMAT);
    const expectedFile = expected.tables.find(
      (table: { name: string }) => table.name === 'lesson_files',
    );
    assert.equal(expectedFile?.bytes, MAX_FILE_BYTES);
    assert.equal(expectedFile?.rows, 1);
    assert.ok(JSON.stringify(expected).length < 10000);
    assert.ok(!JSON.stringify(expected).includes('Synthetic'));
    await assert.rejects(() => fixtureManifest(source, 'amf_staging_runtime', LEGACY_FORMAT));

    // Restore the synthetic database image into a separate in-memory PGlite
    // instance, then verify it with the same restricted-role manifest logic.
    restored = new PGlite({ loadDataDir: await source.dumpDataDir('none') });
    await restored.waitReady;
    assert.deepEqual(
      await fixtureManifest(restored, 'amf_recovery_reader', CURRENT_FORMAT),
      expected,
    );
    const stored = (
      await restored.query<{ contents: Uint8Array }>('SELECT contents FROM amf.lesson_files')
    ).rows[0].contents;
    assert.deepEqual(Buffer.from(stored), bytes);

    await restored.query('UPDATE amf.lesson_files SET contents=set_byte(contents,0,1)');
    await assert.rejects(() => fixtureManifest(restored!, 'amf_recovery_reader', CURRENT_FORMAT));
    await restored.query("UPDATE amf.lesson_files SET sha256=encode(sha256(contents),'hex')");
    const changedBytes = await fixtureManifest(restored, 'amf_recovery_reader', CURRENT_FORMAT);
    assert.notDeepEqual(changedBytes.tables, expected.tables);
    await restored.query('UPDATE amf.lesson_files SET contents=$1,sha256=$2,name=$3', [
      bytes,
      digest,
      'Renamed fixture.bin',
    ]);
    const changedMetadata = await fixtureManifest(restored, 'amf_recovery_reader', CURRENT_FORMAT);
    assert.notDeepEqual(changedMetadata.tables, expected.tables);
  } finally {
    await restored?.close();
    await source.close();
  }
});

test('file projection verifies the full 128 MiB quota and rejects one extra byte', async () => {
  const source = await fixture(CURRENT_FORMAT);
  try {
    const bytes = Buffer.alloc(MAX_FILE_BYTES, 0x8f);
    const digest = createHash('sha256').update(bytes).digest('hex');
    await source.query(`INSERT INTO amf.entities(kind,id,payload)
      VALUES ('lessonPlans','quota-plan','{"id":"quota-plan"}'::jsonb)`);
    await source.query(
      `INSERT INTO amf.lesson_files(id,plan_id,name,mime_type,size_bytes,sha256,contents,created_at)
      SELECT 'quota-'||n,'quota-plan','Quota fixture.bin','application/octet-stream',$1::integer,$2::text,$3::bytea,
        '2026-12-27T14:30:00Z'::timestamptz FROM generate_series(1,16) n`,
      [bytes.length, digest, bytes],
    );
    const full = await fixtureManifest(source, 'amf_staging_runtime', CURRENT_FORMAT);
    const files = full.tables.find((table: { name: string }) => table.name === 'lesson_files');
    assert.equal(files?.rows, 16);
    assert.equal(files?.bytes, 128 * 1024 * 1024);
    assert.ok(JSON.stringify(full).length < 10000);
    const extra = Buffer.from([0]);
    await source.query(
      `INSERT INTO amf.lesson_files(id,plan_id,name,mime_type,size_bytes,sha256,contents)
      VALUES ('over-quota','quota-plan','Extra fixture.bin','application/octet-stream',1,$1,$2)`,
      [createHash('sha256').update(extra).digest('hex'), extra],
    );
    await assert.rejects(() => fixtureManifest(source, 'amf_staging_runtime', CURRENT_FORMAT));
  } finally {
    await source.close();
  }
});
