import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../apps/api/src/store.js';
import { queueDelivery } from '../apps/api/src/service.js';
import {
  checkPushReceipts,
  ensureNotificationSchema,
  processOutbox,
  reconcileEmailEvents,
} from '../packages/notifications/src/index.js';

// Every provider operation in this file uses an injected mock. These fixtures
// use an in-memory database and never send mail or contact a push provider.
const config = {
  enabled: true,
  demo: false,
  apiKey: 'mock-only',
  from: 'AMF <updates@foundation-unit-test.org>',
  appOrigin: 'https://connect.foundation-unit-test.org',
};

async function fixture() {
  const store = await new Store({ demo: true, databasePath: 'memory://' }).init();
  await ensureNotificationSchema(store);
  return store;
}

async function queuedMessage(store: Store, key: string, channel: 'email' | 'push') {
  return store.mutate((state) => {
    const account = state.accounts.find((value) => value.id === 'parent')!;
    account.email = 'recipient@foundation-unit-test.org';
    queueDelivery(
      state,
      account,
      channel,
      'Madrassa update',
      'Private account update.',
      key,
      false,
    );
    return state.outbox.find((value) => value.dedupeKey === key)!.id;
  });
}

async function markPushSent(store: Store, id: string, attempts = 1, ageMinutes = 20) {
  await store.query(
    "UPDATE amf.outbox SET status='sent',attempts=$2,created_at=now()-($3::integer*interval '1 minute') WHERE id=$1",
    [id, attempts, ageMinutes],
  );
}

const receiptResponse = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });

test('a changed account email suppresses the queued immutable destination', async (t) => {
  const store = await fixture();
  t.after(() => store.close());
  const id = await queuedMessage(store, 'changed-email', 'email');
  await store.mutate((state) => {
    state.accounts.find((value) => value.id === 'parent')!.email = 'new@foundation-unit-test.org';
  });
  let requests = 0;
  await processOutbox(store, config, {
    fetcher: async () => {
      requests++;
      return new Response(JSON.stringify({ id: 'must-not-send' }), { status: 200 });
    },
  });
  assert.equal(requests, 0);
  const row = (
    await store.query('SELECT status,recipient_address,last_error FROM amf.outbox WHERE id=$1', [
      id,
    ])
  ).rows[0]!;
  assert.equal(row.status, 'suppressed');
  assert.equal(row.recipient_address, 'recipient@foundation-unit-test.org');
  assert.match(String(row.last_error), /address changed/i);
  assert.equal(
    (await store.read()).deliveries.find((value) => value.id === id)?.status,
    'suppressed',
  );
});

test('100 unmatched webhooks cannot starve a delivery event that races the send response', async (t) => {
  const store = await fixture();
  t.after(() => store.close());
  // These events are still within the unmatched-event retention window. They
  // must not occupy the reconciliation batch ahead of a now-matching event.
  await store.query(
    "INSERT INTO amf.webhook_events(id,payload,created_at) SELECT 'unrelated-'||g,jsonb_build_object('type','email.delivered','data',jsonb_build_object('email_id','external-'||g)),now()-interval '1 hour' FROM generate_series(1,100) g",
  );
  const id = await queuedMessage(store, 'racing-webhook', 'email');
  let requests = 0;
  await processOutbox(store, config, {
    fetcher: async () => {
      requests++;
      // A verified webhook can arrive before the send response supplies the
      // provider ID. Insert the accepted event at precisely that boundary.
      await store.query(
        "INSERT INTO amf.webhook_events(id,payload,created_at) VALUES('current-event',$1::jsonb,now())",
        [JSON.stringify({ type: 'email.delivered', data: { email_id: 'mock-current' } })],
      );
      await reconcileEmailEvents(store);
      const early = (
        await store.query("SELECT processed_at FROM amf.webhook_events WHERE id='current-event'")
      ).rows[0]!;
      assert.equal(early.processed_at, null);
      return new Response(JSON.stringify({ id: 'mock-current' }), { status: 200 });
    },
  });
  assert.equal(requests, 1);
  assert.equal(
    (await store.query('SELECT status FROM amf.outbox WHERE id=$1', [id])).rows[0]?.status,
    'delivered',
  );
  assert.ok(
    (await store.query("SELECT processed_at FROM amf.webhook_events WHERE id='current-event'"))
      .rows[0]?.processed_at,
  );
  assert.equal(
    (
      await store.query(
        "SELECT count(*)::int AS count FROM amf.webhook_events WHERE id LIKE 'unrelated-%' AND processed_at IS NULL",
      )
    ).rows[0]?.count,
    100,
  );
});

