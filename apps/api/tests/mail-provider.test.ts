import test, { afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  ImapFlow,
  type FetchMessageObject,
  type FetchQueryObject,
  type SequenceString,
  type SearchObject,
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
  assert.equal(message.attachments[0]?.filename, 'workbook.txt');
  assert.equal(
    Buffer.from(message.attachments[0]!.content as ArrayBuffer).toString(),
    'Synthetic workbook',
  );
  assert.doesNotMatch(raw.toString(), /^Bcc:|private@example\.invalid/im);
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
