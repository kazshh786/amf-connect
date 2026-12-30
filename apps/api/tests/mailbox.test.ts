import test, { after, afterEach, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { registerMailboxRoutes } from '../src/mailbox.js';
import { demoState } from '../src/seed.js';
import { Store, type Query } from '../src/store.js';
import {
  MailProviderError,
  type MailCredentials,
  type MailListQuery,
  type MailProvider,
  type MailSubmission,
} from '../src/mail-provider-types.js';
import type {
  MailDraft,
  MailDraftInput,
  MailFolder,
  MailMessage,
  MailMessagePage,
  MailReference,
  MailSendAttempt,
} from '../../../packages/contracts/src/mail.js';

const reference: MailReference = { folder: 'INBOX', uidValidity: '42', uid: 7 };
class FakeProvider implements MailProvider {
  calls: { action: string; address: string }[] = [];
  composed: MailDraftInput[] = [];
  verifyHook?: () => Promise<void>;
  readHook?: () => Promise<void>;
  composeHook?: () => Promise<void>;
  submitHook?: () => Promise<MailSubmission>;
  sentHook?: () => Promise<void>;
  reset() {
    this.calls = [];
    this.composed = [];
    this.verifyHook = this.readHook = this.composeHook = this.sentHook = undefined;
    this.submitHook = undefined;
  }
  record(action: string, c: MailCredentials) {
    this.calls.push({ action, address: c.address });
  }
  async verify(c: MailCredentials) {
    this.record('verify', c);
    await this.verifyHook?.();
  }
  async folders(c: MailCredentials): Promise<MailFolder[]> {
    this.record('folders', c);
    return [{ path: 'INBOX', name: 'Inbox', role: 'inbox', unread: 1, total: 1 }];
  }
  async messages(c: MailCredentials, _query: MailListQuery): Promise<MailMessagePage> {
    this.record('messages', c);
    return { messages: [await this.message(c, reference)], uidValidity: '42', hasMore: false };
  }
  async message(c: MailCredentials, ref: MailReference): Promise<MailMessage> {
    this.record('message', c);
    if (ref.uidValidity !== '42')
      throw new MailProviderError('stale', 'private provider diagnostics');
    await this.readHook?.();
    return {
      reference: ref,
      messageId: '<inbound@example.invalid>',
      references: [],
      from: [{ address: 'sender@example.invalid' }],
      to: [{ address: c.address }],
      cc: [],
      subject: 'Private mailbox message',
      date: '2026-12-29T10:00:00Z',
      seen: false,
      flagged: false,
      hasAttachments: true,
      size: 200,
      text: 'Private received content',
      attachments: [{ id: '1.2', name: 'notes.txt', contentType: 'text/plain', size: 4 }],
      remoteContentBlocked: true,
    };
  }
  async attachment(c: MailCredentials, ref: MailReference, _id: string) {
    await this.message(c, ref);
    return { name: 'notes\r\n".txt', contentType: 'text/html', data: Buffer.from('test') };
  }
  async flags(
    c: MailCredentials,
    ref: MailReference,
    _change: { seen?: boolean; flagged?: boolean },
  ) {
    await this.message(c, ref);
    this.record('flags', c);
  }
  async move(c: MailCredentials, ref: MailReference, _destination: string) {
    await this.message(c, ref);
    this.record('move', c);
  }
  async createFolder(c: MailCredentials, _name: string) {
    this.record('createFolder', c);
  }
  async compose(c: MailCredentials, message: MailDraftInput, messageId: string) {
    this.record('compose', c);
    this.composed.push(structuredClone(message));
    await this.composeHook?.();
    return Buffer.from(JSON.stringify({ message, messageId }));
  }
  async submit(c: MailCredentials, _raw: Buffer, recipients: string[]) {
    this.record('submit', c);
    return this.submitHook ? this.submitHook() : { accepted: recipients, rejected: [] };
  }
  async saveSent(c: MailCredentials, _raw: Buffer) {
    this.record('saveSent', c);
    await this.sentHook?.();
  }
}
const provider = new FakeProvider();
const key = randomBytes(32);
let app: Awaited<ReturnType<typeof buildApp>>;
let database: Store;
let closeDatabase: () => Promise<void>;
let testAddress = 1;
before(async () => {
  database = await new Store({ demo: true }).init();
  closeDatabase = database.close.bind(database);
  mock.method(database, 'close', async () => {});
});
afterEach(async () => {
  await app?.close();
});
after(async () => {
  await closeDatabase();
  mock.restoreAll();
});
beforeEach(async () => {
  testAddress++;
  provider.reset();
  for (const table of ['mail_send_attempts', 'mail_drafts', 'mail_connections', 'outbox'])
    await database.query(`DELETE FROM amf.${table}`);
  await database.mutate((state) => Object.assign(state, demoState()));
  const initialize = mock.method(Store.prototype, 'init', async () => database);
  try {
    app = await buildApp({ demo: true, mailbox: { provider, key, sendEnabled: true } });
  } finally {
    initialize.mock.restore();
  }
});
const headers = (who = 'admin') => ({ authorization: 'Bearer demo:' + who });
const get = (path: string, who = 'admin') =>
  app.inject({
    url: '/v1/mail/' + path,
    headers: headers(who),
    remoteAddress: `127.0.1.${testAddress}`,
  });
const post = (path: string, payload: unknown, who = 'admin') =>
  app.inject({
    method: 'POST',
    url: '/v1/mail/' + path,
    payload: payload as Record<string, unknown>,
    headers: headers(who),
    remoteAddress: `127.0.1.${testAddress}`,
  });
const connect = async (who = 'admin', address = `${who}@almahdifoundation.co.uk`) => {
  const response = await post(
    'connect',
    {
      address,
      password: 'test-mailbox-password',
      displayName: who,
      signature: 'Private signature',
    },
    who,
  );
  assert.equal(response.statusCode, 200, response.body);
};
const message = (override: Partial<MailDraftInput> = {}): MailDraftInput => ({
  to: ['parent@example.invalid'],
  cc: [],
  bcc: [],
  subject: 'Upcoming Sunday',
  text: 'Private draft content',
  attachments: [],
  ...override,
});
async function draft(who = 'admin', value = message()) {
  const r = await post('drafts/save', { message: value }, who);
  assert.equal(r.statusCode, 200, r.body);
  return r.json<{ draft: MailDraft }>().draft;
}
const send = (d: MailDraft, operationId: string = randomUUID(), who = 'admin') =>
  post('send', { draftId: d.id, expectedVersion: d.version, operationId }, who);
const submissions = () => provider.calls.filter((call) => call.action === 'submit').length;

test('webmail requires authenticated active staff and never grants parent mailbox access', async () => {
  assert.equal((await app.inject('/v1/mail/status')).statusCode, 401);
  for (const path of ['status', 'folders', 'drafts', 'messages?folder=INBOX'])
    assert.equal((await get(path, 'parent')).statusCode, 403);
  assert.equal(
    (
      await post(
        'connect',
        { address: 'parent@almahdifoundation.co.uk', password: 'test' },
        'parent',
      )
    ).statusCode,
    403,
  );
  await connect('teacher');
  await app.amfStore.mutate((state) => {
    state.accounts.find((a) => a.id === 'teacher')!.active = false;
  });
  assert.equal((await get('status', 'teacher')).statusCode, 403);
  assert.equal(
    provider.calls.some((call) => call.action === 'folders'),
    false,
  );
});

test('unconfigured mail has a truthful status and rejects operations without a provider', async () => {
  const unconfigured = await buildApp({ demo: true });
  try {
    const status = await unconfigured.inject({ url: '/v1/mail/status', headers: headers() });
    assert.deepEqual(
      [status.json().configured, status.json().connected, status.json().sendingEnabled],
      [false, false, false],
    );
    assert.equal(
      (await unconfigured.inject({ url: '/v1/mail/folders', headers: headers() })).statusCode,
      503,
    );
    assert.equal(
      (await unconfigured.inject({ url: '/v1/mail/folders', headers: headers('parent') }))
        .statusCode,
      403,
    );
    await assert.rejects(
      () =>
        registerMailboxRoutes(unconfigured, unconfigured.amfStore, async () => {}, {
          provider,
          key: Buffer.alloc(31),
        }),
      /exactly 32 bytes/,
    );
  } finally {
    await unconfigured.close();
  }
});

test('connection validates the domain and forbids client-selected transport or sender settings', async () => {
  for (const payload of [
    { address: 'person@example.invalid', password: 'test' },
    { address: 'admin@almahdifoundation.co.uk', password: 'test', host: '127.0.0.1' },
    { address: 'admin@almahdifoundation.co.uk', password: 'test', insecure: true },
    { address: 'admin@almahdifoundation.co.uk\r\nBcc: hidden@example.invalid', password: 'test' },
  ])
    assert.equal((await post('connect', payload)).statusCode, 422);
  assert.equal(provider.calls.length, 0);
  await connect('admin', 'ADMIN@almahdifoundation.co.uk');
  assert.equal((await get('status')).json().address, 'admin@almahdifoundation.co.uk');
});

test('connection limits are isolated by authenticated staff account on a shared connection', async () => {
  provider.verifyHook = async () => {
    throw new MailProviderError('authentication', 'denied');
  };
  for (let i = 0; i < 8; i++)
    assert.equal(
      (await post('connect', { address: 'admin@almahdifoundation.co.uk', password: 'test' }))
        .statusCode,
      401,
    );
  assert.equal(
    (await post('connect', { address: 'admin@almahdifoundation.co.uk', password: 'test' }))
      .statusCode,
    429,
  );
  assert.equal(
    (
      await post(
        'connect',
        { address: 'teacher@almahdifoundation.co.uk', password: 'test' },
        'teacher',
      )
    ).statusCode,
    401,
  );
});

test('search rejects invalid cursors and control characters before contacting IMAP', async () => {
  await connect();
  const before = provider.calls.length;
  for (const query of [
    'folder=INBOX&cursor=-1',
    'folder=INBOX&cursor=Infinity',
    'folder=INBOX&cursor=1e5',
    'folder=INBOX&cursor=4294967296',
    'folder=INBOX&q=lesson%0D%0Aother',
  ])
    assert.equal((await get('messages?' + query)).statusCode, 422);
  assert.equal(provider.calls.length, before);
  assert.equal((await get('messages?folder=INBOX&cursor=7&q=lesson')).statusCode, 200);
});

test('mailbox passwords and drafts are encrypted and absent from bootstrap, status and provider errors', async () => {
  await connect();
  const d = await draft();
  const connectionRow = (await app.amfStore.query('SELECT payload FROM amf.mail_connections'))
    .rows[0];
  const draftRow = (await app.amfStore.query('SELECT payload FROM amf.mail_drafts')).rows[0];
  assert.equal(
    Buffer.from(connectionRow.payload as Uint8Array).includes(Buffer.from('test-mailbox-password')),
    false,
  );
  assert.equal(
    Buffer.from(draftRow.payload as Uint8Array).includes(Buffer.from('Private draft content')),
    false,
  );
  const bootstrap = await app.inject({ url: '/v1/bootstrap', headers: headers() });
  assert.doesNotMatch(
    bootstrap.body + (await get('status')).body,
    /test-mailbox-password|Private draft content|mail_connections/,
  );
  assert.equal((await get('drafts/' + d.id)).json().draft.message.text, 'Private draft content');
  provider.verifyHook = async () => {
    throw new MailProviderError('certificate', 'private host password=super-secret');
  };
  const rejected = await post('connect', {
    address: 'admin@almahdifoundation.co.uk',
    password: 'wrong-password',
  });
  assert.equal(rejected.statusCode, 503);
  assert.doesNotMatch(rejected.body, /super-secret|private host|wrong-password/);
});

test('a mailbox has one owner and administrators cannot fetch another staff mailbox or drafts', async () => {
  await connect('teacher');
  const own = await draft('teacher');
  assert.equal(
    (await post('connect', { address: 'teacher@almahdifoundation.co.uk', password: 'test' }))
      .statusCode,
    409,
  );
  await connect();
  assert.equal((await get('drafts/' + own.id)).statusCode, 404);
  assert.equal((await get('drafts')).json().drafts.length, 0);
  assert.equal(
    (await post('flags', { reference, seen: true, accountId: 'teacher' })).statusCode,
    422,
  );
  const ownInbox = await get('messages?folder=INBOX');
  assert.equal(ownInbox.json().messages[0].to[0].address, 'admin@almahdifoundation.co.uk');
});

test('rich drafts save and reopen normalized HTML with a generated plain alternative and encrypted content', async () => {
  await connect();
  const d = await draft(
    'admin',
    message({
      text: 'Forged plain alternative',
      html: '<p class="bad">Private <strong>rich marker</strong> <a href="https://example.invalid/guide">guide</a></p><img src="https://tracker.invalid/pixel"><script>hidden()</script>',
    }),
  );
  assert.equal(
    d.message.html,
    '<p>Private <strong>rich marker</strong> <a href="https://example.invalid/guide">guide</a></p>',
  );
  assert.equal(d.message.text, 'Private rich marker guide [https://example.invalid/guide]');
  assert.deepEqual((await get('drafts/' + d.id)).json().draft, d);
  const row = (await app.amfStore.query('SELECT payload FROM amf.mail_drafts WHERE id=$1', [d.id]))
    .rows[0];
  assert.equal(Buffer.from(row.payload as Uint8Array).includes(Buffer.from('rich marker')), false);
  const bootstrap = await app.inject({ url: '/v1/bootstrap', headers: headers() });
  assert.doesNotMatch(
    bootstrap.body + (await get('status')).body,
    /rich marker|Forged plain|tracker\.invalid/,
  );
  assert.equal((await send(d)).json().attempt.status, 'accepted');
  assert.deepEqual(provider.composed[0], d.message);
  const legacy = await draft('admin', message({ text: 'Legacy <b>literal</b>\n' }));
  assert.equal(legacy.message.text, 'Legacy <b>literal</b>\n');
  assert.equal(Object.hasOwn(legacy.message, 'html'), false);
});

test('rich draft bounds reject oversized input and derived output before persistence', async () => {
  await connect();
  for (const html of ['x'.repeat(1024 * 1024 + 1), 'ا'.repeat(524_289)])
    assert.equal(
      (await post('drafts/save', { message: message({ text: '', html }) })).statusCode,
      422,
    );
  for (const html of [
    '<p>' + 'ا'.repeat(100_001) + '</p>',
    '&'.repeat(250_000),
    '<strong>'.repeat(41) + 'x' + '</strong>'.repeat(41),
  ])
    assert.equal(
      (await post('drafts/save', { message: message({ text: '', html }) })).statusCode,
      413,
    );
  assert.equal((await get('drafts')).json().drafts.length, 0);
  assert.equal(submissions(), 0);
});

test('active membership is checked again after mailbox verification and before credentials are stored', async () => {
  provider.verifyHook = async () => {
    await app.amfStore.mutate((state) => {
      state.accounts.find((a) => a.id === 'teacher')!.active = false;
    });
  };
  const response = await post(
    'connect',
    { address: 'teacher@almahdifoundation.co.uk', password: 'test' },
    'teacher',
  );
  assert.equal(response.statusCode, 403);
  assert.equal(
    (await app.amfStore.query('SELECT count(*)::int AS count FROM amf.mail_connections')).rows[0]
      .count,
    0,
  );
});

test('provider reads are discarded when the connection is replaced during the request', async () => {
  await connect();
  provider.readHook = async () => {
    provider.readHook = undefined;
    assert.equal((await post('disconnect', {})).statusCode, 200);
    await connect();
  };
  const response = await get('message?folder=INBOX&uidValidity=42&uid=7');
  assert.equal(response.statusCode, 409);
  assert.doesNotMatch(response.body, /Private received content/);
});

test('message identity requires UIDVALIDITY and provider stale references remain safe conflicts', async () => {
  await connect();
  assert.equal((await get('message?folder=INBOX&uid=7')).statusCode, 422);
  assert.equal(
    (await post('flags', { reference: { ...reference, uidValidity: '41' }, seen: true }))
      .statusCode,
    409,
  );
  assert.equal(
    (await post('move', { reference: { ...reference, uidValidity: '41' }, destination: 'Trash' }))
      .statusCode,
    409,
  );
  assert.equal(
    provider.calls.filter((call) => call.action === 'flags' || call.action === 'move').length,
    0,
  );
  assert.equal((await post('flags', { reference, seen: true })).statusCode, 200);
});

test('attachments download as non-executable private files with safe headers', async () => {
  await connect();
  const response = await get('attachment?folder=INBOX&uidValidity=42&uid=7&attachmentId=1.2');
  assert.equal(response.statusCode, 200);
  assert.equal(response.body, 'test');
  assert.equal(response.headers['content-type'], 'application/octet-stream');
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.match(String(response.headers['content-disposition']), /^attachment;/);
  assert.doesNotMatch(String(response.headers['content-disposition']), /[\r\n]/);
  assert.equal(response.headers['cache-control'], 'no-store');
});

test('draft versions prevent stale saves and deletes; disconnect preserves drafts for the same mailbox', async () => {
  await connect();
  const first = await draft();
  const updated = await post('drafts/save', {
    id: first.id,
    expectedVersion: first.version,
    message: message({ text: 'Updated draft' }),
  });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().draft.version, first.version + 1);
  assert.equal(
    (
      await post('drafts/save', {
        id: first.id,
        expectedVersion: first.version,
        message: message(),
      })
    ).statusCode,
    409,
  );
  assert.equal(
    (await post('drafts/' + first.id + '/delete', { expectedVersion: first.version })).statusCode,
    409,
  );
  assert.equal((await post('disconnect', {})).statusCode, 200);
  assert.equal((await get('status')).json().connected, false);
  assert.equal((await get('drafts')).statusCode, 409);
  await connect('admin', 'second@almahdifoundation.co.uk');
  assert.equal((await get('drafts')).json().drafts.length, 0);
  assert.equal((await get('drafts/' + first.id)).statusCode, 404);
  await connect();
  assert.equal((await get('drafts/' + first.id)).json().draft.message.text, 'Updated draft');
});

