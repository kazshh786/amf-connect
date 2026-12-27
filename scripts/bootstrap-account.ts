import { randomUUID } from 'node:crypto';
import { Store } from '../apps/api/src/store.js';
import type { Role } from '../packages/contracts/src/index.js';
const args = process.argv.slice(2),
  val = (name: string) => {
    const i = args.indexOf('--' + name);
    return i >= 0 ? args[i + 1] : undefined;
  };
const authSubject = val('auth-subject'),
  name = val('name'),
  email = val('email'),
  roles = (val('roles') || 'parent').split(',') as Role[];
if (
  !authSubject ||
  !name ||
  !email ||
  !roles.every((r) => ['admin', 'teacher', 'parent'].includes(r))
)
  throw new Error(
    'Usage: pnpm db:bootstrap --auth-subject <Supabase user UUID> --name <name> --email <email> --roles admin,teacher [--all-classes]',
  );
if (!/^[0-9a-f-]{36}$/i.test(authSubject) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  throw new Error('Supply a valid auth subject and email.');
if (!process.env.DATABASE_URL) throw new Error('Set the independent AMF DATABASE_URL.');
const store = await new Store({ databaseUrl: process.env.DATABASE_URL, migrate: false }).init();
try {
  const id = await store.mutate((state) => {
    if (
      state.accounts.some(
        (a) => a.authSubject === authSubject || a.email.toLowerCase() === email.toLowerCase(),
      )
    )
      throw new Error(
        'An account already exists for this identity; review its access before changing it.',
      );
    const id = randomUUID();
    state.accounts.push({
      id,
      authSubject,
      name,
      email: email.toLowerCase(),
      roles,
      allClasses: roles.includes('admin') && args.includes('--all-classes'),
      active: true,
      groupIds: [],
      childIds: [],
      marketingOptIn: false,
    });
    state.audit.push({
      id: randomUUID(),
      actorId: 'operator-cli',
      action: 'account.bootstrap',
      entityId: id,
      createdAt: new Date().toISOString(),
    });
    return id;
  });
  console.log(JSON.stringify({ created: true, accountId: id }));
} finally {
  await store.close();
}
