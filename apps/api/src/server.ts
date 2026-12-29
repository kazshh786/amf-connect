import { buildApp } from './app.js';
import path from 'node:path';
import { createImapSmtpProvider } from './mail-provider.js';
const production = process.env.NODE_ENV === 'production';
const demo = process.env.AMF_DEMO_MODE === 'true';
const mailHost = process.env.AMF_MAIL_HOST;
const mailKeyText = process.env.AMF_MAIL_KEY_BASE64;
if (!demo && Boolean(mailHost) !== Boolean(mailKeyText))
  throw new Error('Staff email requires both AMF_MAIL_HOST and AMF_MAIL_KEY_BASE64.');
const mailKey = mailKeyText ? Buffer.from(mailKeyText, 'base64') : undefined;
if (!demo && mailKeyText && (mailKey?.length !== 32 || mailKey.toString('base64') !== mailKeyText))
  throw new Error('AMF_MAIL_KEY_BASE64 must contain exactly 32 bytes encoded as base64.');
const host = process.env.HOST || '127.0.0.1',
  port = Number(process.env.PORT || 5100);
if (demo && !['127.0.0.1', 'localhost', '::1'].includes(host))
  throw new Error(
    'Demo mode must bind to a loopback address. Use production authentication for network access.',
  );
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid API port.');
const trustedProxies =
  process.env.TRUSTED_PROXY_IPS === 'none'
    ? false
    : process.env.TRUSTED_PROXY_IPS?.split(',')
        .map((v) => v.trim())
        .filter(Boolean);
const app = await buildApp({
  production,
  demo,
  databasePath: process.env.AMF_DATA_DIR || path.resolve('.data/amf'),
  databaseUrl: process.env.DATABASE_URL,
  migrate: !production && process.env.AMF_MIGRATE !== 'false',
  supabaseUrl: process.env.SUPABASE_URL,
  supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
  supabaseSecretKey: process.env.SUPABASE_SECRET_KEY,
  allowAccountInvites: process.env.ALLOW_ACCOUNT_INVITES === 'true',
  origin: process.env.APP_ORIGIN || (production ? undefined : 'http://localhost:3000'),
  staticDirectory: path.resolve('apps/web/dist'),
  logger: true,
  requireMfa: production ? process.env.REQUIRE_ADMIN_MFA !== 'false' : false,
  loopbackPreview: process.env.AMF_LOOPBACK_PREVIEW === 'true',
  trustedProxies,
  mailbox:
    !demo && mailHost && mailKey
      ? {
          provider: createImapSmtpProvider({ host: mailHost, imapPort: 993, smtpPort: 465 }),
          key: mailKey,
          sendEnabled: process.env.ALLOW_STAFF_MAIL_SEND === 'true',
        }
      : undefined,
  planFileQuotaBytes:
    process.env.AMF_PLAN_FILE_QUOTA_BYTES === undefined
      ? undefined
      : Number(process.env.AMF_PLAN_FILE_QUOTA_BYTES),
});
await app.listen({ host, port });
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
