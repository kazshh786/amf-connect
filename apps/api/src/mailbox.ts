import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type {
  MailDraft,
  MailDraftInput,
  MailDraftSummary,
  MailSendAttempt,
  MailStatus,
} from '../../../packages/contracts/src/mail.js';
import type { Store, Query } from './store.js';
import { DomainError, ensure, type Account } from './types.js';
import {
  MAIL_MAX_HTML_BYTES,
  MAIL_MAX_TEXT_BYTES,
  normalizeOutgoingMailDraft,
} from './mail-content.js';
import {
  MAIL_DOMAIN,
  MAIL_MAX_ATTACHMENT_BYTES,
  MAIL_MAX_TOTAL_ATTACHMENT_BYTES,
  MAIL_MAX_ATTACHMENTS,
  MAIL_MAX_SOURCE_BYTES,
  MAIL_MAX_SEND_BYTES,
  MailProviderError,
  type MailCredentials,
  type MailProvider,
} from './mail-provider-types.js';

export interface MailboxOptions {
  provider?: MailProvider;
  key?: Buffer;
  sendEnabled?: boolean;
}
type Row = Record<string, unknown>;
type Connection = {
  accountId: string;
  mailbox: string;
  version: number;
  createdAt: string;
  generation: string;
  password: string;
  displayName: string;
  signature: string;
};
const MAX_DRAFTS = 50;
const MAX_DRAFT_BYTES = 32 * 1024 * 1024;
const MAX_MAIL_BYTES = 128 * 1024 * 1024;
const ATTEMPT_RESERVED_BYTES = 24 * 1024;
const STALE_SEND_MS = 120_000;
const noHeaderBreak = (value: string) => !/[\r\n\0]/.test(value);
const cleanHeader = z.string().max(255).refine(noHeaderBreak, 'Line breaks are not allowed here.');
const folder = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => !/[\x00-\x1f\x7f]/.test(value));
const identifier = z.string().uuid();
const positiveVersion = z.number().int().positive().max(2147483647);
const address = z
  .string()
  .trim()
  .email()
  .max(254)
  .refine((v) => noHeaderBreak(v) && /^[\x21-\x7e]+$/.test(v))
  .transform((v) => v.toLowerCase());
const reference = z
  .object({
    folder,
    uidValidity: z.string().regex(/^\d{1,20}$/),
    uid: z.coerce.number().int().positive().max(4294967295),
  })
  .strict();
const connectSchema = z
  .object({
    address: address.refine(
      (value) => value.endsWith('@' + MAIL_DOMAIN),
      'Use your Al Mahdi Foundation mailbox.',
    ),
    password: z
      .string()
      .min(1)
      .max(1024)
      .refine((value) => !/[\r\n\0]/.test(value)),
    displayName: z.string().trim().max(180).refine(noHeaderBreak).optional(),
    signature: z.string().max(8000).optional(),
  })
  .strict();
const profileSchema = z
  .object({
    displayName: z.string().trim().max(180).refine(noHeaderBreak),
    signature: z.string().max(8000),
  })
  .strict();
const attachmentSchema = z
  .object({
    name: z.string().min(1).max(180).refine(noHeaderBreak),
    contentType: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[a-zA-Z0-9!#$&^_.+\-]+\/[a-zA-Z0-9!#$&^_.+\-]+$/),
    dataBase64: z.string().max(Math.ceil(MAIL_MAX_ATTACHMENT_BYTES / 3) * 4),
  })
  .strict();
const messageId = z
  .string()
  .max(998)
  .regex(/^<[^<>\s\r\n]+@[^<>\s\r\n]+>$/);
const messageSchema = z
  .object({
    to: z.array(address).max(50),
    cc: z.array(address).max(50),
    bcc: z.array(address).max(50),
    subject: cleanHeader,
    text: z
      .string()
      .max(MAIL_MAX_TEXT_BYTES)
      .refine((value) => Buffer.byteLength(value, 'utf8') <= MAIL_MAX_TEXT_BYTES),
    html: z
      .string()
      .max(MAIL_MAX_HTML_BYTES)
      .refine((value) => Buffer.byteLength(value, 'utf8') <= MAIL_MAX_HTML_BYTES)
      .optional(),
    attachments: z.array(attachmentSchema).max(MAIL_MAX_ATTACHMENTS),
    inReplyTo: messageId.optional(),
    references: z.array(messageId).max(30).optional(),
  })
  .strict()
  .superRefine((message, context) => {
    const recipients = [...message.to, ...message.cc, ...message.bcc];
    if (recipients.length > 50 || new Set(recipients).size !== recipients.length)
      context.addIssue({
        code: 'custom',
        message: 'Use no more than 50 different recipients, with no duplicates.',
      });
    let total = 0;
    for (const file of message.attachments) {
      const bytes = Buffer.from(file.dataBase64, 'base64');
      if (
        !bytes.length ||
        bytes.length > MAIL_MAX_ATTACHMENT_BYTES ||
        bytes.toString('base64') !== file.dataBase64
      )
        context.addIssue({ code: 'custom', message: 'An attachment is invalid or exceeds 6 MiB.' });
      total += bytes.length;
    }
    if (total > MAIL_MAX_TOTAL_ATTACHMENT_BYTES)
      context.addIssue({ code: 'custom', message: 'Keep the combined attachments within 6 MiB.' });
  });
const saveDraftSchema = z
  .object({
    id: identifier.optional(),
    expectedVersion: positiveVersion.optional(),
    message: messageSchema,
  })
  .strict();
const sendSchema = z
  .object({ draftId: identifier, expectedVersion: positiveVersion, operationId: identifier })
  .strict();
const emptySchema = z.object({}).strict();

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  ensure(
    result.success,
    422,
    'Check the email fields, addresses and attachment limits, then try again.',
  );
  return result.data;
}
const timestamp = (value: unknown) => new Date(String(value)).toISOString();
const aad = (purpose: string, owner: string, mailbox: string, id: string, version: number) =>
  Buffer.from(JSON.stringify(['amf-mail-v1', purpose, owner, mailbox, id, version]));