test('draft validation rejects invalid recipient sets, headers and noncanonical attachments', async () => {
  await connect();
  const invalid: MailDraftInput[] = [
    message({ to: ['person@example.invalid'], cc: ['person@example.invalid'] }),
    message({ to: Array.from({ length: 51 }, (_, i) => `person${i}@example.invalid`) }),
    message({ subject: 'Hello\r\nBcc: stranger@example.invalid' }),
    message({
      attachments: [{ name: 'x.txt', contentType: 'text/plain', dataBase64: 'aGVsbG8=\n' }],
    }),
    message({
      attachments: Array.from({ length: 11 }, (_, i) => ({
        name: `${i}.txt`,
        contentType: 'text/plain',
        dataBase64: 'aA==',
      })),
    }),
  ];
  for (const value of invalid)
    assert.equal((await post('drafts/save', { message: value })).statusCode, 422);
  assert.equal(
    (await post('drafts/save', { message: message(), from: 'spoof@example.invalid' })).statusCode,
    422,
  );
  const d = await draft(
    'admin',
    message({
      attachments: [
        {
          name: 'lesson.txt',
          contentType: 'text/plain',
          dataBase64: Buffer.from('resource').toString('base64'),
        },
      ],
    }),
  );
  assert.equal(d.message.attachments[0].name, 'lesson.txt');
});

