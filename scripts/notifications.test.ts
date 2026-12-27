import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { Webhook } from 'svix';
import { Store } from '../apps/api/src/store.js';
import {
  ensureNotificationSchema,
  processOutbox,
  renderEmail,
  registerDeliveryWebhook,
} from '../packages/notifications/src/index.js';
import {
  runAutomations,
  londonDate,
  queueServiceUpdate,
} from '../packages/notifications/src/automation.js';
const cfg = {
  enabled: true,
  demo: false,
  apiKey: 'unit-test-only',
  from: 'AMF <updates@foundation-unit-test.org>',
  appOrigin: 'https://connect.foundation-unit-test.org',
};
async function fixture() {
  const store = await new Store({ demo: true }).init();
  await ensureNotificationSchema(store);
  return store;
}
async function queue(store: Store) {
  await store.mutate((s) => {
    const a = s.accounts.find((a) => a.id === 'admin')!;
    a.email = 'recipient@foundation-unit-test.org';
    queueServiceUpdate(
      s,
      a,
      'unit-test',
      'Term update',
      'Please confirm <attendance>.',
      new Date(),
      false,
    );
  });
}

test('email output escapes content and requires a secure portal link', () => {
  const rendered = renderEmail(
    '<script>bad</script>',
    '<img src=x onerror=alert(1)>',
    'https://amf.test',
  );
  assert.ok(!rendered.html.includes('<script>'));
  assert.ok(rendered.html.includes('&lt;img'));
  assert.throws(() => renderEmail('x', 'y', 'http://amf.test'));
});
test('disabled delivery makes zero provider requests and leaves queue intact', async (t) => {
  const store = await fixture();
  t.after(() => store.close());
  await queue(store);
  let calls = 0;
  const result = await processOutbox(
    store,
    { ...cfg, enabled: false },
    {
      fetcher: async () => {
        calls++;
        throw Error('Unexpected call');
      },
    },
  );
  assert.equal(result.processed, 0);
  assert.equal(calls, 0);
  assert.equal((await store.query('SELECT status FROM amf.outbox')).rows[0]?.status, 'queued');
});
test('queue claims once and sends recipient privately with stable idempotency key', async (t) => {
  const store = await fixture();
  t.after(() => store.close());
  await queue(store);
  let calls = 0;
  let requestBody: any;
  let idem = '';
  const fetcher: typeof fetch = async (_url, init) => {
    calls++;
    requestBody = JSON.parse(String(init?.body));
    idem = new Headers(init?.headers).get('Idempotency-Key') || '';
    return new Response(JSON.stringify({ id: 'email_test' }), { status: 200 });
  };
  assert.equal((await processOutbox(store, cfg, { fetcher })).processed, 1);
  assert.equal((await processOutbox(store, cfg, { fetcher })).processed, 0);
  assert.equal(calls, 1);
  assert.deepEqual(requestBody.to, ['recipient@foundation-unit-test.org']);
  assert.ok(idem.startsWith('amf/'));
  assert.equal((await store.query('SELECT status FROM amf.outbox')).rows[0]?.status, 'sent');
});
test('temporary provider error schedules bounded retry, permanent error stops', async (t) => {
  const store = await fixture();
  t.after(() => store.close());
  await queue(store);
  await processOutbox(store, cfg, { fetcher: async () => new Response('{}', { status: 503 }) });
  let row = (await store.query('SELECT status,attempts,available_at FROM amf.outbox')).rows[0]!;
  assert.equal(row.status, 'queued');
  assert.equal(row.attempts, 1);
  assert.ok(new Date(String(row.available_at)).getTime() > Date.now());
  await store.query("UPDATE amf.outbox SET available_at=now()-interval '1 second'");
  await processOutbox(store, cfg, { fetcher: async () => new Response('{}', { status: 422 }) });
  row = (await store.query('SELECT status FROM amf.outbox')).rows[0]!;
  assert.equal(row.status, 'failed');
});
test('suppression prevents delivery even for a service message', async (t) => {
  const store = await fixture();
  t.after(() => store.close());
  await queue(store);
  await store.query(
    "INSERT INTO amf.email_suppressions(email,reason) VALUES('recipient@foundation-unit-test.org','complaint')",
  );
  let calls = 0;
  await processOutbox(store, cfg, {
    fetcher: async () => {
      calls++;
      throw Error('Unexpected send');
    },
  });
  assert.equal(calls, 0);
  assert.equal((await store.query('SELECT status FROM amf.outbox')).rows[0]?.status, 'suppressed');
});
test('webhook receiver verifies AMF ownership and retains only delivery identifiers', async (t) => {
  const store = await fixture();
  await queue(store);
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await store.close();
  });
  await processOutbox(store, cfg, {
    fetcher: async () => new Response(JSON.stringify({ id: 'email_webhook' }), { status: 200 }),
  });
  const secret = 'whsec_' + Buffer.from('unit-test-secret-32-bytes-long-00').toString('base64');
  await registerDeliveryWebhook(app, store, secret, cfg.from);
  await app.ready();
  function signedRequest(id: string, event: unknown) {
    const body = JSON.stringify(event),
      date = new Date();
    return {
      method: 'POST' as const,
      url: '/webhooks/resend',
      headers: {
        'content-type': 'application/json',
        'svix-id': id,
        'svix-timestamp': String(Math.floor(date.getTime() / 1000)),
        'svix-signature': new Webhook(secret).sign(id, date, body),
      },
      payload: body,
    };
  }
  const providerEvent = {
    type: 'email.delivered',
    created_at: new Date().toISOString(),
    data: {
      email_id: 'email_webhook',
      from: 'AMF Connect <updates@foundation-unit-test.org>',
      to: ['recipient@foundation-unit-test.org'],
      subject: 'Private family update',
      text: 'This extra message content must not be retained.',
      tags: { purpose: 'madrassa-update' },
    },
  };
  await t.test('webhook signature, replay and payload minimisation', async () => {
    const request = signedRequest('event_unit_test', providerEvent);
    assert.equal(
      (await app.inject({ ...request, payload: request.payload + ' ' })).statusCode,
      400,
    );
    assert.equal((await app.inject(request)).statusCode, 200);
    assert.equal((await app.inject(request)).statusCode, 200);
    assert.equal((await store.query('SELECT status FROM amf.outbox')).rows[0]?.status, 'delivered');
    const events = (await store.query('SELECT payload FROM amf.webhook_events')).rows;
    assert.equal(events.length, 1);
    assert.deepEqual(events[0]?.payload, {
      type: 'email.delivered',
      data: { email_id: 'email_webhook' },
    });
  });
  await t.test(
    'webhook ignores unrelated, absent and malformed event senders without saving them',
    async () => {
      const fromValues = [
        'Other application <updates@another-unit-test.org>',
        'Different mailbox <other@foundation-unit-test.org>',
        undefined,
        null,
        ['updates@foundation-unit-test.org'],
        'AMF <updates@foundation-unit-test.org>\r\nOther: injected',
      ];
      for (const [index, from] of fromValues.entries()) {
        const result = await app.inject(
          signedRequest(`ignored-${index}`, {
            ...providerEvent,
            type: 'email.complained',
            data: { ...providerEvent.data, from },
          }),
        );
        assert.equal(result.statusCode, 200);
        assert.equal(result.json().ignored, true);
      }
      // Even using an existing AMF provider ID cannot bypass the sender guard.
      assert.equal(
        (await store.query('SELECT status FROM amf.outbox')).rows[0]?.status,
        'delivered',
      );
      assert.equal(
        (await store.query('SELECT count(*)::int AS count FROM amf.webhook_events')).rows[0]?.count,
        1,
      );
      assert.equal(
        (await store.query('SELECT count(*)::int AS count FROM amf.email_suppressions')).rows[0]
          ?.count,
        0,
      );
    },
  );
  await t.test(
    'webhook fails closed when its signing or sender configuration is absent or invalid',
    async () => {
      for (const configuration of [
        { secret: undefined, sender: cfg.from },
        { secret, sender: undefined },
        { secret, sender: '' },
        { secret, sender: 'invalid-sender' },
      ]) {
        const unconfigured = Fastify();
        try {
          await registerDeliveryWebhook(
            unconfigured,
            store,
            configuration.secret,
            configuration.sender,
          );
          await unconfigured.ready();
          const result = await unconfigured.inject(
            signedRequest('unconfigured-event', providerEvent),
          );
          assert.equal(result.statusCode, 503);
        } finally {
          await unconfigured.close();
        }
      }
      assert.equal(
        (await store.query('SELECT count(*)::int AS count FROM amf.webhook_events')).rows[0]?.count,
        1,
      );
    },
  );
  await t.test(
    'webhook arriving before the send response reconciles after the provider ID is saved',
    async () => {
      await store.mutate((state) => {
        const account = state.accounts.find((value) => value.id === 'admin')!;
        queueServiceUpdate(
          state,
          account,
          'webhook-race',
          'Sunday update',
          'Open the programme.',
          new Date(),
          false,
        );
      });
      let sendRequests = 0;
      await processOutbox(store, cfg, {
        fetcher: async () => {
          sendRequests++;
          const result = await app.inject(
            signedRequest('early-amf-event', {
              ...providerEvent,
              data: {
                ...providerEvent.data,
                from: 'UPDATES@FOUNDATION-UNIT-TEST.ORG',
                email_id: 'early_provider_id',
              },
            }),
          );
          assert.equal(result.statusCode, 200);
          const early = (
            await store.query(
              "SELECT processed_at,payload FROM amf.webhook_events WHERE id='early-amf-event'",
            )
          ).rows[0]!;
          assert.equal(early.processed_at, null);
          assert.deepEqual(early.payload, {
            type: 'email.delivered',
            data: { email_id: 'early_provider_id' },
          });
          return new Response(JSON.stringify({ id: 'early_provider_id' }), { status: 200 });
        },
      });
      assert.equal(sendRequests, 1);
      assert.equal(
        (await store.query("SELECT status FROM amf.outbox WHERE provider_id='early_provider_id'"))
          .rows[0]?.status,
        'delivered',
      );
      assert.ok(
        (
          await store.query(
            "SELECT processed_at FROM amf.webhook_events WHERE id='early-amf-event'",
          )
        ).rows[0]?.processed_at,
      );
    },
  );
});
test('London date and reminders survive DST and repeated scheduler runs', async (t) => {
  assert.equal(londonDate(new Date('2027-07-03T23:30:00Z')), '2027-07-04');
  const store = await fixture();
  t.after(() => store.close());
  await store.mutate((s) => {
    s.announcements = [];
    s.invoices = [];
    s.outbox = [];
    s.sessions = s.sessions.slice(0, 1);
    const session = s.sessions[0]!;
    session.date = '2027-01-10';
    session.status = 'published';
    for (const response of Object.values(session.responses)) response.availability = 'pending';
    s.publishedSessions = [structuredClone(session)];
  });
  const first = await runAutomations(store, new Date('2027-01-07T18:00:00Z'), true);
  assert.ok(first.queued > 0);
  assert.equal((await runAutomations(store, new Date('2027-01-07T18:01:00Z'), true)).queued, 0);
  assert.ok(
    (await store.query('SELECT status FROM amf.outbox')).rows.every((r) => r.status === 'preview'),
  );
});