// Standard authenticated encryption. Key material is supplied only by the server.
function seal(value: unknown, key: Buffer, context: Buffer): Buffer {
  return sealBytes(Buffer.from(JSON.stringify(value)), key, context);
}
function sealBytes(value: Buffer, key: Buffer, context: Buffer): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(context);
  const contents = Buffer.concat([cipher.update(value), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), contents]);
}
function sealAttempt(value: MailSendAttempt, key: Buffer, context: Buffer, final = false) {
  const json = Buffer.from(JSON.stringify(value));
  ensure(
    json.length <= ATTEMPT_RESERVED_BYTES,
    500,
    'Email submission details exceed the supported limit.',
  );
  if (final) return sealBytes(json, key, context);
  const reserved = Buffer.alloc(ATTEMPT_RESERVED_BYTES, 0x20);
  json.copy(reserved);
  return sealBytes(reserved, key, context);
}
function unseal<T>(value: unknown, key: Buffer, context: Buffer): T {
  const bytes = Buffer.from(value as Uint8Array);
  try {
    ensure(
      bytes.length >= 30 && bytes[0] === 1,
      503,
      'Your mailbox connection needs administrator attention.',
    );
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(1, 13));
    decipher.setAAD(context);
    decipher.setAuthTag(bytes.subarray(13, 29));
    return JSON.parse(
      Buffer.concat([decipher.update(bytes.subarray(29)), decipher.final()]).toString('utf8'),
    ) as T;
  } catch {
    throw new DomainError(503, 'Your mailbox connection needs administrator attention.');
  }
}
function safeProviderError(error: unknown): DomainError {
  if (error instanceof DomainError) return error;
  if (error instanceof MailProviderError) {
    const messages: Record<MailProviderError['kind'], [number, string]> = {
      configuration: [503, 'Email is not ready yet. Please contact your administrator.'],
      authentication: [
        401,
        'The mailbox did not accept these details. Check the mailbox address and password.',
      ],
      certificate: [
        503,
        'The email server certificate could not be verified. Please contact your administrator.',
      ],
      connection: [503, 'The email server could not be reached. Please try again shortly.'],
      timeout: [504, 'The email server took too long to respond. Please try again shortly.'],
      stale: [409, 'This mailbox changed. Refresh the message list before trying again.'],
      missing: [404, 'This email or folder is no longer available. Refresh the mailbox.'],
      limit: [413, 'This message or attachment exceeds the supported size limit.'],
      rejected: [
        422,
        'The email server rejected the request. Check the details before trying again.',
      ],
      unknown: [
        503,
        'The email server did not confirm the outcome. Refresh before taking another action.',
      ],
    };
    return new DomainError(...messages[error.kind]);
  }
  return new DomainError(
    503,
    'The email request could not be completed. Please try again shortly.',
  );
}