test('attachment byte limits reject oversized individual and combined content before persistence', async () => {
  await connect();
  const attachment = (bytes: number) => ({
    name: 'notes.bin',
    contentType: 'application/octet-stream',
    dataBase64: Buffer.alloc(bytes, 65).toString('base64'),
  });
  assert.equal(
    (
      await post('drafts/save', {
        message: message({ attachments: [attachment(6 * 1024 * 1024 + 1)] }),
      })
    ).statusCode,
    422,
  );
  assert.equal(
    (
      await post('drafts/save', {
        message: message({
          attachments: [attachment(4 * 1024 * 1024), attachment(3 * 1024 * 1024)],
        }),
      })
    ).statusCode,
    422,
  );
  assert.equal((await get('drafts')).json().drafts.length, 0);
  assert.equal(
    (await post('drafts/save', { message: message({ text: 'ا'.repeat(100_001) }) })).statusCode,
    422,
  );
});

test('completed submission is idempotent and a different operation cannot resubmit the draft', async () => {
  await connect();
  const d = await draft(),
    operationId = randomUUID();
  const result = await send(d, operationId);
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(result.json().attempt.status, 'accepted');
  assert.equal(result.json().attempt.sentCopy, 'saved');
  assert.match(result.json().attempt.explanation, /not delivery or reading/);
  assert.deepEqual((await send(d, operationId)).json().attempt, result.json().attempt);
  assert.equal((await send(d)).statusCode, 409);
  assert.equal(
    (
      await post('drafts/save', {
        id: d.id,
        expectedVersion: d.version,
        message: message({ text: 'Changed' }),
      })
    ).statusCode,
    409,
  );
  assert.equal(submissions(), 1);
});

