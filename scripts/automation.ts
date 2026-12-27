import { Store } from '../apps/api/src/store.js';
import { runAutomations } from '../packages/notifications/src/automation.js';
if (!process.env.DATABASE_URL)
  throw new Error('Automation requires the independent AMF PostgreSQL connection.');
const store = await new Store({ databaseUrl: process.env.DATABASE_URL, migrate: false }).init();
try {
  console.log(
    JSON.stringify(await runAutomations(store, new Date(), process.env.AMF_DEMO_MODE === 'true')),
  );
} finally {
  await store.close();
}