test('published Sunday reminders continue while a new draft is being edited', async (t) => {
  const store = await fixture();
  t.after(() => store.close());
  await store.mutate((s) => {
    s.announcements = [];
    s.invoices = [];
    s.outbox = [];
    s.sessions = s.sessions.slice(0, 1);
    const session = s.sessions[0]!;
    session.date = '2027-01-10';
    session.status = 'published';
    for (const response of Object.values(session.responses)) response.availability = 'pending';
    s.publishedSessions = [structuredClone(session)];
    session.status = 'draft';
  });
  assert.ok((await runAutomations(store, new Date('2027-01-07T18:00:00Z'), true)).queued > 0);
});
test('confirmation reminders never run after the Sunday programme starts', async (t) => {
  const store = await fixture();
  t.after(() => store.close());
  await store.mutate((s) => {
    s.announcements = [];
    s.invoices = [];
    s.outbox = [];
    s.publishedSessions = s.publishedSessions.slice(0, 1);
    const session = s.publishedSessions[0]!;
    session.date = '2027-01-10';
    for (const response of Object.values(session.responses)) response.availability = 'pending';
  });
  await runAutomations(store, new Date('2027-01-10T18:00:00Z'), true);
  const state = await store.read();
  assert.equal(
    state.outbox.filter(
      (x) =>
        x.dedupeKey.startsWith('automation/confirm/') ||
        x.dedupeKey.startsWith('automation/reminder/'),
    ).length,
    0,
  );
});