test('a send identifier cannot be reused for another draft or changed rejected content', async () => {
  await connect();
  provider.submitHook = async () => {
    throw new MailProviderError('rejected', 'rejected');
  };
  const d = await draft(),
    operationId = randomUUID();
  assert.equal((await send(d, operationId)).json().attempt.status, 'rejected');
  const second = await draft();
  assert.equal((await send(second, operationId)).statusCode, 409);
  const edited = (
    await post('drafts/save', {
      id: d.id,
      expectedVersion: d.version,
      message: message({ text: 'Changed content' }),
    })
  ).json().draft;
  assert.equal((await send(edited, operationId)).statusCode, 409);
  provider.submitHook = undefined;
  assert.equal((await send(edited)).json().attempt.status, 'accepted');
  assert.equal(submissions(), 2);
});

test('formatting-only edits require a new draft version and cannot reuse a rejected send identifier', async () => {
  await connect();
  provider.submitHook = async () => {
    throw new MailProviderError('rejected', 'rejected');
  };
  const first = await draft(
    'admin',
    message({ text: '', html: '<p><strong>Sunday reminder</strong></p>' }),
  );
  const operationId = randomUUID();
  assert.equal((await send(first, operationId)).json().attempt.status, 'rejected');
  const changed = await post('drafts/save', {
    id: first.id,
    expectedVersion: first.version,
    message: message({ text: '', html: '<p><em>Sunday reminder</em></p>' }),
  });
  assert.equal(changed.statusCode, 200, changed.body);
  const edited = changed.json<{ draft: MailDraft }>().draft;
  assert.equal(edited.message.text, first.message.text);
  assert.notEqual(edited.message.html, first.message.html);
  assert.equal(edited.version, first.version + 1);
  assert.equal((await send(edited, operationId)).statusCode, 409);
  provider.submitHook = undefined;
  assert.equal((await send(edited)).json().attempt.status, 'accepted');
  assert.equal(submissions(), 2);
  assert.equal(provider.composed[1].html, '<p><em>Sunday reminder</em></p>');
});

