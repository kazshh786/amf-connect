import { randomUUID } from 'node:crypto';
import type { Role } from '../../../packages/contracts/src/index.js';
import type { Account, State } from './types.js';

export function ensureTeacherStaffProfile(state: State, account: Account) {
  if (
    !account.active ||
    !account.roles.includes('teacher') ||
    state.staff.some((profile) => profile.userId === account.id)
  )
    return;
  state.staff.push({
    id: randomUUID(),
    userId: account.id,
    name: account.name,
    email: account.email,
    active: true,
    approvedRoles: [],
    approvedGroups: [],
    safeguardingCleared: false,
  });
}

export function addBootstrapAccount(
  state: State,
  input: {
    authSubject: string;
    name: string;
    email: string;
    roles: Role[];
    allClasses: boolean;
  },
) {
  if (
    state.accounts.some(
      (account) =>
        account.authSubject === input.authSubject ||
        account.email.toLowerCase() === input.email.toLowerCase(),
    )
  )
    throw new Error(
      'An account already exists for this identity; review its access before changing it.',
    );
  const account: Account = {
    id: randomUUID(),
    authSubject: input.authSubject,
    name: input.name,
    email: input.email.toLowerCase(),
    roles: [...input.roles],
    allClasses: input.roles.includes('admin') && input.allClasses,
    active: true,
    groupIds: [],
    childIds: [],
    marketingOptIn: false,
  };
  state.accounts.push(account);
  ensureTeacherStaffProfile(state, account);
  state.audit.push({
    id: randomUUID(),
    actorId: 'operator-cli',
    action: 'account.bootstrap',
    entityId: account.id,
    createdAt: new Date().toISOString(),
  });
  return account.id;
}
