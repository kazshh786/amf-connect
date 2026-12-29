import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import type { State, Account, OutboxRecord } from './types.js';
import { emptyState, demoState } from './seed.js';

export type Query = (
  sql: string,
  parameters?: unknown[],
) => Promise<{ rows: Record<string, unknown>[] }>;
export interface StoreOptions {
  databasePath?: string;
  databaseUrl?: string;
  demo?: boolean;
  migrate?: boolean;
}
const entityKinds = [
  'subjects',
  'groups',
  'staff',
  'students',
  'sessions',
  'publishedSessions',
  'attendance',
  'leaveRequests',
  'invoices',
  'lessons',
  'lessonPlans',
  'assessments',
  'announcements',
  'threads',
  'pages',
  'deliveries',
  'audit',
] as const;
export class Store {
  private local?: PGlite;
  private pool?: pg.Pool;
  private chain: Promise<unknown> = Promise.resolve();
  constructor(public options: StoreOptions = {}) {}
  async init() {
    if (this.options.databaseUrl)
      this.pool = new pg.Pool({
        connectionString: this.options.databaseUrl,
        max: 5,
        connectionTimeoutMillis: 10000,
      });
    else {
      const location = this.options.databasePath || 'memory://';
      if (!location.includes('://'))
        await mkdir(path.dirname(path.resolve(location)), { recursive: true });
      this.local = new PGlite(location);
      await this.local.waitReady;
    }
    if (this.options.migrate !== false) {
      const sql = await readFile(new URL('../../../db/schema.sql', import.meta.url), 'utf8');
      const curriculum = await readFile(
        new URL('../../../db/curriculum.sql', import.meta.url),
        'utf8',
      );
      const mail = await readFile(new URL('../../../db/mail.sql', import.meta.url), 'utf8');
      if (this.local) await this.local.exec(sql + '\n' + curriculum + '\n' + mail);
      else await this.pool!.query(sql + '\n' + curriculum + '\n' + mail);
    }
    await this.transaction(async (q) => {
      await q("SELECT value FROM amf.metadata WHERE key='revision' FOR UPDATE");
      const existing = await q('SELECT count(*)::int AS count FROM amf.entities');
      if (Number(existing.rows[0]?.count) === 0)
        await this.persist(q, emptyState(), this.options.demo ? demoState() : emptyState(), true);
    });
    return this;
  }
  private async serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }
  async transaction<T>(fn: (query: Query) => Promise<T>): Promise<T> {
    if (this.local)
      return this.serial(() =>
        this.local!.transaction(async (tx) =>
          fn(
            (sql, parameters = []) =>
              tx.query(sql, parameters) as Promise<{ rows: Record<string, unknown>[] }>,
          ),
        ),
      );
    const client = await this.pool!.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      const result = await fn((sql, parameters = []) => client.query(sql, parameters));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
  async query(sql: string, parameters: unknown[] = []) {
    return this.transaction((q) => q(sql, parameters));
  }
  private async load(q: Query): Promise<State> {
    const s = emptyState();
    const records = await q('SELECT kind,id,payload FROM amf.entities ORDER BY kind,id');
    for (const k of entityKinds) (s[k] as unknown[]) = [];
    for (const row of records.rows) {
      if (row.kind === 'settings') {
        const { id: _id, ...settings } = row.payload as Record<string, unknown>;
        s.settings = settings as unknown as State['settings'];
      } else if (entityKinds.includes(row.kind as (typeof entityKinds)[number]))
        (s[row.kind as (typeof entityKinds)[number]] as unknown[]).push(row.payload);
    }
    s.accounts = (await q('SELECT payload FROM amf.accounts ORDER BY id')).rows.map(
      (r) => r.payload as Account,
    );
    s.devices = (await q('SELECT token,account_id,platform FROM amf.push_devices')).rows.map(
      (r) => ({
        token: String(r.token),
        accountId: String(r.account_id),
        platform: r.platform as 'ios' | 'android',
      }),
    );
    s.outbox = (await q('SELECT * FROM amf.outbox ORDER BY created_at')).rows.map((r) => ({
      id: String(r.id),
      recipientId: String(r.recipient_id),
      channel: String(r.channel),
      subject: String(r.subject),
      body: String(r.body),
      dedupeKey: String(r.dedupe_key),
      status: String(r.status),
      attempts: Number(r.attempts),
      availableAt: new Date(String(r.available_at)).toISOString(),
      createdAt: new Date(String(r.created_at)).toISOString(),
      ...(r.provider_id ? { providerId: String(r.provider_id) } : {}),
      ...(r.last_error ? { lastError: String(r.last_error) } : {}),
      ...(r.recipient_address ? { recipientAddress: String(r.recipient_address) } : {}),
      ...(r.locked_at ? { lockedAt: new Date(String(r.locked_at)).toISOString() } : {}),
      ...(r.sent_at ? { sentAt: new Date(String(r.sent_at)).toISOString() } : {}),
    }));
    return s;
  }
  async read() {
    return this.transaction((q) => this.load(q));
  }
  async readWithQuery<T>(fn: (state: State, query: Query) => T | Promise<T>): Promise<T> {
    return this.transaction(async (q) => fn(await this.load(q), q));
  }
  async mutate<T>(fn: (state: State, query: Query) => T | Promise<T>): Promise<T> {
    return this.transaction(async (q) => {
      await q("SELECT value FROM amf.metadata WHERE key='revision' FOR UPDATE");
      const before = await this.load(q),
        next = structuredClone(before);
      const result = await fn(next, q);
      await this.persist(q, before, next);
      await q("UPDATE amf.metadata SET value=(value::bigint+1)::text WHERE key='revision'");
      return result;
    });
  }
  private async persist(q: Query, before: State, after: State, force = false) {
    for (const account of after.accounts) {
      const old = before.accounts.find((a) => a.id === account.id);
      if (force || JSON.stringify(old) !== JSON.stringify(account))
        await q(
          'INSERT INTO amf.accounts(id,auth_subject,active,payload) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(id) DO UPDATE SET auth_subject=EXCLUDED.auth_subject,active=EXCLUDED.active,payload=EXCLUDED.payload',
          [account.id, account.authSubject ?? null, account.active, JSON.stringify(account)],
        );
    }
    for (const kind of [...entityKinds, 'settings'] as const) {
      const oldRows =
        kind === 'settings' ? [{ id: 'singleton', ...before.settings }] : before[kind];
      const newRows = kind === 'settings' ? [{ id: 'singleton', ...after.settings }] : after[kind];
      const oldMap = new Map(oldRows.map((v) => [v.id, v]));
      for (const row of newRows) {
        if (force || JSON.stringify(oldMap.get(row.id)) !== JSON.stringify(row))
          await q(
            'INSERT INTO amf.entities(kind,id,payload) VALUES($1,$2,$3::jsonb) ON CONFLICT(kind,id) DO UPDATE SET payload=EXCLUDED.payload',
            [kind, row.id, JSON.stringify(row)],
          );
        oldMap.delete(row.id);
      }
      for (const id of oldMap.keys())
        await q('DELETE FROM amf.entities WHERE kind=$1 AND id=$2', [kind, id]);
    }
    for (const record of after.outbox) {
      const old = before.outbox.find((r) => r.id === record.id);
      if (force || JSON.stringify(old) !== JSON.stringify(record))
        await q(
          'INSERT INTO amf.outbox(id,recipient_id,channel,subject,body,dedupe_key,status,attempts,available_at,created_at,provider_id,last_error,recipient_address) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,attempts=EXCLUDED.attempts,available_at=EXCLUDED.available_at,provider_id=EXCLUDED.provider_id,last_error=EXCLUDED.last_error',
          [
            record.id,
            record.recipientId,
            record.channel,
            record.subject,
            record.body,
            record.dedupeKey,
            record.status,
            record.attempts,
            record.availableAt,
            record.createdAt,
            record.providerId ?? null,
            record.lastError ?? null,
            record.recipientAddress ?? null,
          ],
        );
    }
    for (const device of after.devices) {
      const old = before.devices.find((d) => d.token === device.token);
      if (force || JSON.stringify(old) !== JSON.stringify(device))
        await q(
          'INSERT INTO amf.push_devices(token,account_id,platform) VALUES($1,$2,$3) ON CONFLICT(token) DO UPDATE SET account_id=EXCLUDED.account_id,platform=EXCLUDED.platform,updated_at=now()',
          [device.token, device.accountId, device.platform],
        );
    }
    for (const device of before.devices)
      if (!after.devices.some((d) => d.token === device.token))
        await q('DELETE FROM amf.push_devices WHERE token=$1 AND account_id=$2', [
          device.token,
          device.accountId,
        ]);
  }
  async close() {
    await this.chain;
    if (this.local) await this.local.close();
    if (this.pool) await this.pool.end();
  }
}
