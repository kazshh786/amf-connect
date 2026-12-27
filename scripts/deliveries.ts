import { Store } from '../apps/api/src/store.js';
import {
  processOutbox,
  checkPushReceipts,
  reconcileEmailEvents,
} from '../packages/notifications/src/index.js';
if (!process.env.DATABASE_URL)
  throw new Error('The delivery worker requires the independent AMF PostgreSQL connection.');
const store = await new Store({ databaseUrl: process.env.DATABASE_URL, migrate: false }).init();
try {
  const config = {
    enabled: process.env.ALLOW_LIVE_DELIVERY === 'true',
    demo: process.env.AMF_DEMO_MODE === 'true',
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.RESEND_FROM,
    appOrigin: process.env.APP_ORIGIN || '',
    expoAccessToken: process.env.EXPO_ACCESS_TOKEN,
  };
  const result = await processOutbox(store, config);
  await reconcileEmailEvents(store);
  const receipts = await checkPushReceipts(store, config);
  console.log(JSON.stringify({ ...result, receipts }));
} finally {
  await store.close();
}
