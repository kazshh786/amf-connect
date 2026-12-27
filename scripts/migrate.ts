import { Store } from '../apps/api/src/store.js';
import { ensureNotificationSchema } from '../packages/notifications/src/index.js';
const databaseUrl = process.env.AMF_MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!databaseUrl)
  throw new Error('Set AMF_MIGRATION_DATABASE_URL for the independent AMF database.');
if (!process.argv.includes('--apply'))
  throw new Error(
    'Review db/schema.sql, then run pnpm db:migrate --apply using the migration owner.',
  );
const store = await new Store({ databaseUrl, migrate: true, demo: false }).init();
try {
  await ensureNotificationSchema(store);
  const r = await store.query("SELECT value FROM amf.metadata WHERE key='schema_version'");
  console.log(JSON.stringify({ migrated: true, schemaVersion: r.rows[0]?.value }));
} finally {
  await store.close();
}
