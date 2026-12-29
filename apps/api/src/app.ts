import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { createClient } from '@supabase/supabase-js';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { isIP } from 'node:net';
import { Store, type StoreOptions } from './store.js';
import { DomainError, ensure, type Account } from './types.js';
import { actorFor, isAdmin, canTeach, scopedBootstrap, sessionForTarget } from './access.js';
import { commandSchema } from './validation.js';
import { executeCommand } from './service.js';
import { registerLessonPlanFileRoutes } from './lesson-plans.js';
import { registerAccountRoutes, type IdentityAdmin } from './accounts.js';
import { registerMailboxRoutes, type MailboxOptions } from './mailbox.js';
import { evaluateCoverage, coverCandidates } from '../../../packages/domain/sunday.mjs';
import {
  registerDeliveryWebhook,
  ensureNotificationSchema,
} from '../../../packages/notifications/src/index.js';
import type { Command, Coverage, Staff } from '../../../packages/contracts/src/index.js';

declare module 'fastify' {
  interface FastifyRequest {
    amfAccount?: Account;
  }
  interface FastifyInstance {
    amfStore: Store;
  }
}
export interface AppOptions extends StoreOptions {
  production?: boolean;
  supabaseUrl?: string;
  supabasePublishableKey?: string;
  supabaseSecretKey?: string;
  allowAccountInvites?: boolean;
  identityAdmin?: IdentityAdmin;
  origin?: string;
  logger?: boolean;
  staticDirectory?: string;
  verifyToken?: (token: string) => Promise<{ id: string; aal?: string } | null>;
  requireMfa?: boolean;
  loopbackPreview?: boolean;
  trustedProxies?: string[] | false;
  rateLimitMax?: number;
  planFileQuotaBytes?: number;
  mailbox?: MailboxOptions;
}
export function validateTrustedProxies(
  value: string[] | false = ['127.0.0.1', '::1'],
): string[] | false {
  if (value === false) return false;
  ensure(
    value.length <= 16 &&
      value.every((v) => {
        const [address, prefix, ...rest] = v.split('/');
        const family = isIP(address!);
        return (
          !rest.length &&
          Boolean(family) &&
          (prefix === undefined ||
            (/^\d+$/.test(prefix) &&
              Number(prefix) >= (family === 4 ? 24 : 64) &&
              Number(prefix) <= (family === 4 ? 32 : 128)))
        );
      }),
    500,
    'TRUSTED_PROXY_IPS must contain exact proxy IPs or narrow private network ranges, never an unrestricted trust setting.',
  );
  return value;
}
export function validateLoopbackPreview(enabled = false, origin?: string) {
  if (!enabled) return false;
  let allowed = false;
  try {
    const url = new URL(origin || '');
    allowed =
      url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash &&
      url.origin === origin?.replace(/\/$/, '');
  } catch {}
  ensure(
    allowed,
    500,
    'AMF_LOOPBACK_PREVIEW requires an exact HTTP loopback APP_ORIGIN without credentials, path, query or fragment.',
  );
  return true;
}
export async function buildApp(options: AppOptions = {}) {
  const production = options.production ?? process.env.NODE_ENV === 'production',
    demo = options.demo === true;
  const trustedProxies = validateTrustedProxies(options.trustedProxies);
  const loopbackPreview = validateLoopbackPreview(options.loopbackPreview, options.origin);
  ensure(!(production && demo), 500, 'Demo authentication cannot run in production.');
  ensure(!(demo && options.databaseUrl), 500, 'Demo mode must use a local synthetic database.');
  ensure(
    !production || Boolean(options.databaseUrl),
    500,
    'Production requires an independent AMF PostgreSQL database.',
  );
  if (options.supabaseUrl)
    ensure(
      new URL(options.supabaseUrl).protocol === 'https:',
      500,
      'Supabase authentication requires HTTPS.',
    );
  if (options.supabasePublishableKey) {
    ensure(
      !options.supabasePublishableKey.startsWith('sb_secret_'),
      500,
      'A server secret cannot be exposed as a publishable key.',
    );
    if (options.supabasePublishableKey.split('.').length === 3) {
      let role: string | undefined;
      try {
        role = JSON.parse(
          Buffer.from(options.supabasePublishableKey.split('.')[1] || '', 'base64url').toString(),
        ).role;
      } catch {}
      ensure(role === 'anon', 500, 'Use the AMF publishable key, never a privileged server key.');
    }
  }
  ensure(
    demo ||
      Boolean(options.verifyToken) ||
      Boolean(options.supabaseUrl && options.supabasePublishableKey),
    500,
    'Supabase authentication configuration is required.',
  );
  const store = await new Store({ ...options, migrate: options.migrate ?? !production }).init();
  if (options.migrate ?? !production) await ensureNotificationSchema(store);
  const app = Fastify({
    logger: options.logger
      ? {
          redact: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.body.password',
            'req.body.token',
            'req.body.account.authSubject',
            'req.body.message',
            'req.body.signature',
          ],
          serializers: {
            req(request) {
              const url = String(request.url || '');
              return {
                method: request.method,
                url: url.startsWith('/v1/mail') ? url.split('?')[0] : url,
                hostname: request.hostname,
                remoteAddress: request.ip,
              };
            },
          },
        }
      : false,
    bodyLimit: 1024 * 512,
    trustProxy: trustedProxies,
  });
  app.decorate('amfStore', store);
  app.addHook('onClose', async () => {
    await store.close();
  });
  await app.register(helmet, {
    ...(loopbackPreview ? { strictTransportSecurity: false } : {}),
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", ...(options.supabaseUrl ? [options.supabaseUrl] : [])],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        ...(loopbackPreview ? { upgradeInsecureRequests: null } : {}),
      },
    },
  });
  await app.register(cors, {
    origin: options.origin || false,
    credentials: false,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });
  await app.register(rateLimit, { max: options.rateLimitMax ?? 300, timeWindow: '1 minute' });
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.url.startsWith('/v1')) reply.header('Cache-Control', 'no-store');
    return payload;
  });
  app.setErrorHandler((error, req, reply) => {
    const err = error as { statusCode?: number; name?: string; code?: string };
    if (error instanceof DomainError)
      return reply.code(error.status).send({ error: error.message });
    if ((error as { code?: string }).code === '40001')
      return reply
        .code(409)
        .send({ error: 'Another change was saved at the same time. Refresh and try again.' });
    if (err.statusCode && err.statusCode < 500)
      return reply.code(err.statusCode).send({
        error:
          err.statusCode === 429
            ? 'Too many requests. Try again shortly.'
            : 'The request is not valid.',
      });
    req.log.error({ error: err.name, code: (error as { code?: string }).code }, 'Request failed');
    return reply.code(500).send({ error: 'The request could not be completed.' });
  });
  const auth =
    options.supabaseUrl && options.supabasePublishableKey
      ? createClient(options.supabaseUrl, options.supabasePublishableKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        })
      : null;
  async function authenticate(req: FastifyRequest) {
    const header = req.headers.authorization;
    ensure(
      typeof header === 'string' && /^Bearer [^\s]+$/.test(header) && header.length < 16384,
      401,
      'Sign in to continue.',
    );
    const token = header.slice(7);
    const state = await store.read();
    let account: Account | undefined;
    if (demo && token.startsWith('demo:'))
      account = state.accounts.find((a) => a.id === token.slice(5) && a.active);
    else {
      ensure(!token.startsWith('demo:'), 401, 'Sign in to continue.');
      let identity: { id: string; aal?: string } | null = null;
      if (options.verifyToken) identity = await options.verifyToken(token);
      else if (auth) {
        const { data, error } = await auth.auth.getUser(token);
        if (!error && data.user && !data.user.is_anonymous) {
          let aal: string | undefined;
          try {
            aal = JSON.parse(Buffer.from(token.split('.')[1] || '', 'base64url').toString()).aal;
          } catch {}
          identity = { id: data.user.id, aal };
        }
      }
      ensure(identity, 401, 'Your session is invalid or expired.');
      account = state.accounts.find((a) => a.authSubject === identity.id && a.active);
      if (account && account.roles.includes('admin') && (options.requireMfa ?? production))
        ensure(identity.aal === 'aal2', 403, 'MFA_REQUIRED');
    }
    ensure(account && account.roles.length > 0, 403, 'An active AMF membership is required.');
    req.amfAccount = account;
  }
  app.get('/health', async () => ({ status: 'ok', service: 'amf-connect-api' }));
  app.get('/health/ready', async () => {
    await store.query('SELECT 1');
    return { status: 'ready' };
  });
  app.get('/v1/config', async () => {
    const state = demo ? await store.read() : null;
    return {
      demo,
      demoAccounts: demo
        ? state!.accounts
            .filter(
              (a) => ['admin', 'teacher', 'parent', 'parent-other'].includes(a.id) && a.active,
            )
            .map(({ id, name, roles }) => ({ id, name, roles }))
        : [],
      ...(options.supabaseUrl
        ? {
            supabaseUrl: options.supabaseUrl,
            supabasePublishableKey: options.supabasePublishableKey,
          }
        : {}),
    };
  });
  app.get('/v1/public', async () => {
    const state = await store.read();
    return {
      settings: { name: state.settings.name, contactEmail: state.settings.contactEmail },
      pages: state.pages.filter((p) => p.published),
    };
  });
  app.get('/v1/bootstrap', { preHandler: authenticate }, async (req) => {
    const state = await store.read();
    const account = state.accounts.find((a) => a.id === req.amfAccount!.id);
    ensure(account && account.active, 403, 'Your account is inactive.');
    return scopedBootstrap(state, account, demo);
  });
  app.post('/v1/commands', { preHandler: authenticate }, async (req) => {
    const parsed = commandSchema.safeParse(req.body);
    ensure(
      parsed.success,
      422,
      parsed.success
        ? ''
        : parsed.error.issues
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .slice(0, 4)
            .join('; '),
    );
    return store.mutate((state) => {
      const account = state.accounts.find((a) => a.id === req.amfAccount!.id);
      ensure(account && account.active, 403, 'Your account is inactive.');
      return executeCommand(state, account, parsed.data as Command, demo);
    });
  });
  await registerLessonPlanFileRoutes(app, store, authenticate, options.planFileQuotaBytes);
  await registerMailboxRoutes(app, store, authenticate, options.mailbox);
  await registerAccountRoutes(app, store, authenticate, {
    demo,
    production,
    origin: options.origin,
    supabaseUrl: options.supabaseUrl,
    supabaseSecretKey: options.supabaseSecretKey,
    allowAccountInvites: options.allowAccountInvites,
    identityAdmin: options.identityAdmin,
  });
  app.get<{ Params: { id: string }; Querystring: { mode?: string; target?: string } }>(
    '/v1/sessions/:id/coverage',
    { preHandler: authenticate },
    async (req) => {
      const state = await store.read(),
        account = state.accounts.find((a) => a.id === req.amfAccount!.id)!;
      const actor = actorFor(state, account);
      ensure(actor.roles.includes('teacher') || isAdmin(actor), 403, 'Staff access is required.');
      const session = sessionForTarget(state, actor, req.params.id, req.query.target);
      ensure(
        !req.query.mode || ['planned', 'live'].includes(req.query.mode),
        422,
        'Choose planned or live coverage.',
      );
      const evaluated = evaluateCoverage(
        session,
        state.staff,
        req.query.mode || 'planned',
      ) as Coverage;
      const positions = isAdmin(actor)
        ? evaluated.positions
        : evaluated.positions.filter(
            (p) =>
              Boolean(p.groupId && canTeach(actor, p.groupId)) ||
              state.staff.some((s) => s.id === p.staffId && s.userId === actor.id),
          );
      const gaps = positions.filter((p) => p.status !== 'covered');
      return {
        positions,
        gaps,
        required: positions.length,
        covered: positions.length - gaps.length,
        ready:
          positions.length > 0 &&
          !gaps.length &&
          session.status === 'published' &&
          session.tasks.every((t) => !t.critical || t.done),
      };
    },
  );
  app.get<{
    Params: { id: string };
    Querystring: { itemId: string; slotId: string; target?: string };
  }>('/v1/sessions/:id/cover', { preHandler: authenticate }, async (req) => {
    const state = await store.read(),
      actor = actorFor(
        state,
        state.accounts.find((a) => a.id === req.amfAccount!.id)!,
      );
    ensure(isAdmin(actor), 403, 'Administrator access is required.');
    const session = sessionForTarget(state, actor, req.params.id, req.query.target);
    ensure(
      typeof req.query.itemId === 'string' && typeof req.query.slotId === 'string',
      422,
      'Choose an activity and staffing slot.',
    );
    const item = session.items.find((i) => i.id === req.query.itemId);
    ensure(
      item?.slots.some((s) => s.id === req.query.slotId),
      404,
      'Staffing slot was not found.',
    );
    return { staff: coverCandidates(session, req.query.itemId, req.query.slotId, state.staff) };
  });
  await registerDeliveryWebhook(
    app,
    store,
    process.env.RESEND_WEBHOOK_SECRET,
    process.env.RESEND_FROM,
  );
  const directory = options.staticDirectory;
  if (directory && existsSync(path.join(directory, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: path.resolve(directory),
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/v1') || req.url.startsWith('/health'))
        return reply.code(404).send({ error: 'Not found.' });
      return reply.sendFile('index.html');
    });
  } else
    app.setNotFoundHandler(async (_req, reply) => reply.code(404).send({ error: 'Not found.' }));
  await app.ready();
  return app;
}
