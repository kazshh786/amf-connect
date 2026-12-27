import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { seal, unseal, manifest } from '../deploy/staging/recovery-helper.mjs';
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
    assert.equal(first.tables.length, 8);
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
