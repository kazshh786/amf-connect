import path from 'node:path';
import { buildApp } from '../apps/api/src/app.js';
// A process-local, synthetic database for browser tests; never a deployed service.
const app = await buildApp({
  demo: true,
  staticDirectory: path.resolve('apps/web/dist'),
  origin: 'http://127.0.0.1:5111',
  // Each fresh browser context refetches static assets from one loopback IP.
  // Give this synthetic workflow server a separate, bounded burst budget.
  rateLimitMax: 3000,
});
await app.listen({ host: '127.0.0.1', port: 5111 });
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