test('an unknown rich send cannot be reformatted, resubmitted or turned into a new attempt', async () => {
  await connect();
  provider.submitHook = async () => {
    throw new MailProviderError('unknown', 'acknowledgement lost');
  };
  const d = await draft('admin', message({ text: '', html: '<p><u>Sunday reminder</u></p>' }));
  const operationId = randomUUID();
  assert.equal((await send(d, operationId)).json().attempt.status, 'unknown');
  assert.equal(
    (
      await post('drafts/save', {
        id: d.id,
        expectedVersion: d.version,
        message: message({ text: '', html: '<p><s>Sunday reminder</s></p>' }),
      })
    ).statusCode,
    409,
  );
  assert.equal((await send(d, operationId)).json().attempt.status, 'unknown');
  assert.equal((await send(d)).statusCode, 409);
  assert.equal((await get('drafts/' + d.id)).json().draft.message.html, d.message.html);
  assert.equal(submissions(), 1);
});

test('partial SMTP acceptance records individual results and never permits a whole-message retry', async () => {
  await connect();
  provider.submitHook = async () => ({
    accepted: ['parent@example.invalid'],
    rejected: ['second@example.invalid'],
  });
  const d = await draft(
    'admin',
    message({ to: ['parent@example.invalid', 'second@example.invalid'] }),
  );
  const result = (await send(d)).json().attempt as MailSendAttempt;
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.accepted, ['parent@example.invalid']);
  assert.deepEqual(result.rejected, ['second@example.invalid']);
  assert.equal((await send(d)).statusCode, 409);
  assert.equal(submissions(), 1);
});

