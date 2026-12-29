import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Store } from '../apps/api/src/store.js';
import { ensureNotificationSchema } from '../packages/notifications/src/index.js';

test('final migration revokes provider defaults after notification DDL and preserves server access', async () => {
  const store = await new Store({ databasePath: 'memory://', demo: false }).init();
  try {
    const privileges = await readFile(
      new URL('../db/production-role.sql', import.meta.url),
      'utf8',
    );
    // The same final script must also work on local databases without provider roles.
    await store.query(privileges);
    await store.transaction(async (q) => {
      await q('CREATE ROLE anon NOLOGIN');
      await q('CREATE ROLE authenticated NOLOGIN');
      await q('CREATE ROLE service_role NOLOGIN BYPASSRLS');
      await q('CREATE ROLE unrelated_client NOLOGIN');
      await q(
        'ALTER DEFAULT PRIVILEGES GRANT ALL ON TABLES TO PUBLIC, anon, authenticated, service_role',
      );
      await q(
        'ALTER DEFAULT PRIVILEGES GRANT ALL ON SEQUENCES TO PUBLIC, anon, authenticated, service_role',
      );
      await q('GRANT ALL ON SCHEMA amf TO PUBLIC, anon, authenticated, service_role');
      await q('GRANT ALL ON ALL TABLES IN SCHEMA amf TO PUBLIC, anon, authenticated, service_role');
    });
    // This late-created table inherits provider grants that the base schema did
    // not revoke. service_role has BYPASSRLS, so missing policies do not block it.
    await ensureNotificationSchema(store);
    await store.query('CREATE SEQUENCE amf.privilege_probe_sequence');
    const before = await store.query(
      "SELECT has_table_privilege('service_role','amf.push_tickets','SELECT') AS allowed",
    );
    assert.equal(before.rows[0]?.allowed, true);
    await store.transaction(async (q) => {
      await q('SET LOCAL ROLE service_role');
      assert.equal(
        (await q('SELECT count(*)::int AS count FROM amf.push_tickets')).rows[0]?.count,
        0,
      );
    });

    await store.query(privileges);
    await store.query(privileges); // Reapplying the migration must remain safe.

    const permissions = await store.query(`
      SELECT r.rolname,c.relname,
        has_schema_privilege(r.oid,n.oid,'USAGE') AS schema_usage,
        has_table_privilege(r.oid,c.oid,'SELECT') AS can_select,
        has_table_privilege(r.oid,c.oid,'INSERT') AS can_insert,
        has_table_privilege(r.oid,c.oid,'UPDATE') AS can_update,
        has_table_privilege(r.oid,c.oid,'DELETE') AS can_delete
      FROM pg_roles r CROSS JOIN pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='amf' AND c.relkind='r'
        AND r.rolname IN ('anon','authenticated','service_role','unrelated_client','amf_app')
    `);
    assert.equal(permissions.rows.length, 12 * 5);
    for (const row of permissions.rows) {
      const expected = row.rolname === 'amf_app';
      for (const key of ['schema_usage', 'can_select', 'can_insert', 'can_update', 'can_delete']) {
        assert.equal(row[key], expected, `${row.rolname}.${row.relname}.${key}`);
      }
    }
    const sequencePermissions = await store.query(`
      SELECT rolname,
        has_sequence_privilege(oid,'amf.privilege_probe_sequence','USAGE') AS can_use,
        has_sequence_privilege(oid,'amf.privilege_probe_sequence','SELECT') AS can_select,
        has_sequence_privilege(oid,'amf.privilege_probe_sequence','UPDATE') AS can_update
      FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','unrelated_client','amf_app')
    `);
    for (const row of sequencePermissions.rows) {
      assert.equal(row.can_use, row.rolname === 'amf_app');
      assert.equal(row.can_select, row.rolname === 'amf_app');
      assert.equal(row.can_update, false);
    }
    for (const role of ['anon', 'authenticated', 'service_role', 'unrelated_client']) {
      for (const table of [
        'push_tickets',
        'mail_connections',
        'mail_drafts',
        'mail_send_attempts',
      ]) {
        await assert.rejects(
          () =>
            store.transaction(async (q) => {
              await q(`SET LOCAL ROLE ${role}`);
              await q(`SELECT * FROM amf.${table}`);
            }),
          /permission denied/,
        );
      }
    }
    await store.transaction(async (q) => {
      await q('SET LOCAL ROLE amf_app');
      await q("SELECT value FROM amf.metadata WHERE key='revision' FOR UPDATE");
      await q("INSERT INTO amf.metadata(key,value) VALUES('privilege_probe','0')");
      await q("UPDATE amf.metadata SET value='1' WHERE key='privilege_probe'");
      assert.equal(
        (await q("SELECT value FROM amf.metadata WHERE key='privilege_probe'")).rows[0]?.value,
        '1',
      );
      await q("DELETE FROM amf.metadata WHERE key='privilege_probe'");
      await q('SELECT count(*) FROM amf.push_tickets');
    });
  } finally {
    await store.close();
  }
});
