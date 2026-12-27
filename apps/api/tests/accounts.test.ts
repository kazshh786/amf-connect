import test, { after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp, type AppOptions } from '../src/app.js';
import { demoState } from '../src/seed.js';
import { Store } from '../src/store.js';
import type { IdentityAdmin } from '../src/accounts.js';
import type { AccountAdmin, Bootstrap, Command } from '../../../packages/contracts/src/index.js';
import { ensureNotificationSchema } from '../../../packages/notifications/src/index.js';
const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
type DatabaseFixture = {
  store: Store;
  reset: () => Promise<void>;
  dispose: () => Promise<void>;
};
const databases: DatabaseFixture[] = [];
const adminSubject = '11111111-1111-4111-8111-111111111111';
const parentSubject = '22222222-2222-4222-8222-222222222222';
const newSubject = '33333333-3333-4333-8333-333333333333';

async function databaseFixture(): Promise<DatabaseFixture> {
  const store = await new Store({ demo: true, databasePath: 'memory://' }).init();
  await ensureNotificationSchema(store);
  const tables = (
    await store.query("SELECT tablename FROM pg_tables WHERE schemaname='amf' ORDER BY tablename")
  ).rows.map(({ tablename }) => String(tablename));
  const quoted = (name: string) => '"' + name.replaceAll('"', '""') + '"';
  const source = (table: string) => `amf.${quoted(table)}`;
  const snapshot = (table: string) => `pg_temp.${quoted('accounts_baseline_' + table)}`;
  await store.transaction(async (q) => {
    for (const table of tables) {
      await q(
        `CREATE TEMP TABLE ${quoted('accounts_baseline_' + table)} AS TABLE ${source(table)}`,
      );
    }
  });
  // Keep WASM alive until this file finishes. Fastify is still rebuilt for every
  // setup, so provider closures, hooks and rate-limit counters stay independent.
  const close = store.close.bind(store);
  const heldClose = mock.method(store, 'close', async () => {});
  return {
    store,
    async reset() {
      await store.transaction(async (q) => {
        // Restore every persisted table, including accounts/outbox/tokens which
        // Store.mutate intentionally does not delete merely by replacing State.
        await q(`TRUNCATE ${tables.map(source).join(', ')}`);
        for (const table of tables) {
          await q(`INSERT INTO ${source(table)} SELECT * FROM ${snapshot(table)}`);
        }
      });
    },
    async dispose() {
      heldClose.mock.restore();
      await close();
    },
  };
}
async function setup(options: AppOptions = {}) {
  // Tests are sequential; one deliberately uses live and demo apps together.
  // Reuse at most two real SQL engines instead of initializing WASM 12 times,
  // which can exhaust V8's WASM JIT page allocation on Node 24 CI workers.
  const index = apps.length;
  assert.ok(index < 2, 'Account fixtures support at most two simultaneous applications.');
  const database = (databases[index] ??= await databaseFixture());
  await database.reset();
  // Substitute only Store construction/ownership. SQL, transactions and every
  // route remain real; production source and all test assertions are unchanged.
  const initialize = mock.method(Store.prototype, 'init', async function (this: Store) {
    assert.equal(this.options.databasePath, 'memory://');
    assert.equal(this.options.databaseUrl, undefined);
    return database.store;
  });
  try {
    const app = await buildApp({ demo: true, databasePath: 'memory://', ...options });
    apps.push(app);
    return app;
  } finally {
    initialize.mock.restore();
  }
}
async function live(provider?: IdentityAdmin, enabled = false) {
  const app = await setup({
    demo: false,
    origin: 'https://connect.example.invalid',
    allowAccountInvites: enabled,
    identityAdmin: provider,
    verifyToken: async (token) =>
      token === 'admin-token'
        ? { id: adminSubject, aal: 'aal2' }
        : token === 'parent-token'
          ? { id: parentSubject, aal: 'aal1' }
          : null,
  });
  await app.amfStore.mutate((state) => {
    Object.assign(state, demoState());
    state.accounts.find((a) => a.id === 'admin')!.authSubject = adminSubject;
    state.accounts.find((a) => a.id === 'parent')!.authSubject = parentSubject;
  });
  return app;
}
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});
after(async () => {
  for (const database of databases) await database.dispose();
  mock.reset();
});
const headers = (token = 'demo:admin') => ({ authorization: `Bearer ${token}` });
const draft = (overrides: Partial<AccountAdmin> = {}): AccountAdmin => ({
  id: randomUUID(),
  name: 'New parent',
  email: `parent-${randomUUID()}@example.invalid`,
  roles: ['parent'],
  allClasses: false,
  groupIds: [],
  active: true,
  version: 0,
  ...overrides,
});
const members = async (app: Awaited<ReturnType<typeof buildApp>>, token = 'demo:admin') =>
  (await app.inject({ url: '/v1/accounts', headers: headers(token) })).json<{
    accounts: AccountAdmin[];
    invitationsEnabled: boolean;
  }>();
