import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AccountAdmin } from '../../../packages/contracts/src/index.js';
import { isAdmin } from './access.js';
import { DomainError, ensure, now, type Account, type State } from './types.js';
import type { Store } from './store.js';

export interface ProviderIdentity {
  id: string;
  email: string;
  confirmed: boolean;
  anonymous?: boolean;
}
export interface IdentityAdmin {
  getUser(id: string): Promise<ProviderIdentity | null>;
  invite(
    email: string,
    redirectTo: string,
  ): Promise<{ user?: ProviderIdentity; error?: { status?: number } }>;
}
export interface AccountOptions {
  demo: boolean;
  production: boolean;
  origin?: string;
  supabaseUrl?: string;
  supabaseSecretKey?: string;
  allowAccountInvites?: boolean;
  identityAdmin?: IdentityAdmin;
}
const id = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9_\-/.]+$/);
const accountSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(180),
    email: z.string().trim().email().max(254),
    roles: z
      .array(z.enum(['admin', 'teacher', 'parent']))
      .min(1)
      .max(3)
      .refine((v) => new Set(v).size === v.length),
    allClasses: z.boolean(),
    groupIds: z
      .array(id)
      .max(18)
      .refine((v) => new Set(v).size === v.length),
    active: z.boolean(),
    authSubject: z.uuid().optional(),
    version: z.number().int().min(0),
    invitationStatus: z.enum(['not_sent', 'pending', 'sent', 'failed', 'unknown']).optional(),
    invitedAt: z.string().optional(),
    invitationError: z.string().max(1000).optional(),
  })
  .strict();
const saveSchema = z
  .object({ account: accountSchema, expectedVersion: z.number().int().positive().optional() })
  .strict();
const inviteSchema = z
  .object({ accountId: id, expectedVersion: z.number().int().positive() })
  .strict();
const emailKey = (email: string) => email.trim().toLowerCase();
const version = (a: Account) => a.version ?? 1;
const administrator = (s: State, actorId: string) => {
  const actor = s.accounts.find((a) => a.id === actorId);
  ensure(actor?.active && isAdmin(actor), 403, 'Administrator access is required.');
  return actor;
};
const audit = (s: State, actorId: string, action: string, entityId: string) =>
  s.audit.push({ id: randomUUID(), actorId, action, entityId, createdAt: now() });
