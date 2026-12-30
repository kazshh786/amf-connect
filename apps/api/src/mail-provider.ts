import {
  ImapFlow,
  type FetchMessageObject,
  type MessageStructureObject,
  type SearchObject,
} from 'imapflow';
import nodemailer from 'nodemailer';
import PostalMime, { type Address, type Attachment, type Email } from 'postal-mime';
import sanitizeHtml from 'sanitize-html';
import { compile as compileText } from 'html-to-text';
import { isIP } from 'node:net';
import { normalizeOutgoingMailDraft } from './mail-content.js';
import type {
  MailAddress,
  MailDraftInput,
  MailFolderRole,
  MailMessage,
  MailReference,
  MailSummary,
} from '../../../packages/contracts/src/mail.js';
import {
  MAIL_DOMAIN,
  MAIL_MAX_SOURCE_BYTES,
  MAIL_MAX_SEND_BYTES,
  MailProviderError,
  type MailCredentials,
  type MailProvider,
} from './mail-provider-types.js';

const MAX_ACTIVE = 4;
const MAX_WAITING = 20;
const SLOT_WAIT_MS = 5000;
const SEARCH_WINDOW = 5000;
const PAGE_SIZE = 30;
const mailPlainText = compileText({
  wordwrap: 100,
  limits: { maxInputLength: 1024 * 1024, maxDepth: 40, maxChildNodes: 2000, maxBaseElements: 1 },
  selectors: [{ selector: 'a', options: { hideLinkHrefIfSameAsText: true } }],
});
const clean = (value: string, max = 255) =>
  value
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .slice(0, max)
    .trim();
export const safeMailFilename = (value: string) =>
  clean(value, 180).replace(/[\\/]/g, '_') || 'attachment';
const date = (value?: string | Date) =>
  value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toISOString() : '';
const ids = (value?: string) => (value?.match(/<[^<>\s\u0000-\u001f]{1,900}>/g) || []).slice(-40);
const addresses = (items: { address?: string; name?: string }[] = []): MailAddress[] =>
  items
    .slice(0, 100)
    .filter((v) => v.address)
    .map((v) => ({ address: clean(v.address!, 254), name: clean(v.name || '', 120) }));
const flatten = (items: Address[] = []): MailAddress[] =>
  addresses(items.flatMap((item) => item.group || [item]));

