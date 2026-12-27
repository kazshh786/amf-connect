import { Store } from '../apps/api/src/store.js';
import { addBootstrapAccount } from '../apps/api/src/account-provisioning.js';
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
  const id = await store.mutate((state) =>
    addBootstrapAccount(state, {
      authSubject,
      name,
      email,
      roles,
      allClasses: args.includes('--all-classes'),
    }),
  );
  console.log(JSON.stringify({ created: true, accountId: id }));
} finally {
  await store.close();
}