function publicAccount(a: Account): AccountAdmin {
  return {
    id: a.id,
    name: a.name,
    email: a.email,
    roles: [...a.roles],
    allClasses: a.allClasses,
    groupIds: [...a.groupIds],
    active: a.active,
    version: version(a),
    ...(a.authSubject ? { authSubject: a.authSubject } : {}),
    invitationStatus: a.invitationStatus ?? 'not_sent',
    ...(a.invitedAt ? { invitedAt: a.invitedAt } : {}),
    ...(a.invitationError ? { invitationError: a.invitationError } : {}),
  };
}
function validateSave(
  s: State,
  actorId: string,
  input: AccountAdmin,
  expectedVersion: number | undefined,
  demo: boolean,
) {
  administrator(s, actorId);
  const old = s.accounts.find((a) => a.id === input.id);
  ensure(
    old ? expectedVersion === version(old) : expectedVersion === undefined,
    409,
    'This account changed. Refresh before saving again.',
  );
  ensure(
    !input.allClasses || input.roles.includes('admin'),
    422,
    'All-class administration requires the administrator role.',
  );
  ensure(
    input.groupIds.every((g) => s.groups.some((x) => x.id === g)),
    422,
    'Choose valid teaching groups.',
  );
  ensure(
    input.roles.includes('teacher') || input.groupIds.length === 0,
    422,
    'Teaching groups require the teacher role.',
  );
  ensure(
    !s.accounts.some((a) => a.id !== input.id && emailKey(a.email) === emailKey(input.email)),
    409,
    'An account already uses this email. Review or reactivate that account.',
  );
  const subject = input.authSubject || old?.authSubject;
  ensure(
    !old?.authSubject || subject === old.authSubject,
    422,
    'An existing identity cannot be reassigned. Contact the system operator for identity recovery.',
  );
  ensure(
    !subject || !s.accounts.some((a) => a.id !== input.id && a.authSubject === subject),
    409,
    'This sign-in identity is already linked to another account.',
  );
  if (input.id === actorId)
    ensure(
      input.active && input.roles.includes('admin') && input.allClasses,
      422,
      'You cannot remove your own administrator access or deactivate yourself.',
    );
  const usableAdmin = (a: Account) => a.active && isAdmin(a) && (demo || Boolean(a.authSubject));
  const candidate = {
    ...old,
    ...input,
    authSubject: subject,
    childIds: old?.childIds ?? [],
    marketingOptIn: old?.marketingOptIn ?? false,
  };
  ensure(
    s.accounts.some((a) => a.id !== input.id && usableAdmin(a)) || usableAdmin(candidate),
    422,
    'Keep at least one active administrator with a linked sign-in identity.',
  );
  if (
    old?.invitationStatus === 'pending' &&
    (emailKey(old.email) !== emailKey(input.email) || subject !== old.authSubject)
  )
    ensure(
      Boolean(subject) &&
        Date.now() - Date.parse(old.invitationStartedAt ?? now()) > 10 * 60 * 1000,
      409,
      'This invitation is still in progress. Review its result before changing the identity.',
    );
  return { old, subject };
}
function providerFrom(options: AccountOptions): IdentityAdmin | undefined {
  if (options.identityAdmin) return options.identityAdmin;
  if (!options.supabaseUrl || !options.supabaseSecretKey) return;
  const client = createClient(options.supabaseUrl, options.supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15000) }),
    },
  });
  const identity = (user: {
    id: string;
    email?: string;
    email_confirmed_at?: string;
    is_anonymous?: boolean;
  }): ProviderIdentity => ({
    id: user.id,
    email: user.email ?? '',
    confirmed: Boolean(user.email_confirmed_at),
    anonymous: user.is_anonymous,
  });
  return {
    async getUser(id) {
      const { data, error } = await client.auth.admin.getUserById(id);
      if (error) return null;
      return data.user ? identity(data.user) : null;
    },
    async invite(email, redirectTo) {
      const { data, error } = await client.auth.admin.inviteUserByEmail(email, { redirectTo });
      return error
        ? { error: { status: error.status } }
        : data.user
          ? { user: identity(data.user) }
          : {};
    },
  };
}
export async function registerAccountRoutes(
  app: FastifyInstance,
  store: Store,
  authenticate: (req: FastifyRequest) => Promise<void>,
  options: AccountOptions,
) {
  const provider = options.demo ? undefined : providerFrom(options);
  const invitationsEnabled = options.demo || Boolean(options.allowAccountInvites && provider);
  let redirectTo: string | undefined;
  if (!options.demo && invitationsEnabled) {
    ensure(
      options.origin,
      500,
      'APP_ORIGIN is required before account invitations can be enabled.',
    );
    const origin = new URL(options.origin);
    ensure(
      origin.origin === options.origin.replace(/\/$/, ''),
      500,
      'APP_ORIGIN must be an origin without a path.',
    );
    ensure(
      origin.protocol === 'https:' ||
        (!options.production && ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)),
      500,
      'Account invitations require an HTTPS application origin.',
    );
    redirectTo = new URL('/app?invite=1', origin).href;
  }
  app.get('/v1/accounts', { preHandler: authenticate }, async (req) => {
    const s = await store.read();
    administrator(s, req.amfAccount!.id);
    return { accounts: s.accounts.map(publicAccount), invitationsEnabled };
  });
  app.post('/v1/accounts/save', { preHandler: authenticate }, async (req) => {
    const parsed = saveSchema.safeParse(req.body);
    ensure(parsed.success, 422, 'Choose a valid name, email, membership and teaching groups.');
    const { account: input, expectedVersion } = parsed.data,
      actorId = req.amfAccount!.id,
      s = await store.read();
    const { old, subject } = validateSave(s, actorId, input, expectedVersion, options.demo);
    const verifyIdentity = Boolean(
      subject &&
      (!old?.authSubject ||
        emailKey(old.email) !== emailKey(input.email) ||
        ['pending', 'unknown'].includes(old.invitationStatus ?? '')),
    );
    if (!options.demo && verifyIdentity) {
      ensure(
        provider,
        503,
        'Identity verification is not configured. Save an unlinked membership or ask the operator to configure the server credential.',
      );
      let identity: ProviderIdentity | null = null;
      try {
        identity = await provider.getUser(subject!);
      } catch {
        throw new DomainError(
          502,
          'The identity provider could not be reached. Nothing was changed.',
        );
      }
      ensure(
        identity &&
          identity.id === subject &&
          !identity.anonymous &&
          identity.confirmed &&
          emailKey(identity.email) === emailKey(input.email),
        422,
        'Use a verified Supabase user whose confirmed email matches this account.',
      );
    }
    return store.mutate((state) => {
      const current = validateSave(state, actorId, input, expectedVersion, options.demo).old;
      const next: Account = {
        ...(current ?? {}),
        id: input.id,
        name: input.name,
        email: emailKey(input.email),
        roles: [...input.roles],
        allClasses: input.allClasses,
        groupIds: [...input.groupIds],
        active: input.active,
        childIds: current?.childIds ?? [],
        marketingOptIn: current?.marketingOptIn ?? false,
        version: (current ? version(current) : 0) + 1,
        invitationStatus: current?.invitationStatus ?? 'not_sent',
        ...(subject ? { authSubject: subject } : {}),
      };
      if (subject && verifyIdentity) {
        next.invitationStatus = 'sent';
        delete next.invitationError;
        delete next.invitationAttemptId;
        delete next.invitationStartedAt;
      }
      const index = state.accounts.findIndex((a) => a.id === next.id);
      if (index < 0) state.accounts.push(next);
      else state.accounts[index] = next;
      const profiles = state.staff.filter((p) => p.userId === next.id);
      for (const p of profiles) {
        p.name = next.name;
        p.email = next.email;
        if (!next.active || !next.roles.some((r) => r === 'teacher' || r === 'admin'))
          p.active = false;
      }
      if (next.active && next.roles.includes('teacher') && !profiles.length)
        state.staff.push({
          id: randomUUID(),
          userId: next.id,
          name: next.name,
          email: next.email,
          active: true,
          approvedRoles: [],
          approvedGroups: [],
          safeguardingCleared: false,
        });
      if (!next.active) {
        state.devices = state.devices.filter((d) => d.accountId !== next.id);
        for (const row of state.outbox.filter(
          (r) => r.recipientId === next.id && ['queued', 'failed'].includes(r.status),
        )) {
          row.status = 'suppressed';
          row.lastError = 'Account inactive';
          const delivery = state.deliveries.find((d) => d.id === row.id);
          if (delivery) delivery.status = 'suppressed';
        }
        const today = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Europe/London',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date());
        for (const session of state.sessions.filter(
          (x) => x.date >= today && !['cancelled', 'completed'].includes(x.status),
        ))
          for (const p of profiles) {
            const response = session.responses[p.id];
            if (
              response &&
              (response.availability !== 'unavailable' || response.arrival !== 'not_arrived')
            ) {
              session.responses[p.id] = {
                availability: 'unavailable',
                arrival: 'not_arrived',
                updatedAt: now(),
              };
              session.version += 1;
              const published = state.publishedSessions.find((x) => x.id === session.id);
              if (published) {
                published.responses[p.id] = structuredClone(session.responses[p.id]!);
                published.version = session.version;
              }
            }
          }
      }
      audit(state, actorId, current ? 'account.update' : 'account.create', next.id);
      return { ok: true as const, id: next.id };
    });
  });
  app.post(
    '/v1/accounts/invite',
    { preHandler: authenticate, config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (req) => {
      const parsed = inviteSchema.safeParse(req.body);
      ensure(parsed.success, 422, 'Choose an account and its current version.');
      const { accountId, expectedVersion } = parsed.data,
        actorId = req.amfAccount!.id;
      administrator(await store.read(), actorId);
      ensure(
        invitationsEnabled,
        503,
        'Account invitations are disabled. Memberships can be prepared and linked to verified users.',
      );
      const reservation = await store.mutate((state) => {
        administrator(state, actorId);
        const account = state.accounts.find((a) => a.id === accountId);
        ensure(account, 404, 'Account was not found.');
        ensure(
          version(account) === expectedVersion,
          409,
          'This account changed. Refresh before sending its invitation.',
        );
        ensure(
          account.active && !account.authSubject,
          422,
          'Invite an active membership that does not already have a sign-in identity.',
        );
        ensure(
          !['pending', 'sent', 'unknown'].includes(account.invitationStatus ?? ''),
          409,
          'Review the existing invitation with the identity provider; do not retry an uncertain delivery.',
        );
        account.version = version(account) + 1;
        account.invitationAttemptId = randomUUID();
        account.invitationStatus = 'pending';
        account.invitationStartedAt = now();
        delete account.invitationError;
        if (options.demo) {
          account.authSubject = randomUUID();
          account.invitationStatus = 'sent';
          account.invitedAt = now();
          audit(state, actorId, 'account.invite.preview', account.id);
        } else audit(state, actorId, 'account.invite.request', account.id);
        return { email: account.email, attemptId: account.invitationAttemptId };
      });
      if (options.demo) return { ok: true as const, id: accountId };
      let result: Awaited<ReturnType<IdentityAdmin['invite']>> = {};
      try {
        result = await provider!.invite(reservation.email, redirectTo!);
      } catch {}
      const outcome = await store.mutate((state) => {
        const account = state.accounts.find((a) => a.id === accountId);
        ensure(
          account && account.invitationAttemptId === reservation.attemptId,
          409,
          'Invitation outcome needs review in the identity provider.',
        );
        const valid =
          result.user &&
          z.uuid().safeParse(result.user.id).success &&
          emailKey(result.user.email) === emailKey(reservation.email) &&
          !result.user.anonymous &&
          !state.accounts.some((a) => a.id !== accountId && a.authSubject === result.user!.id);
        const status = valid
          ? 'sent'
          : result.error?.status &&
              result.error.status >= 400 &&
              result.error.status < 500 &&
              result.error.status !== 408
            ? 'failed'
            : 'unknown';
        account.invitationStatus = status;
        account.version = version(account) + 1;
        if (valid) {
          account.authSubject = result.user!.id;
          account.invitedAt = now();
          delete account.invitationError;
        } else
          account.invitationError =
            status === 'failed'
              ? 'The provider rejected the invitation. Review the address and check whether an identity already exists before trying again.'
              : 'Delivery could not be confirmed. Review the identity provider and link its verified user; do not send another invitation.';
        audit(state, actorId, `account.invite.${status}`, account.id);
        return status;
      });
      ensure(
        outcome === 'sent',
        outcome === 'failed' ? 502 : 503,
        outcome === 'failed'
          ? 'The invitation was rejected. Review this account before retrying.'
          : 'Invitation delivery could not be confirmed. Review the provider and link the verified user before continuing.',
      );
      return { ok: true as const, id: accountId };
    },
  );
}