/** Produces passive formatting only. The UI adds a second, opaque-origin sandbox boundary. */
export function sanitizeMailHtml(value: string): string {
  if (Buffer.byteLength(value) > 1024 * 1024)
    throw new MailProviderError(
      'limit',
      'This message is too large to display safely. Open it in your other mail client.',
    );
  const output = sanitizeHtml(value, {
    allowedTags: [
      'p',
      'br',
      'div',
      'span',
      'strong',
      'b',
      'em',
      'i',
      'u',
      's',
      'blockquote',
      'pre',
      'code',
      'ul',
      'ol',
      'li',
      'hr',
      'h1',
      'h2',
      'h3',
      'h4',
      'table',
      'thead',
      'tbody',
      'tr',
      'td',
      'th',
      'a',
    ],
    allowedAttributes: {
      '*': ['style'],
      a: ['href', 'title', 'target', 'rel'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['https', 'http', 'mailto'],
    allowProtocolRelative: false,
    allowedStyles: {
      '*': {
        color: [/^#[0-9a-f]{3,8}$/i, /^rgba?\([\d,. %]+\)$/i, /^[a-z]{3,20}$/i],
        'background-color': [/^#[0-9a-f]{3,8}$/i, /^rgba?\([\d,. %]+\)$/i, /^[a-z]{3,20}$/i],
        'font-weight': [/^(normal|bold|[1-9]00)$/],
        'font-style': [/^(normal|italic)$/],
        'text-align': [/^(left|right|center|justify)$/],
        'text-decoration': [/^(none|underline|line-through)$/],
        'white-space': [/^(normal|pre-wrap|pre-line)$/],
        'border-collapse': [/^(collapse|separate)$/],
      },
    },
    transformTags: {
      a: (_tag, attrs) => ({
        tagName: 'a',
        attribs: { ...attrs, target: '_blank', rel: 'noopener noreferrer nofollow' },
      }),
    },
    enforceHtmlBoundary: false,
    parser: { lowerCaseTags: true },
  });
  if (Buffer.byteLength(output) > 1024 * 1024)
    throw new MailProviderError(
      'limit',
      'This message is too large to display safely. Open it in your other mail client.',
    );
  return output;
}

function providerError(error: unknown, sending = false): MailProviderError {
  if (error instanceof MailProviderError) return error;
  const item = error as {
    code?: string;
    name?: string;
    authenticationFailed?: boolean;
    responseCode?: number;
    command?: string;
  };
  const code = String(item?.code || '');
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/.test(code))
    return new MailProviderError(
      'certificate',
      'The mail server certificate could not be verified. Ask administration to repair the secure mail connection.',
    );
  if (item?.authenticationFailed || code === 'EAUTH' || item?.name === 'AuthenticationFailure')
    return new MailProviderError(
      'authentication',
      'The mailbox address or password was not accepted. Check your mailbox credentials.',
    );
  if (sending) {
    // A definitive 4xx/5xx is a rejection; a timeout/lost final acknowledgement is not.
    if (item?.responseCode && item.responseCode >= 400 && item.responseCode <= 599)
      return new MailProviderError(
        'rejected',
        'The outgoing mail server rejected this submission.',
      );
    return new MailProviderError(
      'unknown',
      'The outgoing server did not confirm the outcome. Do not resend automatically. Check the sending status and your Sent folder.',
    );
  }
  if (/TIMEOUT|TimedOut|ETIMEDOUT|ETIMEOUT/i.test(code))
    return new MailProviderError(
      'timeout',
      'The mail server took too long to respond. Your saved drafts have been kept.',
    );
  if (/MAX|Limit|TooLarge/i.test(code))
    return new MailProviderError(
      'limit',
      'The message exceeded the safe display limit. Open it in your other mail client.',
    );
  return new MailProviderError(
    'connection',
    'The mailbox could not be reached securely. Try refreshing, or check with administration.',
  );
}

function hasAttachment(node?: MessageStructureObject, depth = 0): boolean {
  if (!node || depth > 16) return false;
  return (
    node.disposition?.toLowerCase() === 'attachment' ||
    Boolean(node.dispositionParameters?.filename || node.parameters?.name) ||
    Boolean(node.childNodes?.slice(0, 100).some((child) => hasAttachment(child, depth + 1)))
  );
}
function summary(item: FetchMessageObject, folder: string, uidValidity: string): MailSummary {
  const envelope = item.envelope || {};
  const header = item.headers?.toString('utf8').replace(/\r?\n[ \t]+/g, ' ') || '';
  const references = ids(header.match(/^References:\s*(.*)$/im)?.[1]);
  const messageId = ids(envelope.messageId)[0];
  const inReplyTo = ids(envelope.inReplyTo)[0];
  return {
    reference: { folder, uidValidity, uid: item.uid },
    messageId,
    inReplyTo,
    references,
    threadKey: item.threadId
      ? `provider:${item.threadId}`
      : references[0] || inReplyTo || messageId,
    from: addresses(envelope.from),
    to: addresses(envelope.to),
    cc: addresses(envelope.cc),
    subject: clean(envelope.subject || '(No subject)', 400),
    date: date(envelope.date) || date(item.internalDate),
    seen: Boolean(item.flags?.has('\\Seen')),
    flagged: Boolean(item.flags?.has('\\Flagged')),
    hasAttachments: hasAttachment(item.bodyStructure),
    size: item.size || 0,
  };
}
function attachmentBytes(attachment: Attachment): Buffer {
  return typeof attachment.content === 'string'
    ? Buffer.from(attachment.content, attachment.encoding === 'base64' ? 'base64' : 'utf8')
    : Buffer.from(attachment.content as Uint8Array);
}
const roleFor = (path: string, specialUse?: string): MailFolderRole => {
  if (path.toUpperCase() === 'INBOX' || specialUse === '\\Inbox') return 'inbox';
  const roles: Record<string, MailFolderRole> = {
    '\\Sent': 'sent',
    '\\Drafts': 'drafts',
    '\\Trash': 'trash',
    '\\Junk': 'junk',
    '\\Archive': 'archive',
    '\\All': 'archive',
  };
  return roles[specialUse || ''] || 'other';
};

export function createImapSmtpProvider(options: {
  host: string;
  imapPort?: number;
  smtpPort?: number;
}): MailProvider {
  const host = options.host.trim().toLowerCase();
  if (
    isIP(host) ||
    !/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host) ||
    !host.includes('.') ||
    host.includes('..') ||
    (options.imapPort !== undefined && options.imapPort !== 993) ||
    (options.smtpPort !== undefined && options.smtpPort !== 465)
  )
    throw new MailProviderError(
      'configuration',
      'Staff mail requires a fixed DNS hostname and verified TLS on ports 993 and 465.',
    );
  let active = 0;
  type SlotWaiter = {
    resolve: (release: () => void) => void;
    reject: (error: MailProviderError) => void;
    timer: NodeJS.Timeout;
  };
  const waiting: SlotWaiter[] = [];
  function grantSlot(): () => void {
    active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active--;
      while (active < MAX_ACTIVE && waiting.length) {
        const next = waiting.shift()!;
        clearTimeout(next.timer);
        next.resolve(grantSlot());
      }
    };
  }
  async function acquireSlot(): Promise<() => void> {
    if (active < MAX_ACTIVE && !waiting.length) return grantSlot();
    if (waiting.length >= MAX_WAITING)
      throw new MailProviderError('connection', 'Email is busy. Please try again in a moment.');
    return new Promise((resolve, reject) => {
      const entry: SlotWaiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = waiting.indexOf(entry);
          if (index === -1) return;
          waiting.splice(index, 1);
          reject(new MailProviderError('timeout', 'Email is busy. Please refresh in a moment.'));
        }, SLOT_WAIT_MS),
      };
      waiting.push(entry);
    });
  }
  const tls = { rejectUnauthorized: true, minVersion: 'TLSv1.2' as const, servername: host };
  function smtp(credentials: MailCredentials) {
    return nodemailer.createTransport({
      host,
      port: 465,
      secure: true,
      tls,
      auth: { user: credentials.address, pass: credentials.password },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 20000,
      disableFileAccess: true,
      disableUrlAccess: true,
      logger: false,
      debug: false,
      name: `mail.${MAIL_DOMAIN}`,
      pool: false,
    });
  }
  async function withImap<T>(
    credentials: MailCredentials,
    fn: (client: ImapFlow) => Promise<T>,
  ): Promise<T> {
    // Wait before constructing a client. Queued requests create no connection,
    // protocol logger or I/O deadline, and every granted slot has one release.
    const release = await acquireSlot();
    let client: ImapFlow | undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      client = new ImapFlow({
        host,
        port: 993,
        secure: true,
        tls,
        servername: host,
        auth: { user: credentials.address, pass: credentials.password },
        logger: false,
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 12000,
        disableAutoIdle: true,
        disableCompression: true,
        maxLineLength: 1024 * 1024,
        maxLiteralSize: MAIL_MAX_SOURCE_BYTES + 1,
        maxResponseSize: MAIL_MAX_SOURCE_BYTES + 2 * 1024 * 1024,
      });
      const connected = client;
      connected.on('error', () => {}); // Return redacted errors, never raw protocol logs.
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          try {
            connected.close();
          } catch {
            /* The deadline must still reject. */
          }
          reject(
            new MailProviderError(
              'timeout',
              'The mail server took too long to respond. Refresh to check the latest state.',
            ),
          );
        }, 22000);
      });
      return await Promise.race([
        (async () => {
          await connected.connect();
          return fn(connected);
        })(),
        deadline,
      ]);
    } catch (error) {
      throw providerError(error);
    } finally {
      clearTimeout(timer);
      try {
        client?.close();
      } finally {
        release();
      }
    }
  }
  async function selected<T>(
    client: ImapFlow,
    folder: string,
    validity: string | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    const lock = await client.getMailboxLock(folder);
    try {
      if (!client.mailbox)
        throw new MailProviderError(
          'missing',
          'This folder is no longer available. Refresh the folder list.',
        );
      if (validity !== undefined && String(client.mailbox.uidValidity) !== validity)
        throw new MailProviderError(
          'stale',
          'This folder changed on the mail server. Refresh before opening or changing its messages.',
        );
      return await fn();
    } finally {
      lock.release();
    }
  }
  async function existing(client: ImapFlow, reference: MailReference) {
    const item = await client.fetchOne(
      reference.uid,
      {
        uid: true,
        flags: true,
        envelope: true,
        internalDate: true,
        size: true,
        bodyStructure: true,
        headers: ['References'],
      },
      { uid: true },
    );
    if (!item || item.uid !== reference.uid)
      throw new MailProviderError(
        'missing',
        'This email is no longer in that folder. Refresh to see its current location.',
      );
    return item;
  }
  async function parsed(
    client: ImapFlow,
    reference: MailReference,
  ): Promise<{ item: FetchMessageObject; parsed: Email }> {
    const item = await existing(client, reference);
    if (!item.size || item.size > MAIL_MAX_SOURCE_BYTES)
      throw new MailProviderError(
        'limit',
        'This email exceeds the 20 MB display limit. Open it in your other mail client.',
      );
    const raw = await client.fetchOne(
      reference.uid,
      { source: { start: 0, maxLength: MAIL_MAX_SOURCE_BYTES + 1 } },
      { uid: true },
    );
    if (
      !raw ||
      !raw.source ||
      raw.uid !== reference.uid ||
      raw.source.length !== item.size ||
      raw.source.length > MAIL_MAX_SOURCE_BYTES
    )
      throw new MailProviderError(
        'limit',
        'The complete email could not be downloaded safely. Please refresh or use your other mail client.',
      );
    let result: Email;
    try {
      result = await PostalMime.parse(raw.source, {
        maxNestingDepth: 24,
        maxHeadersSize: 256 * 1024,
        maxPartCount: 250,
        maxRfc822NestingDepth: 1,
        maxForwardedAddresses: 200,
        forceRfc822Attachments: true,
        attachmentEncoding: 'arraybuffer',
      });
    } catch {
      throw new MailProviderError(
        'limit',
        'This email has an unsupported or overly complex format. Open it in your other mail client.',
      );
    }
    return { item, parsed: result };
  }
  return {
    async verify(credentials) {
      await withImap(credentials, async () => {});
      const transport = smtp(credentials);
      try {
        await transport.verify();
      } catch (error) {
        throw providerError(error);
      } finally {
        transport.close();
      }
    },
    folders: (credentials) =>
      withImap(credentials, async (client) => {
        const folders = await client.list({ statusQuery: { messages: true, unseen: true } });
        if (folders.length > 500)
          throw new MailProviderError(
            'limit',
            'This mailbox has more folders than this view supports. Please use your other mail client to organise them.',
          );
        return folders
          .filter((folder) => !folder.flags.has('\\Noselect'))
          .map((folder) => ({
            path: folder.path,
            name: clean(folder.name),
            role: roleFor(folder.path, folder.specialUse),
            unread: folder.status?.unseen || 0,
            total: folder.status?.messages || 0,
          }));
      }),
    messages: (credentials, query) =>
      withImap(credentials, (client) =>
        selected(client, query.folder, undefined, async () => {
          const mailbox = client.mailbox!;
          if (!mailbox) throw new MailProviderError('missing', 'Folder unavailable.');
          const validity = String(mailbox.uidValidity);
          const upper = Math.min(
            Number(mailbox.uidNext) - 1,
            query.cursor ? Number(query.cursor) : Number.MAX_SAFE_INTEGER,
          );
          if (upper < 1 || !mailbox.exists)
            return { messages: [], uidValidity: validity, hasMore: false };
          const lower = Math.max(1, upper - SEARCH_WINDOW + 1);
          const search: SearchObject = {
            uid: `${lower}:${upper}`,
            deleted: false,
            ...(query.unread ? { seen: false } : {}),
            ...(query.flagged ? { flagged: true } : {}),
            ...(query.query ? { text: query.query } : {}),
          };
          const found = await client.search(search, { uid: true, strict: true });
          if (!Array.isArray(found))
            throw new MailProviderError(
              'connection',
              'The mail server could not complete this search.',
            );
          const matches = found
            .filter((uid) => Number.isSafeInteger(uid) && uid >= lower && uid <= upper)
            .sort((a, b) => b - a);
          const page = matches.slice(0, PAGE_SIZE);
          const items = page.length
            ? await client.fetchAll(
                page,
                {
                  uid: true,
                  envelope: true,
                  flags: true,
                  size: true,
                  internalDate: true,
                  bodyStructure: true,
                  headers: ['References'],
                  threadId: true,
                },
                { uid: true },
              )
            : [];
          const next = matches.length > PAGE_SIZE ? page[page.length - 1]! - 1 : lower - 1;
          return {
            messages: items
              .filter((item) => page.includes(item.uid))
              .sort((a, b) => b.uid - a.uid)
              .map((item) => summary(item, query.folder, validity)),
            uidValidity: validity,
            hasMore: next >= 1,
            ...(next >= 1 ? { nextCursor: String(next) } : {}),
          };
        }),
      ),
    message: (credentials, reference) =>
      withImap(credentials, (client) =>
        selected(client, reference.folder, reference.uidValidity, async () => {
          const { item, parsed: message } = await parsed(client, reference);
          if (Buffer.byteLength(message.text || '') > 1024 * 1024)
            throw new MailProviderError(
              'limit',
              'The email text is too large to display safely. Open it in your other mail client.',
            );
          const safeHtml = message.html ? sanitizeMailHtml(message.html) : undefined;
          const plainText = message.text || (safeHtml ? mailPlainText(safeHtml) : '');
          if (Buffer.byteLength(plainText) > 1024 * 1024)
            throw new MailProviderError(
              'limit',
              'The email text is too large to display safely. Open it in your other mail client.',
            );
          const result: MailMessage = {
            ...summary(item, reference.folder, reference.uidValidity),
            replyTo: flatten(message.replyTo),
            text: plainText,
            ...(safeHtml ? { html: safeHtml } : {}),
            attachments: message.attachments.map((file, index) => ({
              id: String(index),
              name: safeMailFilename(file.filename || 'attachment'),
              contentType: clean(file.mimeType || 'application/octet-stream', 100),
              size: attachmentBytes(file).length,
            })),
            remoteContentBlocked: Boolean(
              message.html &&
              /<(?:img|iframe|object|script|form)|url\s*\(|@import/i.test(message.html),
            ),
          };
          return result;
        }),
      ),
    attachment: (credentials, reference, attachmentId) =>
      withImap(credentials, (client) =>
        selected(client, reference.folder, reference.uidValidity, async () => {
          const { parsed: message } = await parsed(client, reference);
          const index = Number(attachmentId);
          const file =
            Number.isSafeInteger(index) && String(index) === attachmentId
              ? message.attachments[index]
              : undefined;
          if (!file) throw new MailProviderError('missing', 'This attachment could not be found.');
          return {
            name: safeMailFilename(file.filename || 'attachment'),
            contentType: 'application/octet-stream',
            data: attachmentBytes(file),
          };
        }),
      ),
    flags: (credentials, reference, change) =>
      withImap(credentials, (client) =>
        selected(client, reference.folder, reference.uidValidity, async () => {
          await existing(client, reference);
          for (const [key, flag] of [
            ['seen', '\\Seen'],
            ['flagged', '\\Flagged'],
          ] as const) {
            if (change[key] !== undefined) {
              const ok = change[key]
                ? await client.messageFlagsAdd(reference.uid, [flag], { uid: true })
                : await client.messageFlagsRemove(reference.uid, [flag], { uid: true });
              if (!ok)
                throw new MailProviderError(
                  'connection',
                  'The mail server did not confirm the flag change. Refresh to check the latest state.',
                );
            }
          }
        }),
      ),
    move: (credentials, reference, destination) =>
      withImap(credentials, async (client) => {
        const folders = await client.list();
        if (
          !folders.some((folder) => folder.path === destination && !folder.flags.has('\\Noselect'))
        )
          throw new MailProviderError('missing', 'Choose an existing destination folder.');
        await selected(client, reference.folder, reference.uidValidity, async () => {
          await existing(client, reference);
          const moved = await client.messageMove(reference.uid, destination, { uid: true });
          if (!moved)
            throw new MailProviderError(
              'connection',
              'The mail server did not confirm the move. Refresh before trying again.',
            );
        });
      }),
    createFolder: (credentials, name) =>
      withImap(credentials, async (client) => {
        await client.mailboxCreate(name);
      }),
    async compose(credentials, message: MailDraftInput, messageId) {
      const body = normalizeOutgoingMailDraft(message);
      const transport = nodemailer.createTransport({
        streamTransport: true,
        buffer: true,
        newline: 'windows',
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      // StreamTransport deliberately retains Bcc headers, so never put Bcc into
      // this wire message. The explicit SMTP envelope contains all recipients.
      const result = await transport.sendMail({
        from: { address: credentials.address, name: credentials.displayName },
        to: message.to,
        cc: message.cc,
        subject: message.subject,
        text: body.text,
        ...(body.html !== undefined ? { html: body.html } : {}),
        messageId,
        inReplyTo: message.inReplyTo,
        references: message.references,
        date: new Date(),
        attachments: message.attachments.map((file) => ({
          filename: safeMailFilename(file.name),
          contentType: file.contentType,
          content: Buffer.from(file.dataBase64, 'base64'),
          contentDisposition: 'attachment',
        })),
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      if (!Buffer.isBuffer(result.message))
        throw new MailProviderError(
          'configuration',
          'The mail composer did not return a complete message.',
        );
      const raw = result.message;
      if (raw.length > MAIL_MAX_SEND_BYTES)
        throw new MailProviderError(
          'limit',
          'The composed message exceeds the sending limit. Reduce its attachments.',
        );
      return raw;
    },
    async submit(credentials, raw, recipients) {
      const transport = smtp(credentials);
      try {
        const result = await transport.sendMail({
          envelope: { from: credentials.address, to: recipients },
          raw,
          signal: AbortSignal.timeout(35000),
          disableFileAccess: true,
          disableUrlAccess: true,
        });
        const accepted = (result.accepted || []).filter((v): v is string => typeof v === 'string');
        const rejected = (result.rejected || []).filter((v): v is string => typeof v === 'string');
        if (!accepted.length)
          throw new MailProviderError(
            'rejected',
            'The outgoing mail server did not accept any recipients.',
          );
        return { accepted, rejected };
      } catch (error) {
        throw providerError(error, true);
      } finally {
        transport.close();
      }
    },
    saveSent: async (credentials, raw, bcc = []) => {
      try {
        await withImap(credentials, async (client) => {
          const folders = await client.list();
          const sent = folders.find((folder) => folder.specialUse === '\\Sent');
          if (!sent)
            throw new MailProviderError(
              'missing',
              'The mail server has no Sent folder configured.',
            );
          // The wire MIME omits Bcc. Only the authenticated sender's private copy includes it.
          if (bcc.some((address) => /[\r\n\0]/.test(address)))
            throw new MailProviderError('configuration', 'Invalid private-copy recipient header.');
          const copy = bcc.length
            ? Buffer.concat([Buffer.from('Bcc: ' + bcc.join(',\r\n ') + '\r\n'), raw])
            : raw;
          const saved = await client.append(sent.path, copy, ['\\Seen'], new Date());
          if (!saved)
            throw new MailProviderError(
              'unknown',
              'The mail server did not confirm the Sent-folder copy.',
            );
        });
      } catch (error) {
        if (
          error instanceof MailProviderError &&
          [
            'missing',
            'authentication',
            'certificate',
            'configuration',
            'limit',
            'rejected',
          ].includes(error.kind)
        )
          throw error;
        throw new MailProviderError(
          'unknown',
          'The mail server did not confirm whether the Sent-folder copy was saved. Refresh Sent before making another copy.',
        );
      }
    },
  };
}