const save = (
  app: Awaited<ReturnType<typeof buildApp>>,
  account: AccountAdmin,
  expectedVersion?: number,
  token = 'demo:admin',
) =>
  app.inject({
    method: 'POST',
    url: '/v1/accounts/save',
    headers: headers(token),
    payload: { account, expectedVersion },
  });
const command = (
  app: Awaited<ReturnType<typeof buildApp>>,
  payload: Command,
  token = 'demo:admin',
) => app.inject({ method: 'POST', url: '/v1/commands', headers: headers(token), payload });

test('account directory and membership writes require full administration', async () => {
  const app = await setup(),
    account = draft();
  for (const role of ['teacher', 'parent']) {
    assert.equal(
      (await app.inject({ url: '/v1/accounts', headers: headers(`demo:${role}`) })).statusCode,
      403,
    );
    assert.equal((await save(app, account, undefined, `demo:${role}`)).statusCode, 403);
  }
  const result = await save(app, {
    ...account,
    version: 999,
    invitationStatus: 'sent',
    invitationError: 'client text',
  });
  assert.equal(result.statusCode, 200, result.body);
  const created = (await members(app)).accounts.find((a) => a.id === account.id)!;
  assert.equal(created.version, 1);
  assert.equal(created.invitationStatus, 'not_sent');
  assert.equal(created.invitationError, undefined);
  assert.equal(
    (await save(app, { ...draft(), email: account.email.toUpperCase() })).statusCode,
    409,
  );
  const child = (await app.amfStore.read()).students[0]!;
  assert.equal(
    (await command(app, { type: 'student.save', student: { ...child, guardianIds: [account.id] } }))
      .statusCode,
    200,
  );
  const parent = (
    await app.inject({ url: '/v1/bootstrap', headers: headers(`demo:${account.id}`) })
  ).json<Bootstrap>();
  assert.equal(parent.students.length, 1);
  assert.equal(parent.students[0]?.id, child.id);
  assert.ok(parent.accounts?.every((a) => !('authSubject' in a)));
});
test('account versions reject concurrent overwrites and self-lockout', async () => {
  const app = await setup(),
    teacher = (await members(app)).accounts.find((a) => a.id === 'teacher')!,
    admin = (await members(app)).accounts.find((a) => a.id === 'admin')!;
  const updates = await Promise.all([
    save(app, { ...teacher, name: 'First edit' }, teacher.version),
    save(app, { ...teacher, name: 'Second edit' }, teacher.version),
  ]);
  assert.deepEqual(updates.map((r) => r.statusCode).sort(), [200, 409]);
  for (const change of [
    { active: false },
    { allClasses: false },
    { roles: ['teacher'] as const, allClasses: false },
  ])
    assert.equal(
      (
        await save(
          app,
          { ...admin, ...change, roles: [...(change.roles ?? admin.roles)] },
          admin.version,
        )
      ).statusCode,
      422,
    );
  assert.equal((await save(app, draft({ roles: ['parent'], allClasses: true }))).statusCode, 422);
});
test('deactivation immediately blocks access, removes devices and opens staff coverage gaps', async () => {
  const app = await setup();
  await command(
    app,
    { type: 'device.register', token: 'ExpoPushToken[teacher_device]', platform: 'ios' },
    'demo:teacher',
  );
  await app.amfStore.mutate((state) => {
    const historical = structuredClone(state.sessions[0]!);
    historical.id = 'past-sunday';
    historical.date = '2020-01-05';
    state.sessions.push(historical);
    state.publishedSessions.push(structuredClone(historical));
  });
  const account = (await members(app)).accounts.find((a) => a.id === 'teacher')!;
  assert.equal((await save(app, { ...account, active: false }, account.version)).statusCode, 200);
  assert.equal(
    (await app.inject({ url: '/v1/bootstrap', headers: headers('demo:teacher') })).statusCode,
    403,
  );
  const state = await app.amfStore.read();
  assert.equal(state.devices.length, 0);
  assert.equal(state.staff.find((p) => p.userId === 'teacher')?.active, false);
  assert.equal(
    state.publishedSessions.find((s) => s.id !== 'past-sunday')?.responses.teacher?.availability,
    'unavailable',
  );
  assert.equal(
    state.publishedSessions.find((s) => s.id === 'past-sunday')?.responses.teacher?.availability,
    'confirmed',
  );
  const latest = (await members(app)).accounts.find((a) => a.id === 'teacher')!;
  assert.equal((await save(app, { ...latest, active: true }, latest.version)).statusCode, 200);
  assert.equal(
    (await app.amfStore.read()).staff.find((p) => p.userId === 'teacher')?.active,
    false,
  );
});
test('new teacher membership never grants unreviewed cover eligibility', async () => {
  const app = await setup(),
    teacher = draft({ name: 'New teacher', roles: ['teacher'], groupIds: ['urdu/1'] });
  assert.equal((await save(app, teacher)).statusCode, 200);
  const staff = (await app.amfStore.read()).staff.find((p) => p.userId === teacher.id)!;
  assert.ok(staff);
  assert.equal(staff.safeguardingCleared, false);
  assert.deepEqual(staff.approvedGroups, []);
  assert.deepEqual(staff.approvedRoles, []);
  const session = (await app.amfStore.read()).sessions[0]!;
  assert.equal(
    (
      await command(app, {
        type: 'cover.assign',
        sessionId: session.id,
        itemId: 'item-urdu',
        slotId: 'slot-urdu-3',
        staffId: staff.id,
        expectedVersion: session.version,
      })
    ).statusCode,
    422,
  );
});
test('cancelling a Sunday is versioned, retains its published timetable and prepares a draft notice', async () => {
  const app = await setup(),
    before = await app.amfStore.read(),
    session = before.sessions[0]!;
  const cancellation = {
    type: 'session.cancel' as const,
    sessionId: session.id,
    expectedVersion: session.version,
    reason: 'Venue unavailable',
  };
  assert.equal((await command(app, cancellation, 'demo:teacher')).statusCode, 403);
  assert.equal(
    (await command(app, { ...cancellation, expectedVersion: session.version + 1 })).statusCode,
    409,
  );
  assert.equal((await command(app, cancellation)).statusCode, 200);
  const state = await app.amfStore.read();
  assert.equal(state.sessions[0]?.status, 'cancelled');
  assert.equal(state.publishedSessions[0]?.status, 'cancelled');
  assert.equal(state.outbox.length, before.outbox.length);
  const notice = state.announcements.find((n) => n.title.startsWith('Sunday cancellation'))!;
  assert.equal(notice.status, 'draft');
  assert.ok(notice.body.includes('Venue unavailable'));
  assert.equal(notice.requiresAcknowledgement, true);
  const parent = (
    await app.inject({ url: '/v1/bootstrap', headers: headers('demo:parent') })
  ).json<Bootstrap>();
  assert.equal(parent.sessions[0]?.status, 'cancelled');
  assert.ok(!parent.announcements.some((n) => n.id === notice.id));
  assert.equal(
    (
      await command(
        app,
        {
          type: 'response.save',
          sessionId: session.id,
          staffId: 'teacher',
          response: { availability: 'confirmed', arrival: 'checked_in' },
        },
        'demo:teacher',
      )
    ).statusCode,
    422,
  );
  assert.equal(
    (
      await command(app, {
        type: 'session.save',
        session: state.sessions[0]!,
        expectedVersion: state.sessions[0]!.version,
      })
    ).statusCode,
    422,
  );
});
test('staff unavailability and late arrival queue private alerts once per material change', async () => {
  const app = await setup(),
    session = (await app.amfStore.read()).sessions[0]!;
  const response = {
    type: 'response.save' as const,
    sessionId: session.id,
    staffId: 'teacher',
    response: {
      availability: 'unavailable' as const,
      arrival: 'not_arrived' as const,
      note: 'Private personal reason',
    },
  };
  assert.equal((await command(app, response, 'demo:teacher')).statusCode, 200);
  assert.equal((await command(app, response, 'demo:teacher')).statusCode, 200);
  let records = (await app.amfStore.read()).outbox.filter((o) =>
    o.dedupeKey.startsWith('staff-response:'),
  );
  assert.equal(records.length, 2);
  assert.ok(
    records.every(
      (o) =>
        o.recipientId === 'admin' &&
        o.status === 'preview' &&
        !o.body.includes('Private personal reason'),
    ),
  );
  assert.deepEqual(records.map((o) => o.channel).sort(), ['email', 'push']);
  await command(
    app,
    { ...response, response: { availability: 'confirmed', arrival: 'late', eta: '10:30' } },
    'demo:teacher',
  );
  await command(
    app,
    { ...response, response: { availability: 'confirmed', arrival: 'late', eta: '10:30' } },
    'demo:teacher',
  );
  records = (await app.amfStore.read()).outbox.filter((o) =>
    o.dedupeKey.startsWith('staff-response:'),
  );
  assert.equal(records.length, 4);
});
test('live identity linking requires a verified matching email and preserves existing bindings', async () => {
  let confirmed = false;
  const account = draft();
  const provider: IdentityAdmin = {
    getUser: async (id) => ({ id, email: account.email, confirmed }),
    invite: async () => {
      throw new Error('must not send');
    },
  };
  const app = await live(provider);
  assert.equal((await save(app, account, undefined, 'admin-token')).statusCode, 200);
  let stored = (await members(app, 'admin-token')).accounts.find((a) => a.id === account.id)!;
  assert.equal(
    (await save(app, { ...stored, authSubject: newSubject }, stored.version, 'admin-token'))
      .statusCode,
    422,
  );
  confirmed = true;
  assert.equal(
    (
      await save(
        app,
        { ...stored, email: 'wrong@example.invalid', authSubject: newSubject },
        stored.version,
        'admin-token',
      )
    ).statusCode,
    422,
  );
  assert.equal(
    (await save(app, { ...stored, authSubject: newSubject }, stored.version, 'admin-token'))
      .statusCode,
    200,
  );
  stored = (await members(app, 'admin-token')).accounts.find((a) => a.id === account.id)!;
  assert.equal(stored.authSubject, newSubject);
  assert.equal(
    (await save(app, { ...stored, authSubject: randomUUID() }, stored.version, 'admin-token'))
      .statusCode,
    422,
  );
  assert.equal(
    (await save(app, draft({ authSubject: newSubject }), undefined, 'admin-token')).statusCode,
    409,
  );
});
test('invitation reservation permits one provider call and binds only its returned identity', async () => {
  const account = draft();
  let calls = 0,
    receivedRedirect = '';
  let complete!: (v: { user: { id: string; email: string; confirmed: boolean } }) => void;
  let began!: () => void;
  const started = new Promise<void>((r) => {
    began = r;
  });
  const provider: IdentityAdmin = {
    getUser: async () => null,
    invite: async (_email, redirect) => {
      calls++;
      receivedRedirect = redirect;
      began();
      return new Promise((resolve) => {
        complete = resolve;
      });
    },
  };
  const app = await live(provider, true);
  await save(app, account, undefined, 'admin-token');
  const invite = {
    method: 'POST' as const,
    url: '/v1/accounts/invite',
    headers: headers('admin-token'),
    payload: { accountId: account.id, expectedVersion: 1 },
  };
  const first = Promise.resolve(app.inject(invite));
  await started;
  assert.equal((await app.inject(invite)).statusCode, 409);
  complete({ user: { id: newSubject, email: account.email, confirmed: false } });
  assert.equal((await first).statusCode, 200);
  const stored = (await members(app, 'admin-token')).accounts.find((a) => a.id === account.id)!;
  assert.equal(stored.authSubject, newSubject);
  assert.equal(stored.invitationStatus, 'sent');
  assert.equal(calls, 1);
  assert.equal(receivedRedirect, 'https://connect.example.invalid/app?invite=1');
  assert.equal(
    (
      await app.inject({
        ...invite,
        payload: { accountId: account.id, expectedVersion: stored.version },
      })
    ).statusCode,
    422,
  );
  assert.equal(calls, 1);
});
test('uncertain invitation outcomes block retries until a verified identity is linked', async () => {
  const account = draft();
  let calls = 0;
  const provider: IdentityAdmin = {
    getUser: async (id) => ({ id, email: account.email, confirmed: true }),
    invite: async () => {
      calls++;
      throw new Error('simulated network failure containing secrets');
    },
  };
  const app = await live(provider, true);
  await save(app, account, undefined, 'admin-token');
  const send = (expectedVersion: number) =>
    app.inject({
      method: 'POST',
      url: '/v1/accounts/invite',
      headers: headers('admin-token'),
      payload: { accountId: account.id, expectedVersion },
    });
  const first = await send(1);
  assert.equal(first.statusCode, 503);
  assert.ok(!first.body.includes('secrets'));
  let stored = (await members(app, 'admin-token')).accounts.find((a) => a.id === account.id)!;
  assert.equal(stored.invitationStatus, 'unknown');
  assert.equal((await send(stored.version)).statusCode, 409);
  assert.equal(calls, 1);
  assert.equal(
    (
      await save(
        app,
        { ...stored, authSubject: newSubject, invitationStatus: 'not_sent' },
        stored.version,
        'admin-token',
      )
    ).statusCode,
    200,
  );
  stored = (await members(app, 'admin-token')).accounts.find((a) => a.id === account.id)!;
  assert.equal(stored.invitationStatus, 'sent');
  assert.equal(stored.invitationError, undefined);
});
test('invitations are disabled by default and demo invitations never contact a provider', async () => {
  let calls = 0;
  const provider: IdentityAdmin = {
    getUser: async () => null,
    invite: async () => {
      calls++;
      return { error: { status: 422 } };
    },
  };
  const app = await live(provider),
    account = draft();
  await save(app, account, undefined, 'admin-token');
  assert.equal((await members(app, 'admin-token')).invitationsEnabled, false);
  const payload = { accountId: account.id, expectedVersion: 1 };
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/v1/accounts/invite',
        headers: headers('admin-token'),
        payload,
      })
    ).statusCode,
    503,
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/v1/accounts/invite',
        headers: headers('parent-token'),
        payload,
      })
    ).statusCode,
    403,
  );
  const demo = await setup({ identityAdmin: provider, allowAccountInvites: true });
  await save(demo, account);
  assert.equal(
    (await demo.inject({ method: 'POST', url: '/v1/accounts/invite', headers: headers(), payload }))
      .statusCode,
    200,
  );
  assert.equal(calls, 0);
  assert.ok((await demo.amfStore.read()).audit.some((a) => a.action === 'account.invite.preview'));
});
test('rate limits distinguish clients only behind configured trusted proxies', async () => {
  const app = await setup({ rateLimitMax: 1 });
  assert.equal(
    (
      await app.inject({
        url: '/health',
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': '198.51.100.1' },
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await app.inject({
        url: '/health',
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': '198.51.100.2' },
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await app.inject({
        url: '/health',
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': '198.51.100.1' },
      })
    ).statusCode,
    429,
  );
  assert.equal(
    (
      await app.inject({
        url: '/health',
        remoteAddress: '203.0.113.8',
        headers: { 'x-forwarded-for': '198.51.100.3' },
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await app.inject({
        url: '/health',
        remoteAddress: '203.0.113.8',
        headers: { 'x-forwarded-for': '198.51.100.4' },
      })
    ).statusCode,
    429,
  );
  await assert.rejects(
    () => buildApp({ demo: true, trustedProxies: ['0.0.0.0/0'] }),
    /TRUSTED_PROXY_IPS/,
  );
});