export async function registerMailboxRoutes(
  app: FastifyInstance,
  store: Store,
  authenticate: (request: FastifyRequest) => Promise<void>,
  options: MailboxOptions = {},
) {
  ensure(
    !options.key || options.key.length === 32,
    500,
    'The mailbox encryption key must contain exactly 32 bytes.',
  );
  const configured = Boolean(options.provider && options.key);
  const key = options.key;
  const provider = options.provider;
  const mutations = new Set<string>();
  const calls = new Map<string, number>();
  let activeCalls = 0;
  const route = { preHandler: authenticate };
  const connectLimit = app.createRateLimit({
    max: 8,
    timeWindow: '10 minutes',
    keyGenerator: (req) => 'mail-connect:' + req.amfAccount!.id,
  });
  const sendLimit = app.createRateLimit({
    max: 30,
    timeWindow: '1 hour',
    keyGenerator: (req) => 'mail-send:' + req.amfAccount!.id,
  });
  const available = () =>
    ensure(
      configured,
      503,
      'Staff email is not configured yet. Please contact your administrator.',
    );
  async function quotaLock(q: Query) {
    // This separate row serialises only short mail-storage transactions. The
    // UPDATE also detects a stale REPEATABLE READ snapshot under contention.
    const row = (
      await q(
        "UPDATE amf.metadata SET value=(value::bigint+1)::text WHERE key='mail_storage_revision' RETURNING key",
      )
    ).rows[0];
    ensure(row, 503, 'Staff email needs its database update before it can be used.');
  }
  async function quota(q: Query, extraBytes: number) {
    const usage = (
      await q(
        'SELECT coalesce((SELECT sum(octet_length(payload)) FROM amf.mail_connections),0)+coalesce((SELECT sum(octet_length(payload)) FROM amf.mail_drafts),0)+coalesce((SELECT sum(octet_length(result)) FROM amf.mail_send_attempts),0) AS bytes',
      )
    ).rows[0];
    ensure(
      Number(usage.bytes) + extraBytes <= MAX_MAIL_BYTES,
      413,
      'The staff email draft storage is full. Remove saved drafts you no longer need, or contact your administrator.',
    );
  }
  async function staff(owner: string, q: Query = store.query.bind(store)): Promise<Account> {
    const row = (await q('SELECT active,payload FROM amf.accounts WHERE id=$1', [owner])).rows[0];
    const account = row?.payload as Account | undefined;
    ensure(
      row?.active &&
        account?.active &&
        (account.roles.includes('admin') || account.roles.includes('teacher')),
      403,
      'An active staff account is required for email.',
    );
    return account;
  }
  async function connection(
    owner: string,
    q: Query = store.query.bind(store),
  ): Promise<Connection> {
    await staff(owner, q);
    available();
    const row = (await q('SELECT * FROM amf.mail_connections WHERE account_id=$1', [owner]))
      .rows[0];
    ensure(row, 409, 'Connect your staff mailbox to continue.');
    const mailbox = String(row.mailbox),
      version = Number(row.version);
    const profile = unseal<{
      password: string;
      displayName: string;
      signature: string;
      generation: string;
    }>(row.payload, key!, aad('connection', owner, mailbox, '', version));
    return { accountId: owner, mailbox, version, createdAt: timestamp(row.created_at), ...profile };
  }
  const credentials = (c: Connection): MailCredentials => ({
    address: c.mailbox,
    password: c.password,
    displayName: c.displayName,
  });
  async function stillCurrent(c: Connection, q: Query = store.query.bind(store)) {
    await staff(c.accountId, q);
    const row = (
      await q(
        'SELECT version,mailbox,created_at,payload FROM amf.mail_connections WHERE account_id=$1',
        [c.accountId],
      )
    ).rows[0];
    ensure(
      row &&
        Number(row.version) === c.version &&
        row.mailbox === c.mailbox &&
        timestamp(row.created_at) === c.createdAt,
      409,
      'Your mailbox connection changed. Refresh before continuing.',
    );
    const saved = unseal<{ generation: string }>(
      row.payload,
      key!,
      aad('connection', c.accountId, c.mailbox, '', c.version),
    );
    ensure(
      saved.generation === c.generation,
      409,
      'Your mailbox connection changed. Refresh before continuing.',
    );
  }
  async function providerCall<T>(owner: string, fn: () => Promise<T>, mapError = true): Promise<T> {
    ensure(
      (calls.get(owner) ?? 0) < 3 && activeCalls < 24,
      429,
      'Email is busy. Please wait a moment and try again.',
    );
    calls.set(owner, (calls.get(owner) ?? 0) + 1);
    activeCalls++;
    try {
      return await fn();
    } catch (error) {
      throw mapError ? safeProviderError(error) : error;
    } finally {
      activeCalls--;
      const remaining = (calls.get(owner) ?? 1) - 1;
      if (remaining) calls.set(owner, remaining);
      else calls.delete(owner);
    }
  }
  async function mutation<T>(owner: string, fn: () => Promise<T>): Promise<T> {
    ensure(
      !mutations.has(owner),
      409,
      'Another email action is still being completed. Please wait a moment.',
    );
    mutations.add(owner);
    try {
      return await fn();
    } finally {
      mutations.delete(owner);
    }
  }
  async function readProvider<T>(request: FastifyRequest, fn: (c: Connection) => Promise<T>) {
    const c = await connection(request.amfAccount!.id);
    const result = await providerCall(c.accountId, () => fn(c));
    await stillCurrent(c);
    return result;
  }
  function decodeAttempt(row: Row): MailSendAttempt {
    return unseal<MailSendAttempt>(
      row.result,
      key!,
      aad('attempt', String(row.account_id), String(row.mailbox), String(row.operation_id), 1),
    );
  }
  async function attemptFor(
    owner: string,
    mailbox: string,
    operationId: string,
    q: Query = store.query.bind(store),
  ): Promise<MailSendAttempt | null> {
    const row = (
      await q(
        'SELECT * FROM amf.mail_send_attempts WHERE account_id=$1 AND mailbox=$2 AND operation_id=$3',
        [owner, mailbox, operationId],
      )
    ).rows[0];
    if (!row) return null;
    const result = decodeAttempt(row);
    if (
      row.status === 'sending' &&
      Date.now() - Date.parse(String(row.updated_at)) > STALE_SEND_MS
    ) {
      result.status = 'unknown';
      result.explanation =
        'The email server did not confirm the outcome. Check your Sent folder before composing a new message; this attempt will not be sent again automatically.';
      await q(
        "UPDATE amf.mail_send_attempts SET status='unknown',result=$4,updated_at=now() WHERE account_id=$1 AND mailbox=$2 AND operation_id=$3 AND status='sending'",
        [
          owner,
          mailbox,
          operationId,
          // An old request can still return after this status read. Retain its
          // reservation so a late accepted outcome cannot exceed the quota.
          sealAttempt(result, key!, aad('attempt', owner, mailbox, operationId, 1)),
        ],
      );
    }
    return result;
  }
  function decodeDraft(row: Row): MailDraft {
    const message = unseal<MailDraftInput>(
      row.payload,
      key!,
      aad(
        'draft',
        String(row.account_id),
        String(row.mailbox),
        String(row.id),
        Number(row.version),
      ),
    );
    return {
      id: String(row.id),
      version: Number(row.version),
      subject: message.subject,
      to: message.to,
      updatedAt: timestamp(row.updated_at),
      message,
      ...(row.operation_id ? { operationId: String(row.operation_id) } : {}),
    };
  }
  async function draftFor(
    c: Connection,
    id: string,
    q: Query = store.query.bind(store),
  ): Promise<MailDraft> {
    const row = (
      await q('SELECT * FROM amf.mail_drafts WHERE account_id=$1 AND mailbox=$2 AND id=$3', [
        c.accountId,
        c.mailbox,
        id,
      ])
    ).rows[0];
    ensure(row, 404, 'This draft is no longer available.');
    const draft = decodeDraft(row);
    if (draft.operationId)
      draft.sendState = (await attemptFor(c.accountId, c.mailbox, draft.operationId, q))?.status;
    return draft;
  }
  async function persistAttempt(c: Connection, result: MailSendAttempt, final = false) {
    // Reservation happens before SMTP. Every intermediate outcome fits in the
    // existing fixed-size envelope; completion only reduces stored bytes.
    await store.query(
      'UPDATE amf.mail_send_attempts SET status=$4,result=$5,updated_at=now() WHERE account_id=$1 AND mailbox=$2 AND operation_id=$3',
      [
        c.accountId,
        c.mailbox,
        result.operationId,
        result.status,
        sealAttempt(
          result,
          key!,
          aad('attempt', c.accountId, c.mailbox, result.operationId, 1),
          final,
        ),
      ],
    );
  }
  async function verifyRepeatedSend(
    c: Connection,
    input: z.infer<typeof sendSchema>,
    existing: MailSendAttempt,
    q: Query = store.query.bind(store),
  ) {
    ensure(
      existing.draftId === input.draftId,
      409,
      'This send identifier belongs to another draft.',
    );
    const row = (
      await q('SELECT * FROM amf.mail_drafts WHERE account_id=$1 AND mailbox=$2 AND id=$3', [
        c.accountId,
        c.mailbox,
        input.draftId,
      ])
    ).rows[0];
    // A final receipt remains available even after its sent draft is removed.
    if (!row) return;
    const draft = decodeDraft(row);
    const prior = (
      await q(
        'SELECT fingerprint FROM amf.mail_send_attempts WHERE account_id=$1 AND mailbox=$2 AND operation_id=$3',
        [c.accountId, c.mailbox, input.operationId],
      )
    ).rows[0];
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([c.mailbox, draft.id, draft.version, draft.message]))
      .digest('hex');
    ensure(
      draft.version === input.expectedVersion && fingerprint === prior?.fingerprint,
      409,
      'This send identifier was already used for different draft content.',
    );
  }

  app.get('/v1/mail/status', route, async (req): Promise<MailStatus> => {
    await staff(req.amfAccount!.id);
    const limits = {
      maxAttachmentBytes: MAIL_MAX_ATTACHMENT_BYTES,
      maxTotalAttachmentBytes: MAIL_MAX_TOTAL_ATTACHMENT_BYTES,
      maxAttachments: MAIL_MAX_ATTACHMENTS,
    };
    if (!configured)
      return {
        configured: false,
        connected: false,
        sendingEnabled: false,
        reason:
          'Your administrator is preparing staff email. Your existing mailbox remains available through your current email service.',
        ...limits,
      };
    const row = (
      await store.query('SELECT * FROM amf.mail_connections WHERE account_id=$1', [
        req.amfAccount!.id,
      ])
    ).rows[0];
    if (!row)
      return {
        configured: true,
        connected: false,
        sendingEnabled: options.sendEnabled === true,
        ...limits,
      };
    const c = await connection(req.amfAccount!.id);
    return {
      configured: true,
      connected: true,
      sendingEnabled: options.sendEnabled === true,
      address: c.mailbox,
      displayName: c.displayName,
      signature: c.signature,
      ...limits,
    };
  });
  app.post('/v1/mail/connect', route, async (req) => {
    available();
    const owner = req.amfAccount!.id;
    const input = parse(connectSchema, req.body);
    return mutation(owner, async () => {
      const account = await staff(owner);
      const connectionRate = await connectLimit(req);
      ensure(
        connectionRate.isAllowed || !connectionRate.isExceeded,
        429,
        'Too many mailbox connection attempts. Please try again in ten minutes.',
      );
      const existing = (
        await store.query('SELECT account_id FROM amf.mail_connections WHERE mailbox=$1', [
          input.address,
        ])
      ).rows[0];
      ensure(
        !existing || existing.account_id === owner,
        409,
        'This mailbox is already connected to another AMF account.',
      );
      const profile = {
        password: input.password,
        displayName: input.displayName || account.name,
        signature: input.signature || '',
        generation: randomUUID(),
      };
      await providerCall(owner, () =>
        provider!.verify({
          address: input.address,
          password: input.password,
          displayName: profile.displayName,
        }),
      );
      await staff(owner);
      try {
        await store.transaction(async (q) => {
          await quotaLock(q);
          await staff(owner, q);
          const old = (
            await q(
              'SELECT version,octet_length(payload) AS bytes FROM amf.mail_connections WHERE account_id=$1 FOR UPDATE',
              [owner],
            )
          ).rows[0];
          const version = Number(old?.version ?? 0) + 1;
          const payload = seal(profile, key!, aad('connection', owner, input.address, '', version));
          await quota(q, payload.length - Number(old?.bytes ?? 0));
          await q(
            'INSERT INTO amf.mail_connections(account_id,mailbox,version,payload) VALUES($1,$2,$3,$4) ON CONFLICT(account_id) DO UPDATE SET mailbox=EXCLUDED.mailbox,version=EXCLUDED.version,payload=EXCLUDED.payload,updated_at=now()',
            [owner, input.address, version, payload],
          );
        });
      } catch (error) {
        if ((error as { code?: string }).code === '23505')
          throw new DomainError(409, 'This mailbox is already connected to another AMF account.');
        throw error;
      }
      return { connected: true };
    });
  });
  app.post('/v1/mail/disconnect', route, async (req) => {
    parse(emptySchema, req.body ?? {});
    const owner = req.amfAccount!.id;
    return mutation(owner, async () => {
      await staff(owner);
      await store.query('DELETE FROM amf.mail_connections WHERE account_id=$1', [owner]);
      return { disconnected: true };
    });
  });
  app.post('/v1/mail/profile', route, async (req) => {
    const input = parse(profileSchema, req.body),
      owner = req.amfAccount!.id;
    return mutation(owner, async () => {
      const c = await connection(owner),
        version = c.version + 1;
      await store.transaction(async (q) => {
        await quotaLock(q);
        await stillCurrent(c, q);
        const old = (
          await q(
            'SELECT octet_length(payload) AS bytes FROM amf.mail_connections WHERE account_id=$1',
            [owner],
          )
        ).rows[0];
        const payload = seal(
          { password: c.password, generation: c.generation, ...input },
          key!,
          aad('connection', owner, c.mailbox, '', version),
        );
        await quota(q, payload.length - Number(old.bytes));
        await q(
          'UPDATE amf.mail_connections SET version=$4,payload=$5,updated_at=now() WHERE account_id=$1 AND mailbox=$2 AND version=$3',
          [owner, c.mailbox, c.version, version, payload],
        );
      });
      return { saved: true };
    });
  });
  app.get('/v1/mail/folders', route, async (req) => ({
    folders: await readProvider(req, (c) => provider!.folders(credentials(c))),
  }));
  app.get('/v1/mail/messages', route, async (req) => {
    const input = parse(
      z
        .object({
          folder,
          cursor: z
            .string()
            .regex(/^[1-9]\d{0,9}$/)
            .refine((v) => Number(v) <= 4294967295)
            .optional(),
          q: z
            .string()
            .max(200)
            .refine((v) => !/[\x00-\x1f\x7f]/.test(v))
            .optional(),
          unread: z.enum(['true', 'false']).optional(),
          flagged: z.enum(['true', 'false']).optional(),
        })
        .strict(),
      req.query,
    );
    return readProvider(req, (c) =>
      provider!.messages(credentials(c), {
        folder: input.folder,
        cursor: input.cursor,
        query: input.q,
        unread: input.unread === 'true',
        flagged: input.flagged === 'true',
      }),
    );
  });
  app.get('/v1/mail/message', route, async (req) => {
    const input = parse(reference, req.query);
    return { message: await readProvider(req, (c) => provider!.message(credentials(c), input)) };
  });
  app.get('/v1/mail/attachment', route, async (req, reply) => {
    const input = parse(
      reference
        .extend({
          attachmentId: z
            .string()
            .min(1)
            .max(200)
            .regex(/^[a-zA-Z0-9._-]+$/),
        })
        .strict(),
      req.query,
    );
    const file = await readProvider(req, (c) =>
      provider!.attachment(credentials(c), input, input.attachmentId),
    );
    ensure(
      file.data.length <= MAIL_MAX_SOURCE_BYTES,
      413,
      'This attachment exceeds the supported size limit.',
    );
    const name = file.name.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 180) || 'attachment';
    const fallback = name.replace(/[^a-zA-Z0-9 ._-]/g, '_');
    reply.header(
      'Content-Disposition',
      `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    );
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(file.data);
  });
  app.post('/v1/mail/flags', route, async (req) => {
    const input = parse(
      z
        .object({ reference, seen: z.boolean().optional(), flagged: z.boolean().optional() })
        .strict()
        .refine((v) => v.seen !== undefined || v.flagged !== undefined),
      req.body,
    );
    return mutation(req.amfAccount!.id, async () => {
      await readProvider(req, async (c) => {
        await stillCurrent(c);
        return provider!.flags(credentials(c), input.reference, {
          seen: input.seen,
          flagged: input.flagged,
        });
      });
      return { saved: true };
    });
  });
  app.post('/v1/mail/move', route, async (req) => {
    const input = parse(z.object({ reference, destination: folder }).strict(), req.body);
    return mutation(req.amfAccount!.id, async () => {
      await readProvider(req, async (c) => {
        await stillCurrent(c);
        return provider!.move(credentials(c), input.reference, input.destination);
      });
      return { moved: true };
    });
  });
  app.post('/v1/mail/folders/create', route, async (req) => {
    const input = parse(z.object({ name: folder.max(100) }).strict(), req.body);
    return mutation(req.amfAccount!.id, async () => {
      await readProvider(req, async (c) => {
        await stillCurrent(c);
        return provider!.createFolder(credentials(c), input.name);
      });
      return { created: true };
    });
  });
  app.get('/v1/mail/drafts', route, async (req) => {
    const c = await connection(req.amfAccount!.id);
    const rows = (
      await store.query(
        'SELECT * FROM amf.mail_drafts WHERE account_id=$1 AND mailbox=$2 ORDER BY updated_at DESC LIMIT 50',
        [c.accountId, c.mailbox],
      )
    ).rows;
    const drafts: MailDraftSummary[] = [];
    for (const row of rows) {
      const { message: _, ...draft } = decodeDraft(row);
      if (draft.operationId)
        draft.sendState = (await attemptFor(c.accountId, c.mailbox, draft.operationId))?.status;
      drafts.push(draft);
    }
    await stillCurrent(c);
    return { drafts };
  });
  app.get<{ Params: { id: string } }>('/v1/mail/drafts/:id', route, async (req) => {
    const id = parse(identifier, req.params.id),
      c = await connection(req.amfAccount!.id);
    const draft = await draftFor(c, id);
    await stillCurrent(c);
    return { draft };
  });
  app.post('/v1/mail/drafts/save', { ...route, bodyLimit: 16 * 1024 * 1024 }, async (req) => {
    const input = parse(saveDraftSchema, req.body),
      owner = req.amfAccount!.id;
    return mutation(owner, async () => {
      const c = await connection(owner),
        id = input.id ?? randomUUID();
      let message: MailDraftInput;
      try {
        message = normalizeOutgoingMailDraft(input.message);
      } catch (error) {
        throw safeProviderError(error);
      }
      await store.transaction(async (q) => {
        await quotaLock(q);
        await stillCurrent(c, q);
        const old = (
          await q('SELECT * FROM amf.mail_drafts WHERE account_id=$1 AND id=$2 FOR UPDATE', [
            owner,
            id,
          ])
        ).rows[0];
        ensure(
          !old || old.mailbox === c.mailbox,
          404,
          'This draft is not available in this mailbox.',
        );
        ensure(
          old ? Number(old.version) === input.expectedVersion : input.expectedVersion === undefined,
          409,
          'This draft changed. Reopen it before saving.',
        );
        if (old?.operation_id) {
          const previous = await attemptFor(owner, c.mailbox, String(old.operation_id), q);
          ensure(
            previous?.status === 'rejected',
            409,
            'This draft has already been submitted. Review its send status before composing another message.',
          );
        }
        const version = Number(old?.version ?? 0) + 1;
        const payload = seal(message, key!, aad('draft', owner, c.mailbox, id, version));
        await quota(q, payload.length - (old ? Buffer.from(old.payload as Uint8Array).length : 0));
        const draftUsage = (
          await q(
            'SELECT count(*)::int AS count,coalesce(sum(octet_length(payload)),0)::bigint AS bytes FROM amf.mail_drafts WHERE account_id=$1 AND id<>$2',
            [owner, id],
          )
        ).rows[0];
        ensure(
          Number(draftUsage.count) < MAX_DRAFTS &&
            Number(draftUsage.bytes) + payload.length <= MAX_DRAFT_BYTES,
          413,
          'Your saved drafts are full. Remove drafts you no longer need before saving more attachments.',
        );
        await q(
          'INSERT INTO amf.mail_drafts(account_id,id,mailbox,version,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT(account_id,id) DO UPDATE SET version=EXCLUDED.version,payload=EXCLUDED.payload,operation_id=NULL,updated_at=now()',
          [owner, id, c.mailbox, version, payload],
        );
      });
      return { draft: await draftFor(c, id) };
    });
  });
  app.post<{ Params: { id: string } }>('/v1/mail/drafts/:id/delete', route, async (req) => {
    const id = parse(identifier, req.params.id),
      input = parse(z.object({ expectedVersion: positiveVersion }).strict(), req.body);
    return mutation(req.amfAccount!.id, async () => {
      const c = await connection(req.amfAccount!.id);
      await store.transaction(async (q) => {
        await quotaLock(q);
        await stillCurrent(c, q);
        const draft = await draftFor(c, id, q);
        ensure(
          draft.version === input.expectedVersion,
          409,
          'This draft changed. Reopen it before deleting.',
        );
        ensure(
          draft.sendState !== 'sending' && draft.sendState !== 'unknown',
          409,
          'Keep this draft until its send outcome has been checked.',
        );
        await q(
          'DELETE FROM amf.mail_drafts WHERE account_id=$1 AND mailbox=$2 AND id=$3 AND version=$4',
          [c.accountId, c.mailbox, id, input.expectedVersion],
        );
      });
      return { deleted: true };
    });
  });
  app.get<{ Params: { operationId: string } }>('/v1/mail/send/:operationId', route, async (req) => {
    const operationId = parse(identifier, req.params.operationId),
      c = await connection(req.amfAccount!.id);
    const attempt = await attemptFor(c.accountId, c.mailbox, operationId);
    ensure(attempt, 404, 'This send attempt was not found.');
    await stillCurrent(c);
    return { attempt };
  });
  app.post('/v1/mail/send', route, async (req) => {
    const input = parse(sendSchema, req.body),
      owner = req.amfAccount!.id;
    let c = await connection(owner);
    const existing = await attemptFor(owner, c.mailbox, input.operationId);
    if (existing) {
      await verifyRepeatedSend(c, input, existing);
      await stillCurrent(c);
      return { attempt: existing };
    }
    ensure(
      options.sendEnabled === true,
      409,
      'Sending is not enabled yet. Your draft is saved and will remain available.',
    );
    const submissionRate = await sendLimit(req);
    ensure(
      submissionRate.isAllowed || !submissionRate.isExceeded,
      429,
      'This mailbox has reached its hourly sending limit. Your draft remains saved.',
    );
    return mutation(owner, async () => {
      c = await connection(owner);
      let draft!: MailDraft;
      let attempt!: MailSendAttempt;
      let duplicate = false;
      await store.transaction(async (q) => {
        await quotaLock(q);
        await stillCurrent(c, q);
        const same = await attemptFor(owner, c.mailbox, input.operationId, q);
        if (same) {
          await verifyRepeatedSend(c, input, same, q);
          attempt = same;
          duplicate = true;
          return;
        }
        const row = (
          await q(
            'SELECT * FROM amf.mail_drafts WHERE account_id=$1 AND mailbox=$2 AND id=$3 FOR UPDATE',
            [owner, c.mailbox, input.draftId],
          )
        ).rows[0];
        ensure(row, 404, 'This draft is no longer available.');
        draft = decodeDraft(row);
        ensure(
          draft.version === input.expectedVersion,
          409,
          'This draft changed. Reopen it before sending.',
        );
        if (draft.operationId) {
          const prior = await attemptFor(owner, c.mailbox, draft.operationId, q);
          ensure(
            prior?.status === 'rejected',
            409,
            'This draft already has a send attempt. Check its status before composing another message.',
          );
        }
        const recipients = [...draft.message.to, ...draft.message.cc, ...draft.message.bcc];
        ensure(recipients.length > 0, 422, 'Add at least one recipient before sending.');
        const fingerprint = createHash('sha256')
          .update(JSON.stringify([c.mailbox, draft.id, draft.version, draft.message]))
          .digest('hex');
        attempt = {
          operationId: input.operationId,
          draftId: draft.id,
          status: 'sending',
          messageId: `<${input.operationId}@${MAIL_DOMAIN}>`,
          accepted: [],
          rejected: [],
          sentCopy: 'not_attempted',
          explanation:
            'Submitting this message to the email server. Do not send it again while its outcome is being checked.',
          createdAt: new Date().toISOString(),
        };
        const reserved = sealAttempt(
          attempt,
          key!,
          aad('attempt', owner, c.mailbox, input.operationId, 1),
        );
        await quota(q, reserved.length);
        await q(
          'INSERT INTO amf.mail_send_attempts(account_id,operation_id,draft_id,mailbox,fingerprint,status,result) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [owner, input.operationId, draft.id, c.mailbox, fingerprint, attempt.status, reserved],
        );
        await q(
          'UPDATE amf.mail_drafts SET operation_id=$4,updated_at=now() WHERE account_id=$1 AND mailbox=$2 AND id=$3',
          [owner, c.mailbox, draft.id, input.operationId],
        );
      });
      if (duplicate) return { attempt };
      const recipients = [...draft.message.to, ...draft.message.cc, ...draft.message.bcc];
      let raw: Buffer;
      try {
        await stillCurrent(c);
        // Fingerprints describe the persisted draft version, including HTML.
        // Revalidate the outgoing body without rewriting that immutable record.
        const message = normalizeOutgoingMailDraft(draft.message);
        raw = await providerCall(owner, () =>
          provider!.compose(credentials(c), message, attempt.messageId),
        );
        ensure(
          raw.length <= MAIL_MAX_SEND_BYTES,
          413,
          'This composed message exceeds the supported size limit.',
        );
        await stillCurrent(c);
      } catch (error) {
        attempt.status = 'rejected';
        attempt.rejected = recipients;
        attempt.explanation =
          'This message was not submitted. Review the draft and your mailbox connection before trying again.';
        await persistAttempt(c, attempt, true);
        if (error instanceof DomainError && error.status === 403) throw error;
        return { attempt };
      }
      try {
        // Provider-level submit failures must distinguish a definite SMTP
        // rejection from an ambiguous loss of acknowledgement after DATA.
        const result = await providerCall(
          owner,
          () => provider!.submit(credentials(c), raw, recipients),
          false,
        );
        const normalized = new Set(recipients);
        attempt.accepted = [...new Set(result.accepted.map((v) => v.toLowerCase()))].filter((v) =>
          normalized.has(v),
        );
        attempt.rejected = recipients.filter((v) => !attempt.accepted.includes(v));
        attempt.status = attempt.accepted.length
          ? attempt.rejected.length
            ? 'partial'
            : 'accepted'
          : 'rejected';
        attempt.explanation =
          attempt.status === 'accepted'
            ? 'The outgoing email server accepted this message. This confirms submission, not delivery or reading.'
            : attempt.status === 'partial'
              ? 'The server accepted this message for some recipients and rejected the others. Do not resend to everyone.'
              : 'The outgoing server rejected all recipients. Review the addresses before trying again.';
      } catch (error) {
        const definite =
          error instanceof MailProviderError &&
          ['authentication', 'certificate', 'configuration', 'rejected'].includes(error.kind);
        attempt.status = definite ? 'rejected' : 'unknown';
        attempt.rejected = definite ? recipients : [];
        attempt.explanation = definite
          ? 'The outgoing server rejected this message before acceptance. Review the draft and connection before trying again.'
          : 'The outgoing server did not confirm the outcome. Check your Sent folder before composing a new message; this attempt will not be retried automatically.';
      }
      // Record SMTP outcome before touching Sent. A failed Sent append must
      // never make an accepted message eligible for another SMTP submission.
      await persistAttempt(
        c,
        attempt,
        attempt.status !== 'accepted' && attempt.status !== 'partial',
      );
      if (attempt.status === 'accepted' || attempt.status === 'partial') {
        try {
          await stillCurrent(c);
          attempt.sentCopy = 'unknown';
          await persistAttempt(c, attempt);
          await providerCall(owner, () =>
            provider!.saveSent(credentials(c), raw, draft.message.bcc),
          );
          attempt.sentCopy = 'saved';
        } catch (error) {
          attempt.sentCopy =
            error instanceof DomainError && [401, 403, 409, 413, 422].includes(error.status)
              ? 'failed'
              : 'unknown';
          attempt.explanation +=
            ' The Sent-folder copy could not be confirmed. The message must not be submitted again just to create that copy.';
        }
        await persistAttempt(c, attempt, true);
      }
      await stillCurrent(c);
      return { attempt };
    });
  });
}