test('unknown SMTP outcome is durable, private and cannot be retried or deleted as an ordinary draft', async () => {
  await connect();
  provider.submitHook = async () => {
    throw new MailProviderError('timeout', 'private SMTP password and body');
  };
  const d = await draft(),
    operationId = randomUUID();
  const response = await send(d, operationId);
  assert.equal(response.json().attempt.status, 'unknown');
  assert.doesNotMatch(response.body, /private SMTP password/);
  assert.equal((await get('send/' + operationId)).json().attempt.status, 'unknown');
  assert.equal((await send(d)).statusCode, 409);
  assert.equal(
    (await post('drafts/' + d.id + '/delete', { expectedVersion: d.version })).statusCode,
    409,
  );
  assert.equal((await send(d, operationId)).json().attempt.status, 'unknown');
  assert.equal(submissions(), 1);
});

test('SMTP outcome is persisted before Sent-copy work and its failure never changes acceptance', async () => {
  await connect();
  let operationId = '';
  provider.sentHook = async () => {
    const row = (
      await app.amfStore.query(
        'SELECT status,octet_length(result) AS bytes FROM amf.mail_send_attempts WHERE operation_id=$1',
        [operationId],
      )
    ).rows[0];
    assert.equal(row.status, 'accepted');
    assert.equal(Number(row.bytes), 24 * 1024 + 29);
    throw new MailProviderError('connection', 'Sent folder unavailable');
  };
  const d = await draft();
  operationId = randomUUID();
  const response = await send(d, operationId);
  assert.equal(response.json().attempt.status, 'accepted');
  assert.equal(response.json().attempt.sentCopy, 'unknown');
  assert.equal((await send(d, operationId)).json().attempt.status, 'accepted');
  assert.equal(submissions(), 1);
  const row = (
    await app.amfStore.query('SELECT octet_length(result) AS bytes FROM amf.mail_send_attempts')
  ).rows[0];
  assert.ok(Number(row.bytes) < 24 * 1024);
});