test('100 expired push receipts do not prevent checking a recent receipt', async (t) => {
  const store = await fixture();
  t.after(() => store.close());
  const oldId = await queuedMessage(store, 'expired-pushes', 'push');
  const recentId = await queuedMessage(store, 'recent-push', 'push');
  await markPushSent(store, oldId, 1, 48 * 60);
  await markPushSent(store, recentId);
  await store.query(
    "INSERT INTO amf.push_tickets(id,notification_id,token,ticket_id,created_at) SELECT 'expired-'||g,$1,'old-token-'||g,'old-receipt-'||g,now()-interval '48 hours' FROM generate_series(1,100) g",
    [oldId],
  );
  await store.query(
    "INSERT INTO amf.push_tickets(id,notification_id,token,ticket_id,created_at) VALUES('recent',$1,'recent-token','recent-receipt',now()-interval '20 minutes')",
    [recentId],
  );
  const requested: string[][] = [];
  await checkPushReceipts(store, config, async (_url, init) => {
    requested.push(JSON.parse(String(init?.body)).ids);
    return receiptResponse({ 'recent-receipt': { status: 'ok' } });
  });
  assert.deepEqual(requested, [['recent-receipt']]);
  assert.equal(
    (
      await store.query(
        "SELECT count(*)::int AS count FROM amf.push_tickets WHERE id LIKE 'expired-%' AND status='receipt_unavailable' AND checked_at IS NOT NULL",
      )
    ).rows[0]?.count,
    100,
  );
  const recent = (
    await store.query("SELECT status,checked_at FROM amf.push_tickets WHERE id='recent'")
  ).rows[0]!;
  assert.equal(recent.status, 'provider_accepted');
  assert.ok(recent.checked_at);
  // Provider acceptance is not proof that a person's device received it.
  assert.notEqual(
    (await store.read()).deliveries.find((value) => value.id === recentId)?.status,
    'delivered',
  );
});

test('a delayed DeviceNotRegistered receipt preserves newer device registrations', async (t) => {
  const store = await fixture();
  t.after(() => store.close());
  const id = await queuedMessage(store, 'reregistered-phone', 'push');
  await markPushSent(store, id);
  const devices = [
    { token: 'ExpoPushToken[new-account]', account: 'parent-other', renewed: true },
    { token: 'ExpoPushToken[same-account-renewed]', account: 'parent', renewed: true },
    { token: 'ExpoPushToken[unchanged-registration]', account: 'parent', renewed: false },
  ];
  for (const [index, device] of devices.entries()) {
    await store.query(
      "INSERT INTO amf.push_devices(token,account_id,platform,updated_at) VALUES($1,$2,'ios',now()-($3::integer*interval '1 minute'))",
      [device.token, device.account, device.renewed ? 0 : 30],
    );
    await store.query(
      "INSERT INTO amf.push_tickets(id,notification_id,token,ticket_id,created_at,registration_updated_at) VALUES($1,$2,$3,$4,now()-interval '20 minutes',now()-interval '30 minutes')",
      [`ticket-${index}`, id, device.token, `receipt-${index}`],
    );
  }
  await checkPushReceipts(store, config, async () =>
    receiptResponse(
      Object.fromEntries(
        devices.map((_device, index) => [
          `receipt-${index}`,
          { status: 'error', details: { error: 'DeviceNotRegistered' } },
        ]),
      ),
    ),
  );
  const remaining = (
    await store.query('SELECT token,account_id FROM amf.push_devices ORDER BY token')
  ).rows;
  assert.deepEqual(remaining, [
    { token: 'ExpoPushToken[new-account]', account_id: 'parent-other' },
    { token: 'ExpoPushToken[same-account-renewed]', account_id: 'parent' },
  ]);
});

