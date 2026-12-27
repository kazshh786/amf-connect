import { randomUUID } from 'node:crypto';
import { Webhook } from 'svix';
import type { FastifyInstance } from 'fastify';
import type { Store, Query } from '../../../apps/api/src/store.js';
import { actorFor, matchesAudience } from '../../../apps/api/src/access.js';

export interface DeliveryConfig {
  enabled: boolean;
  demo: boolean;
  apiKey?: string;
  from?: string;
  appOrigin: string;
  expoAccessToken?: string;
  webhookSecret?: string;
}
export interface QueueRow {
  id: string;
  recipient_id: string;
  recipient_address: string | null;
  channel: string;
  subject: string;
  body: string;
  attempts: number;
  created_at: Date | string;
}
export const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
export function renderEmail(subject: string, body: string, appOrigin: string) {
  const origin = new URL(appOrigin);
  if (origin.protocol !== 'https:') throw new Error('Email links require HTTPS.');
  const url = escapeHtml(new URL('/app', origin).href);
  return {
    text: `${subject}\n\n${body}\n\nOpen AMF Connect: ${new URL('/app', origin).href}\n\nAl Mahdi Foundation · Madrassa communications`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head><body style="margin:0;background:#f4f6f3;color:#183831;font-family:Arial,sans-serif"><table role="presentation" width="100%"><tr><td align="center" style="padding:24px"><table role="presentation" style="max-width:600px;width:100%;background:white;border-radius:12px"><tr><td style="background:#123b35;color:#fff;padding:28px;font-size:22px">Al Mahdi Foundation</td></tr><tr><td style="padding:28px"><h1 style="font-size:24px;line-height:1.3">${escapeHtml(subject)}</h1><div style="font-size:16px;line-height:1.7;white-space:pre-wrap">${escapeHtml(body)}</div><p style="margin-top:28px"><a style="background:#123b35;color:#fff;padding:13px 20px;border-radius:8px;text-decoration:none" href="${url}">Open AMF Connect</a></p><p style="font-size:12px;color:#52665c;margin-top:32px">Official Madrassa service update. Sign in to view your notices and acknowledge important information.</p></td></tr></table></td></tr></table></body></html>`,
  };
}
export class ProviderError extends Error {
  constructor(
    message: string,
    public retryable = false,
  ) {
    super(message);
  }
}
export async function sendEmail(
  row: QueueRow,
  config: DeliveryConfig,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  if (!config.enabled || config.demo) throw new ProviderError('Live delivery is disabled.');
  if (!config.apiKey || !config.from)
    throw new ProviderError('AMF email delivery is not configured.');
  const to = row.recipient_address?.trim().toLowerCase();
  if (
    !to ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) ||
    /[\r\n]/.test(config.from) ||
    /@(?:example\.(?:com|org|net)|.*\.(?:invalid|test|example))$/i.test(to)
  )
    throw new ProviderError('Recipient address is not eligible for live delivery.');
  const response = await fetcher('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
      'Idempotency-Key': `amf/${row.id}`,
    },
    body: JSON.stringify({
      from: config.from,
      to: [to],
      subject: row.subject,
      ...renderEmail(row.subject, row.body, config.appOrigin),
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok)
    throw new ProviderError(
      `Email provider returned ${response.status}.`,
      response.status === 429 || response.status >= 500 || response.status === 409,
    );
  const result = (await response.json()) as { id?: string };
  if (!result.id) throw new ProviderError('Email provider returned no delivery identifier.', true);
  return result.id;
}
export async function ensureNotificationSchema(store: Store) {
  await store.transaction(async (q) => {
    await q('ALTER TABLE amf.webhook_events ADD COLUMN IF NOT EXISTS payload jsonb');
    await q('ALTER TABLE amf.webhook_events ADD COLUMN IF NOT EXISTS processed_at timestamptz');
    await q(
      `CREATE TABLE IF NOT EXISTS amf.push_tickets(id text PRIMARY KEY, notification_id text NOT NULL, token text NOT NULL, ticket_id text, status text NOT NULL DEFAULT 'accepted', error text, checked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(notification_id,token))`,
    );
    await q(
      'ALTER TABLE amf.push_tickets ADD COLUMN IF NOT EXISTS registration_updated_at timestamptz',
    );
    await q('ALTER TABLE amf.push_tickets ENABLE ROW LEVEL SECURITY');
    await q('REVOKE ALL ON amf.push_tickets FROM PUBLIC');
  });
}
async function updateDelivery(
  q: Query,
  id: string,
  status: string,
  attempts?: number,
  error?: string,
) {
  await q(
    `UPDATE amf.entities SET payload=(payload - 'error') || $2::jsonb WHERE kind='deliveries' AND id=$1`,
    [
      id,
      JSON.stringify({
        status,
        ...(attempts !== undefined ? { attempts } : {}),
        ...(error ? { error } : {}),
      }),
    ],
  );
}
async function complete(
  store: Store,
  row: QueueRow,
  status: string,
  providerId: string | null,
  error: string | null,
) {
  await store.transaction(async (q) => {
    await q(
      "UPDATE amf.outbox SET status=$2,provider_id=$3,last_error=$4,locked_at=NULL,sent_at=CASE WHEN $2='sent' THEN now() ELSE sent_at END WHERE id=$1",
      [row.id, status, providerId, error],
    );
    await updateDelivery(q, row.id, status, row.attempts, error ?? undefined);
  });
}
async function sendPush(
  store: Store,
  row: QueueRow,
  config: DeliveryConfig,
  fetcher: typeof fetch,
) {
  const devices = await store.query(
    'SELECT token,updated_at FROM amf.push_devices WHERE account_id=$1',
    [row.recipient_id],
  );
  const accepted = await store.query(
    'SELECT token FROM amf.push_tickets WHERE notification_id=$1 AND ticket_id IS NOT NULL',
    [row.id],
  );
  const tokens = devices.rows
    .map((d) => String(d.token))
    .filter((t) => !accepted.rows.some((r) => r.token === t));
  if (!devices.rows.length) {
    await complete(store, row, 'suppressed', null, 'No registered device.');
    return;
  }
  if (tokens.length) {
    const response = await fetcher('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.expoAccessToken ? { Authorization: `Bearer ${config.expoAccessToken}` } : {}),
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify(
        tokens.map((to) => ({
          to,
          title: 'AMF Connect',
          body: 'You have a new Madrassa update. Open the app to read it.',
          sound: 'default',
          data: { notificationId: row.id, screen: 'announcements' },
        })),
      ),
    });
    if (!response.ok)
      throw new ProviderError(
        `Push provider returned ${response.status}.`,
        response.status === 429 || response.status >= 500,
      );
    const result = (await response.json()) as {
      data?: { status: string; id?: string; details?: { error?: string } }[];
    };
    if (!Array.isArray(result.data) || result.data.length !== tokens.length)
      throw new ProviderError('Push provider returned an invalid response.', true);
    let retry = false;
    let permanent = false;
    for (const [index, ticket] of result.data.entries()) {
      const token = tokens[index]!;
      if (ticket.status === 'ok' && ticket.id)
        await store.query(
          "INSERT INTO amf.push_tickets(id,notification_id,token,ticket_id,status,registration_updated_at) VALUES($1,$2,$3,$4,'accepted',$5) ON CONFLICT(notification_id,token) DO UPDATE SET ticket_id=EXCLUDED.ticket_id,status='accepted',registration_updated_at=EXCLUDED.registration_updated_at,checked_at=NULL,created_at=now(),error=NULL",
          [
            randomUUID(),
            row.id,
            token,
            ticket.id,
            devices.rows.find((d) => d.token === token)?.updated_at ?? null,
          ],
        );
      else if (ticket.details?.error === 'DeviceNotRegistered')
        await store.query('DELETE FROM amf.push_devices WHERE token=$1 AND account_id=$2', [
          token,
          row.recipient_id,
        ]);
      else if (ticket.details?.error === 'MessageRateExceeded') retry = true;
      else permanent = true;
    }
    if (retry) throw new ProviderError('Push provider rate limit.', true);
    if (permanent) throw new ProviderError('Push delivery needs credential or payload review.');
  }
  const known = await store.query(
    'SELECT ticket_id FROM amf.push_tickets WHERE notification_id=$1 AND ticket_id IS NOT NULL',
    [row.id],
  );
  await complete(
    store,
    row,
    known.rows.length ? 'sent' : 'suppressed',
    known.rows.length ? `expo:${row.id}` : null,
    known.rows.length ? null : 'No reachable registered device.',
  );
}
export async function processOutbox(
  store: Store,
  config: DeliveryConfig,
  options: { limit?: number; fetcher?: typeof fetch } = {},
) {
  if (!config.enabled || config.demo) return { processed: 0, disabled: true };
  if (!config.apiKey || !config.from)
    throw new Error('Set the verified AMF sender and Resend key before enabling the worker.');
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
  const claimed = await store.transaction((q) =>
    q(
      `UPDATE amf.outbox SET status='sending',attempts=attempts+1,locked_at=now() WHERE id IN (SELECT id FROM amf.outbox WHERE (status='queued' AND available_at<=now()) OR (status='sending' AND locked_at<now()-interval '5 minutes') ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED) RETURNING *`,
      [limit],
    ),
  );
  for (const raw of claimed.rows) {
    const row = raw as unknown as QueueRow;
    try {
      if (
        row.attempts > 5 ||
        Date.now() - new Date(row.created_at).getTime() > 23 * 60 * 60 * 1000
      ) {
        await complete(
          store,
          row,
          'failed',
          null,
          'Retry window expired; review before sending again.',
        );
        continue;
      }
      const state = await store.read(),
        account = state.accounts.find((a) => a.id === row.recipient_id);
      if (!account?.active) {
        await complete(store, row, 'suppressed', null, 'Account inactive.');
        continue;
      }
      const delivery = state.deliveries.find((d) => d.id === row.id);
      if (delivery?.announcementId) {
        const notice = state.announcements.find((n) => n.id === delivery.announcementId);
        if (
          !notice ||
          notice.status !== 'published' ||
          !matchesAudience(state, actorFor(state, account), notice)
        ) {
          await complete(
            store,
            row,
            'suppressed',
            null,
            'Recipient is no longer in this audience.',
          );
          continue;
        }
      }
      if (row.channel === 'email') {
        if (account.email.trim().toLowerCase() !== row.recipient_address?.trim().toLowerCase()) {
          await complete(
            store,
            row,
            'suppressed',
            null,
            'Recipient address changed; review before sending.',
          );
          continue;
        }
        const blocked = await store.query(
          'SELECT email FROM amf.email_suppressions WHERE email=$1',
          [row.recipient_address?.trim().toLowerCase() ?? ''],
        );
        if (blocked.rows.length) {
          await complete(store, row, 'suppressed', null, 'Address suppressed.');
          continue;
        }
        const id = await sendEmail(row, config, options.fetcher);
        await complete(store, row, 'sent', id, null);
      } else if (row.channel === 'push')
        await sendPush(store, row, config, options.fetcher ?? fetch);
      else await complete(store, row, 'sent', null, null);
    } catch (error) {
      const retry = !(error instanceof ProviderError) || error.retryable;
      const message =
        error instanceof ProviderError ? error.message : 'Provider connection failed.';
      if (retry && row.attempts < 5) {
        await store.transaction(async (q) => {
          await q(
            "UPDATE amf.outbox SET status='queued',available_at=now()+($2::integer*interval '1 second'),last_error=$3,locked_at=NULL WHERE id=$1",
            [row.id, Math.min(3600, 30 * 2 ** row.attempts), message],
          );
          await updateDelivery(q, row.id, 'queued', row.attempts, message);
        });
      } else await complete(store, row, 'failed', null, message);
    }
  }
  await reconcileEmailEvents(store);
  return { processed: claimed.rows.length, disabled: false };
}
interface EmailEvent {
  type: string;
  data: { email_id: string };
}
const deliveryEventTypes = new Set([
  'email.sent',
  'email.delivered',
  'email.bounced',
  'email.complained',
  'email.failed',
]);

// Resend's email events expose data.from as either a mailbox or Name <mailbox>.
// Accept one ordinary mailbox, never a list or a value with header controls.
function senderMailbox(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512 || /[\r\n\0]/.test(value)) return null;
  const trimmed = value.trim();
  const named = /^[^<>]*<([^<>]+)>$/.exec(trimmed);
  const mailbox = (named?.[1] ?? trimmed).trim();
  if (mailbox.length > 254) return null;
  const parts = mailbox.split('@');
  if (parts.length !== 2) return null;
  const [local, domain] = parts as [string, string];
  if (
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local) ||
    local.length > 64 ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..')
  )
    return null;
  const labels = domain.split('.');
  if (
    labels.length < 2 ||
    labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  )
    return null;
  return mailbox.toLowerCase();
}
async function applyEmailEvent(q: Query, id: string, event: EmailEvent) {
  const mapping: Record<string, string> = {
    'email.sent': 'sent',
    'email.delivered': 'delivered',
    'email.bounced': 'bounced',
    'email.complained': 'complained',
    'email.failed': 'failed',
  };
  const target = mapping[event.type];
  if (!target || !event.data?.email_id) {
    await q('UPDATE amf.webhook_events SET processed_at=now() WHERE id=$1', [id]);
    return;
  }
  const matching = await q(
    'SELECT id,recipient_address,status FROM amf.outbox WHERE provider_id=$1',
    [event.data.email_id],
  );
  if (!matching.rows.length) return;
  for (const row of matching.rows) {
    const rank: Record<string, number> = {
      queued: 0,
      sending: 0,
      sent: 1,
      delivered: 2,
      failed: 3,
      bounced: 4,
      complained: 5,
    };
    if ((rank[target] ?? 0) >= (rank[String(row.status)] ?? 0)) {
      await q('UPDATE amf.outbox SET status=$2 WHERE id=$1', [row.id, target]);
      await updateDelivery(q, String(row.id), target);
    }
    if (['bounced', 'complained'].includes(target) && row.recipient_address)
      await q(
        'INSERT INTO amf.email_suppressions(email,reason,created_at) VALUES($1,$2,now()) ON CONFLICT(email) DO UPDATE SET reason=EXCLUDED.reason',
        [String(row.recipient_address).trim().toLowerCase(), target],
      );
  }
  await q('UPDATE amf.webhook_events SET processed_at=now() WHERE id=$1', [id]);
}
export async function reconcileEmailEvents(store: Store) {
  await store.transaction(async (q) => {
    await q(
      "UPDATE amf.webhook_events e SET processed_at=now() WHERE processed_at IS NULL AND created_at<now()-interval '48 hours' AND NOT EXISTS(SELECT 1 FROM amf.outbox o WHERE o.provider_id=e.payload->'data'->>'email_id')",
    );
    const events = await q(
      "SELECT e.id,e.payload FROM amf.webhook_events e WHERE e.processed_at IS NULL AND EXISTS(SELECT 1 FROM amf.outbox o WHERE o.provider_id=e.payload->'data'->>'email_id') ORDER BY e.created_at LIMIT 100 FOR UPDATE OF e SKIP LOCKED",
    );
    for (const row of events.rows)
      await applyEmailEvent(q, String(row.id), row.payload as EmailEvent);
  });
}
export async function registerDeliveryWebhook(
  app: FastifyInstance,
  store: Store,
  secret?: string,
  configuredSender?: string,
) {
  const expectedSender = senderMailbox(configuredSender);
  await app.register(async (webhookApp) => {
    webhookApp.removeContentTypeParser('application/json');
    webhookApp.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer', bodyLimit: 262144 },
      (_req, body, done) => done(null, body),
    );
    webhookApp.post('/webhooks/resend', async (req, reply) => {
      if (!secret || !expectedSender)
        return reply.code(503).send({ error: 'Webhook is not configured.' });
      let incoming: { type?: unknown; data?: { email_id?: unknown; from?: unknown } } | null;
      const id = String(req.headers['svix-id'] ?? '');
      try {
        const raw = req.body as Buffer;
        new Webhook(secret).verify(raw, {
          'svix-id': id,
          'svix-timestamp': String(req.headers['svix-timestamp'] ?? ''),
          'svix-signature': String(req.headers['svix-signature'] ?? ''),
        });
        incoming = JSON.parse(raw.toString('utf8')) as typeof incoming;
      } catch {
        return reply.code(400).send({ error: 'Invalid webhook signature.' });
      }
      if (!incoming || typeof incoming.type !== 'string' || !incoming.data)
        return reply.code(400).send({ error: 'Invalid event.' });
      // An account may have several applications. A valid provider signature
      // alone does not establish that an email belongs to this AMF sender.
      if (
        !deliveryEventTypes.has(incoming.type) ||
        senderMailbox(incoming.data.from) !== expectedSender
      )
        return { ok: true, ignored: true };
      if (
        typeof incoming.data.email_id !== 'string' ||
        !/^[a-z0-9_-]{1,200}$/i.test(incoming.data.email_id)
      )
        return reply.code(400).send({ error: 'Invalid event.' });
      const event: EmailEvent = { type: incoming.type, data: { email_id: incoming.data.email_id } };
      await store.transaction(async (q) => {
        await q(
          'INSERT INTO amf.webhook_events(id,payload,created_at) VALUES($1,$2::jsonb,now()) ON CONFLICT DO NOTHING',
          [id, JSON.stringify(event)],
        );
        const existing = await q(
          'SELECT processed_at,payload FROM amf.webhook_events WHERE id=$1 FOR UPDATE',
          [id],
        );
        if (!existing.rows[0]?.processed_at)
          await applyEmailEvent(q, id, existing.rows[0]!.payload as EmailEvent);
      });
      return { ok: true };
    });
  });
}
export async function checkPushReceipts(
  store: Store,
  config: DeliveryConfig,
  fetcher: typeof fetch = fetch,
) {
  if (!config.enabled || config.demo) return 0;
  await store.query(
    "UPDATE amf.push_tickets SET checked_at=now(),status='receipt_unavailable',error='Receipt unavailable before provider expiry.' WHERE checked_at IS NULL AND created_at<now()-interval '24 hours'",
  );
  const pending = await store.query(
    "SELECT t.id,t.ticket_id,t.token,t.notification_id,t.created_at,t.registration_updated_at,o.recipient_id,o.attempts,o.created_at AS notification_created_at FROM amf.push_tickets t JOIN amf.outbox o ON o.id=t.notification_id WHERE t.checked_at IS NULL AND t.ticket_id IS NOT NULL AND t.created_at<now()-interval '15 minutes' ORDER BY t.created_at LIMIT 100",
  );
  if (!pending.rows.length) return 0;
  const response = await fetcher('https://exp.host/--/api/v2/push/getReceipts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(config.expoAccessToken ? { Authorization: `Bearer ${config.expoAccessToken}` } : {}),
    },
    body: JSON.stringify({ ids: pending.rows.map((r) => r.ticket_id) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Push receipts unavailable.');
  const result = (await response.json()) as {
    data: Record<string, { status: string; details?: { error?: string } }>;
  };
  for (const row of pending.rows) {
    const receipt = result.data?.[String(row.ticket_id)];
    if (!receipt) continue;
    await store.transaction(async (q) => {
      const receiptError = receipt.details?.error;
      const canRetry =
        receiptError === 'MessageRateExceeded' &&
        Number(row.attempts) < 5 &&
        Date.now() - new Date(String(row.notification_created_at)).getTime() < 23 * 60 * 60 * 1000;
      if (canRetry) {
        await q(
          "UPDATE amf.push_tickets SET ticket_id=NULL,status='retry',error=$2,checked_at=now() WHERE id=$1",
          [row.id, receiptError],
        );
        await q(
          "UPDATE amf.outbox SET status='queued',available_at=now()+($2::integer*interval '1 second'),locked_at=NULL WHERE id=$1",
          [row.notification_id, Math.min(3600, 30 * 2 ** Number(row.attempts))],
        );
        await updateDelivery(
          q,
          String(row.notification_id),
          'queued',
          undefined,
          'Push provider rate limit; retry scheduled.',
        );
        return;
      }
      await q('UPDATE amf.push_tickets SET status=$2,error=$3,checked_at=now() WHERE id=$1', [
        row.id,
        receipt.status === 'ok' ? 'provider_accepted' : 'failed',
        receiptError ?? null,
      ]);
      if (receiptError === 'DeviceNotRegistered')
        await q(
          'DELETE FROM amf.push_devices WHERE token=$1 AND account_id=$2 AND updated_at<=$3',
          [row.token, row.recipient_id, row.registration_updated_at ?? row.created_at],
        );
      const tickets = await q('SELECT status FROM amf.push_tickets WHERE notification_id=$1', [
        row.notification_id,
      ]);
      const allFailed = tickets.rows.length > 0 && tickets.rows.every((t) => t.status === 'failed');
      if (allFailed) {
        await q(
          "UPDATE amf.outbox SET status='failed',last_error='Push provider rejected all registered devices.' WHERE id=$1",
          [row.notification_id],
        );
        await updateDelivery(
          q,
          String(row.notification_id),
          'failed',
          undefined,
          'Push provider rejected all registered devices.',
        );
      }
    });
  }
  return pending.rows.length;
}