test('sending holds neither the global application transaction nor an unrecorded in-flight state', async () => {
  await connect();
  let begin!: () => void, release!: () => void;
  const started = new Promise<void>((resolve) => {
    begin = resolve;
  });
  const finish = new Promise<void>((resolve) => {
    release = resolve;
  });
  provider.submitHook = async () => {
    await app.amfStore.mutate((state) => {
      state.settings.contactEmail = 'office@example.invalid';
    });
    begin();
    await finish;
    return { accepted: ['parent@example.invalid'], rejected: [] };
  };
  const d = await draft(),
    operationId = randomUUID();
  const running = send(d, operationId);
  await started;
  const repeated = await send(d, operationId);
  assert.equal(repeated.json().attempt.status, 'sending');
  assert.equal(
    (await post('drafts/save', { id: d.id, expectedVersion: d.version, message: message() }))
      .statusCode,
    409,
  );
  release();
  assert.equal((await running).json().attempt.status, 'accepted');
  assert.equal(submissions(), 1);
});

test('a stale sending reservation becomes unknown without causing network resubmission', async () => {
  await connect();
  let begin!: () => void, release!: () => void;
  const started = new Promise<void>((resolve) => {
    begin = resolve;
  });
  const finish = new Promise<void>((resolve) => {
    release = resolve;
  });
  provider.submitHook = async () => {
    begin();
    await finish;
    return { accepted: ['parent@example.invalid'], rejected: [] };
  };
  const d = await draft(),
    operationId = randomUUID();
  const running = send(d, operationId);
  await started;
  await app.amfStore.query(
    "UPDATE amf.mail_send_attempts SET updated_at=now()-interval '3 minutes' WHERE operation_id=$1",
    [operationId],
  );
  const receipt = await get('send/' + operationId);
  assert.equal(receipt.json().attempt.status, 'unknown');
  const reserved = (
    await app.amfStore.query(
      'SELECT octet_length(result) AS bytes FROM amf.mail_send_attempts WHERE operation_id=$1',
      [operationId],
    )
  ).rows[0];
  assert.equal(Number(reserved.bytes), 24 * 1024 + 29);
  assert.equal((await send(d, operationId)).json().attempt.status, 'unknown');
  release();
  assert.equal((await running).json().attempt.status, 'accepted');
  assert.equal(submissions(), 1);
});