test('receipt rate limits retry with backoff and stop at count and age boundaries', async (t) => {
  for (const scenario of [
    {
      name: 'retry is allowed within the attempt and age limits',
      attempts: 1,
      ageMinutes: 20,
      retries: true,
    },
    { name: 'fifth attempt is final', attempts: 5, ageMinutes: 20, retries: false },
    {
      name: 'notification older than the retry window is final',
      attempts: 1,
      ageMinutes: 24 * 60,
      retries: false,
    },
  ]) {
    await t.test(scenario.name, async (subtest) => {
      const store = await fixture();
      subtest.after(() => store.close());
      const id = await queuedMessage(store, 'receipt-rate-limit', 'push');
      await markPushSent(store, id, scenario.attempts, scenario.ageMinutes);
      const token = 'ExpoPushToken[rate-limited-device]';
      await store.query(
        "INSERT INTO amf.push_devices(token,account_id,platform,updated_at) VALUES($1,'parent','android',now()-interval '30 minutes')",
        [token],
      );
      await store.query(
        "INSERT INTO amf.push_tickets(id,notification_id,token,ticket_id,created_at,registration_updated_at) VALUES('rate-ticket',$1,$2,'rate-receipt',now()-interval '20 minutes',now()-interval '30 minutes')",
        [id, token],
      );
      await checkPushReceipts(store, config, async () =>
        receiptResponse({
          'rate-receipt': { status: 'error', details: { error: 'MessageRateExceeded' } },
        }),
      );
      const row = (
        await store.query('SELECT status,attempts,available_at FROM amf.outbox WHERE id=$1', [id])
      ).rows[0]!;
      const ticket = (
        await store.query("SELECT status,ticket_id FROM amf.push_tickets WHERE id='rate-ticket'")
      ).rows[0]!;
      assert.equal(row.attempts, scenario.attempts);
      assert.equal(row.status, scenario.retries ? 'queued' : 'failed');
      assert.equal(ticket.status, scenario.retries ? 'retry' : 'failed');
      if (!scenario.retries) return;
      assert.equal(ticket.ticket_id, null);
      assert.ok(new Date(String(row.available_at)).getTime() > Date.now());

      let sendRequests = 0;
      const fetcher: typeof fetch = async (_url, init) => {
        sendRequests++;
        const payload = JSON.parse(String(init?.body));
        assert.deepEqual(
          payload.map((message: { to: string }) => message.to),
          [token],
        );
        return receiptResponse([{ status: 'ok', id: 'retry-accepted' }]);
      };
      assert.equal((await processOutbox(store, config, { fetcher })).processed, 0);
      assert.equal(sendRequests, 0);
      await store.query(
        "UPDATE amf.outbox SET available_at=now()-interval '1 second' WHERE id=$1",
        [id],
      );
      assert.equal((await processOutbox(store, config, { fetcher })).processed, 1);
      assert.equal(sendRequests, 1);
      assert.equal(
        (await store.query('SELECT attempts FROM amf.outbox WHERE id=$1', [id])).rows[0]?.attempts,
        2,
      );
      const resent = (
        await store.query(
          "SELECT status,ticket_id,checked_at FROM amf.push_tickets WHERE id='rate-ticket'",
        )
      ).rows[0]!;
      assert.equal(resent.status, 'accepted');
      assert.equal(resent.ticket_id, 'retry-accepted');
      assert.equal(resent.checked_at, null);
    });
  }
});
