import test, { afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  ImapFlow,
  type FetchMessageObject,
  type FetchQueryObject,
  type SequenceString,
  type SearchObject,
  type ListResponse,
} from 'imapflow';
import PostalMime from 'postal-mime';
import {
  createImapSmtpProvider,
  sanitizeMailHtml,
  safeMailFilename,
} from '../src/mail-provider.js';
import { MAIL_MAX_SOURCE_BYTES, MailProviderError } from '../src/mail-provider-types.js';

afterEach(() => mock.restoreAll());
const credentials = {
  address: 'teacher@almahdifoundation.co.uk',
  password: 'test-only-password',
  displayName: 'AMF Teacher',
};
const reference = { folder: 'INBOX', uidValidity: '7', uid: 100 };
const provider = () => createImapSmtpProvider({ host: 'mail.almahdifoundation.co.uk' });
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function imap(uidNext = 101, validity = 7n) {
  mock.method(ImapFlow.prototype, 'connect', async function (this: ImapFlow) {
    this.mailbox = {
      path: 'INBOX',
      uidValidity: validity,
      uidNext,
      exists: 100,
      flags: new Set(),
      permanentFlags: new Set(),
    } as typeof this.mailbox;
  });
  mock.method(ImapFlow.prototype, 'close', () => {});
  mock.method(ImapFlow.prototype, 'getMailboxLock', async () => ({ path: 'INBOX', release() {} }));
}
test('IMAP slot queue serves waiting staff in FIFO order and releases slots after connection and operation failures', async () => {
  const service = provider();
  const order: string[] = [];
  const connected = new Set<ImapFlow>();
  let peak = 0;
  const controls = new Map<
    string,
    { resolve: (folders: ListResponse[]) => void; reject: (error: Error) => void }
  >();
  const account = (number: number) => `staff${number}@almahdifoundation.co.uk`;
  mock.method(ImapFlow.prototype, 'connect', async function (this: ImapFlow) {
    const address = this.options.auth!.user;
    order.push(address);
    connected.add(this);
    peak = Math.max(peak, connected.size);
    if (address === account(5)) throw new Error('Synthetic connection failure');
  });
  mock.method(ImapFlow.prototype, 'close', function (this: ImapFlow) {
    connected.delete(this);
  });
  mock.method(ImapFlow.prototype, 'list', function (this: ImapFlow) {
    return new Promise<ListResponse[]>((resolve, reject) => {
      controls.set(this.options.auth!.user, { resolve, reject });
    });
  });
  const requests = Array.from({ length: 6 }, (_, index) =>
    service.folders({ ...credentials, address: account(index + 1) }),
  );
  const completed = Promise.allSettled(requests);
  await flush();
  assert.deepEqual(order, [1, 2, 3, 4].map(account));
  assert.equal(connected.size, 4);
  controls.get(account(1))!.resolve([]);
  await flush();
  assert.deepEqual(order, [1, 2, 3, 4, 5, 6].map(account));
  assert.equal(connected.size, 4);
  controls.get(account(2))!.reject(new Error('Synthetic operation failure'));
  await flush();
  const seventh = service.folders({ ...credentials, address: account(7) });
  await flush();
  assert.equal(order.at(-1), account(7));
  assert.equal(connected.size, 4);
  for (const number of [3, 4, 6, 7]) controls.get(account(number))!.resolve([]);
  assert.deepEqual(
    (await completed).map((result) => result.status),
    ['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'rejected', 'fulfilled'],
  );
  assert.deepEqual(await seventh, []);
  assert.equal(peak, 4);
  assert.equal(connected.size, 0);
});

test('IMAP queue bounds waiting requests and expires them without opening a connection or retrying', async () => {
  const service = provider();
  const releases: ((folders: ListResponse[]) => void)[] = [];
  let connections = 0;
  mock.method(ImapFlow.prototype, 'connect', async () => {
    connections++;
  });
  mock.method(ImapFlow.prototype, 'close', () => {});
  mock.method(
    ImapFlow.prototype,
    'list',
    () => new Promise<ListResponse[]>((resolve) => releases.push(resolve)),
  );
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const requests = Array.from({ length: 24 }, () => service.folders(credentials));
    const completed = Promise.allSettled(requests);
    await flush();
    assert.equal(connections, 4);
    await assert.rejects(
      service.folders(credentials),
      (error: unknown) => error instanceof MailProviderError && error.kind === 'connection',
    );
    mock.timers.tick(5000);
    await flush();
    const queued = await Promise.allSettled(requests.slice(4));
    assert.equal(queued.length, 20);
    for (const result of queued) {
      assert.equal(result.status, 'rejected');
      if (result.status === 'rejected') assert.equal(result.reason.kind, 'timeout');
    }
    assert.equal(connections, 4);
    for (const release of releases) release([]);
    const results = await completed;
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 4);
    const next = service.folders(credentials);
    await flush();
    assert.equal(connections, 5);
    releases.at(-1)!([]);
    assert.deepEqual(await next, []);
  } finally {
    mock.timers.reset();
  }
});
test('mail provider accepts only a fixed DNS hostname and verified implicit TLS ports', () => {
  for (const host of [
    '127.0.0.1',
    'http://mail.example.com',
    'mail.example.com/path',
    'user:password@mail.example.com',
    'localhost',
    'mail..example.com',
  ]) {
    assert.throws(() => createImapSmtpProvider({ host }), MailProviderError);
  }
  assert.throws(
    () => createImapSmtpProvider({ host: 'mail.example.com', imapPort: 143 }),
    MailProviderError,
  );
  assert.throws(
    () => createImapSmtpProvider({ host: 'mail.example.com', smtpPort: 25 }),
    MailProviderError,
  );
});
test('received HTML retains formatting but removes active content, tracking and unsafe links', () => {
  const output = sanitizeMailHtml(
    '<p style="color:#123456;background-image:url(https://tracker.invalid/a)">Hello <b>teacher</b></p><script>alert(1)</script><img src="https://tracker.invalid/pixel" onerror="alert(1)"><svg><script>alert(2)</script></svg><iframe src="https://tracker.invalid/frame"></iframe><form action="https://tracker.invalid"><input></form><a href="javascript:alert(1)">bad</a><a href="https://almahdifoundation.org.uk">site</a>',
  );
  assert.match(output, /<b>teacher<\/b>/);
  assert.match(output, /color:#123456/);
  assert.match(output, /target="_blank"/);
  assert.match(output, /rel="noopener noreferrer nofollow"/);
  assert.doesNotMatch(
    output,
    /<script|<img|<svg|<iframe|<form|<input|javascript:|onerror|tracker\.invalid|background-image/i,
  );
  assert.equal(safeMailFilename('../report\r\n.pdf'), '.._report  .pdf');
  assert.throws(
    () => sanitizeMailHtml('&'.repeat(220000)),
    (error: unknown) => error instanceof MailProviderError && error.kind === 'limit',
  );
});
test('MIME composition preserves the fixed From identity, recipients, reply headers and attachment bytes without leaking Bcc', async () => {
  const raw = await provider().compose(
    credentials,
    {
      to: ['parent@example.invalid'],
      cc: [],
      bcc: ['private@example.invalid'],
      subject: 'Sunday preparation',
      text: 'Please bring your workbook.',
      inReplyTo: '<original@example.invalid>',
      references: ['<original@example.invalid>'],
      attachments: [
        {
          name: 'workbook.txt',
          contentType: 'text/plain',
          dataBase64: Buffer.from('Synthetic workbook').toString('base64'),
        },
      ],
    },
    '<operation@almahdifoundation.co.uk>',
  );
  const message = await PostalMime.parse(raw);
  assert.equal(message.from?.address, credentials.address);
  assert.equal(message.messageId, '<operation@almahdifoundation.co.uk>');
  assert.equal(message.inReplyTo, '<original@example.invalid>');
  assert.equal(message.text?.trim(), 'Please bring your workbook.');
  assert.equal(message.html, undefined);
  assert.equal(message.attachments[0]?.filename, 'workbook.txt');
  assert.equal(
    Buffer.from(message.attachments[0]!.content as ArrayBuffer).toString(),
    'Synthetic workbook',
  );
  assert.doesNotMatch(raw.toString(), /^Bcc:|private@example\.invalid/im);
});
test('rich MIME has safe HTML and canonical plain alternatives, preserves attachments and keeps Bcc off the wire', async () => {
  const raw = await provider().compose(
    credentials,
    {
      to: ['parent@example.invalid'],
      cc: ['teacher2@example.invalid'],
      bcc: ['private@example.invalid'],
      subject: 'Formatted Sunday preparation',
      text: 'A forged alternative that must not be sent',
      html: '<p>Hello <strong>family</strong>.</p><ul><li>Bring a workbook</li></ul><p><a href="https://example.invalid/guide">Read the guide</a></p><img src="https://tracker.invalid"><script>attack()</script>',
      inReplyTo: '<original@example.invalid>',
      references: ['<original@example.invalid>'],
      attachments: [
        {
          name: 'workbook.txt',
          contentType: 'text/plain',
          dataBase64: Buffer.from('Synthetic workbook').toString('base64'),
        },
      ],
    },
    '<rich-operation@almahdifoundation.co.uk>',
  );
  const message = await PostalMime.parse(raw);
  assert.equal(message.from?.address, credentials.address);
  assert.equal(message.messageId, '<rich-operation@almahdifoundation.co.uk>');
  assert.equal(message.inReplyTo, '<original@example.invalid>');
  assert.match(raw.toString(), /Content-Type: multipart\/mixed/i);
  assert.match(raw.toString(), /Content-Type: multipart\/alternative/i);
  assert.equal(
    message.text?.replace(/\r\n/g, '\n').trim(),
    'Hello family.\n\n * Bring a workbook\n\nRead the guide [https://example.invalid/guide]',
  );
  assert.equal(
    message.html?.trim(),
    '<p>Hello <strong>family</strong>.</p><ul><li>Bring a workbook</li></ul><p><a href="https://example.invalid/guide">Read the guide</a></p>',
  );
  assert.equal(
    Buffer.from(message.attachments[0].content as ArrayBuffer).toString(),
    'Synthetic workbook',
  );
  assert.doesNotMatch(
    raw.toString(),
    /private@example\.invalid|^Bcc:|tracker\.invalid|attack\(\)|forged alternative/im,
  );
});

test('compose rejects a rich body whose generated plain alternative exceeds the byte limit', async () => {
  await assert.rejects(
    provider().compose(
      credentials,
      {
        to: ['parent@example.invalid'],
        cc: [],
        bcc: [],
        subject: 'Too large',
        text: '',
        html: '<p>' + 'ا'.repeat(100_001) + '</p>',
        attachments: [],
      },
      '<large-operation@almahdifoundation.co.uk>',
    ),
    (error: unknown) => error instanceof MailProviderError && error.kind === 'limit',
  );
});
test('UIDVALIDITY mismatch is rejected before any fetch or flag mutation', async () => {
  imap(101, 8n);
  let calls = 0;
  mock.method(ImapFlow.prototype, 'fetchOne', async () => {
    calls++;
    return false;
  });
  mock.method(ImapFlow.prototype, 'messageFlagsAdd', async () => {
    calls++;
    return true;
  });
  await assert.rejects(
    provider().flags(credentials, reference, { seen: true }),
    (error: unknown) => error instanceof MailProviderError && error.kind === 'stale',
  );
  assert.equal(calls, 0);
});
test('search is bounded to a UID window, uses newest-first pages and preserves earlier-search continuation', async () => {
  imap(10001);
  let searched: SearchObject | undefined;
  mock.method(ImapFlow.prototype, 'search', async (query: SearchObject) => {
    searched = query;
    return Array.from({ length: 40 }, (_v, i) => 9961 + i);
  });
  mock.method(ImapFlow.prototype, 'fetchAll', async (range: number[]) =>
    range.map(
      (uid) =>
        ({
          seq: uid,
          uid,
          envelope: { subject: 'Sunday', messageId: `<${uid}@example.invalid>` },
          flags: new Set(),
          size: 100,
        }) as FetchMessageObject,
    ),
  );
  const page = await provider().messages(credentials, {
    folder: 'INBOX',
    query: 'Sunday',
    unread: true,
  });
  assert.equal(searched?.uid, '5001:10000');
  assert.equal(searched?.text, 'Sunday');
  assert.equal(searched?.seen, false);
  assert.equal(page.messages.length, 30);
  assert.equal(page.messages[0]?.reference.uid, 10000);
  assert.equal(page.nextCursor, '9970');
  assert.equal(page.hasMore, true);
  mock.restoreAll();
  imap(10001);
  mock.method(ImapFlow.prototype, 'search', async () => []);
  const empty = await provider().messages(credentials, { folder: 'INBOX', query: 'older' });
  assert.equal(empty.messages.length, 0);
  assert.equal(empty.nextCursor, '5000');
  assert.equal(empty.hasMore, true);
});
test('oversized and truncated sources are rejected before parsing or returning an attachment', async () => {
  imap();
  let fetches = 0;
  mock.method(ImapFlow.prototype, 'fetchOne', async () => {
    fetches++;
    return { seq: 1, uid: 100, size: MAIL_MAX_SOURCE_BYTES + 1 };
  });
  await assert.rejects(
    provider().message(credentials, reference),
    (error: unknown) => error instanceof MailProviderError && error.kind === 'limit',
  );
  assert.equal(fetches, 1);
  mock.restoreAll();
  imap();
  mock.method(
    ImapFlow.prototype,
    'fetchOne',
    async (_uid: SequenceString, query: FetchQueryObject) =>
      query.source
        ? { seq: 1, uid: 100, source: Buffer.from('partial') }
        : { seq: 1, uid: 100, size: 100 },
  );
  await assert.rejects(
    provider().attachment(credentials, reference, '0'),
    (error: unknown) => error instanceof MailProviderError && error.kind === 'limit',
  );
});
test('a complete received message returns safe HTML and Reply-To while keeping received attachments as downloads', async () => {
  const raw = Buffer.from(
    'From: Sender <sender@example.invalid>\r\nTo: teacher@almahdifoundation.co.uk\r\nReply-To: reply@example.invalid\r\nSubject: Sunday\r\nMessage-ID: <original@example.invalid>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Hello</p><img src="https://tracker.invalid/pixel"><script>alert(1)</script>',
  );
  imap();
  mock.method(
    ImapFlow.prototype,
    'fetchOne',
    async (_uid: SequenceString, query: FetchQueryObject) =>
      query.source
        ? { seq: 1, uid: 100, source: raw }
        : { seq: 1, uid: 100, size: raw.length, envelope: { subject: 'Sunday' }, flags: new Set() },
  );
  const result = await provider().message(credentials, reference);
  assert.equal(result.replyTo?.[0]?.address, 'reply@example.invalid');
  assert.match(result.text, /Hello/);
  assert.equal(result.remoteContentBlocked, true);
  assert.doesNotMatch(result.html || '', /script|tracker|<img/);
  assert.equal(result.attachments.length, 0);
});