test('a membership change during SMTP preserves its outcome and prevents later provider actions', async () => {
  await connect('teacher');
  const d = await draft('teacher'),
    operationId = randomUUID();
  provider.submitHook = async () => {
    await app.amfStore.mutate((state) => {
      state.accounts.find((a) => a.id === 'teacher')!.active = false;
    });
    return { accepted: ['parent@example.invalid'], rejected: [] };
  };
  assert.equal((await send(d, operationId, 'teacher')).statusCode, 403);
  assert.equal(provider.calls.filter((call) => call.action === 'saveSent').length, 0);
  await app.amfStore.mutate((state) => {
    state.accounts.find((a) => a.id === 'teacher')!.active = true;
  });
  const receipt = (await get('send/' + operationId, 'teacher')).json().attempt;
  assert.equal(receipt.status, 'accepted');
  assert.equal(receipt.sentCopy, 'failed');
  assert.equal((await send(d, operationId, 'teacher')).json().attempt.status, 'accepted');
  assert.equal(submissions(), 1);
});

test('ciphertext cannot be transplanted between accounts or between draft versions', async () => {
  await connect();
  await connect('teacher');
  const first = await draft(),
    second = await draft('teacher');
  await app.amfStore.query(
    'UPDATE amf.mail_drafts SET payload=(SELECT payload FROM amf.mail_drafts WHERE account_id=$1 AND id=$2) WHERE account_id=$3 AND id=$4',
    ['admin', first.id, 'teacher', second.id],
  );
  assert.equal((await get('drafts/' + second.id, 'teacher')).statusCode, 503);
  await app.amfStore.query(
    'UPDATE amf.mail_drafts SET version=version+1 WHERE account_id=$1 AND id=$2',
    ['admin', first.id],
  );
  assert.equal((await get('drafts/' + first.id)).statusCode, 503);
});

test('storage capacity is reserved before SMTP and refuses a send without changing the draft', async () => {
  await connect();
  const d = await draft();
  const real = app.amfStore.transaction.bind(app.amfStore);
  const replaced = mock.method(app.amfStore, 'transaction', (fn: (q: Query) => Promise<unknown>) =>
    real((q) =>
      fn(async (sql: string, values?: unknown[]) => {
        if (sql.startsWith('SELECT coalesce((SELECT sum(octet_length(payload))'))
          return { rows: [{ bytes: 128 * 1024 * 1024 - 100 }] };
        return q(sql, values);
      }),
    ),
  );
  try {
    const response = await send(d);
    assert.equal(response.statusCode, 413, response.body);
    assert.equal(submissions(), 0);
    assert.equal((await get('drafts/' + d.id)).json().draft.operationId, undefined);
    assert.equal(
      (await app.amfStore.query('SELECT count(*)::int AS count FROM amf.mail_send_attempts'))
        .rows[0].count,
      0,
    );
  } finally {
    replaced.mock.restore();
  }
});

test('disabled sending keeps saved drafts and makes no outgoing provider request', async () => {
  const disabled = await buildApp({ demo: true, mailbox: { provider, key, sendEnabled: false } });
  try {
    const call = (url: string, payload: unknown) =>
      disabled.inject({
        method: 'POST',
        url: '/v1/mail/' + url,
        headers: headers(),
        payload: payload as Record<string, unknown>,
      });
    assert.equal(
      (await call('connect', { address: 'admin@almahdifoundation.co.uk', password: 'test' }))
        .statusCode,
      200,
    );
    const d = (await call('drafts/save', { message: message() })).json().draft;
    assert.equal(
      (await call('send', { draftId: d.id, expectedVersion: d.version, operationId: randomUUID() }))
        .statusCode,
      409,
    );
    assert.equal(submissions(), 0);
    assert.equal(
      (await disabled.inject({ url: '/v1/mail/drafts', headers: headers() })).json().drafts.length,
      1,
    );
  } finally {
    await disabled.close();
  }
});
