import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/api/src/store.js';
import { addBootstrapAccount } from '../apps/api/src/account-provisioning.js';
import { actorFor, canTeach } from '../apps/api/src/access.js';

test('bootstrap persists the teaching administrator and an unapproved linked staff profile atomically', async () => {
  const store = await new Store({ databasePath: 'memory://' }).init();
  try {
    const input = {
      authSubject: randomUUID(),
      name: 'Initial administrator',
      email: 'Admin@example.invalid',
      roles: ['admin', 'teacher'] as ('admin' | 'teacher')[],
      allClasses: true,
    };
    const id = await store.mutate((state) => addBootstrapAccount(state, input));
    const state = await store.read();
    const account = state.accounts.find((account) => account.id === id)!;
    const profile = state.staff.find((profile) => profile.userId === id)!;
    assert.equal(account.authSubject, input.authSubject);
    assert.deepEqual(account.roles, ['admin', 'teacher']);
    assert.ok(state.groups.every((group) => canTeach(actorFor(state, account), group.id)));
    assert.equal(state.staff.length, 1);
    assert.equal(profile.name, account.name);
    assert.equal(profile.email, 'admin@example.invalid');
    assert.equal(profile.active, true);
    assert.deepEqual(profile.approvedRoles, []);
    assert.deepEqual(profile.approvedGroups, []);
    assert.equal(profile.safeguardingCleared, false);
    assert.equal(state.audit.filter((entry) => entry.action === 'account.bootstrap').length, 1);

    for (const duplicate of [
      { ...input, email: 'another@example.invalid' },
      { ...input, authSubject: randomUUID(), email: input.email.toUpperCase() },
    ]) {
      await assert.rejects(
        store.mutate((state) => addBootstrapAccount(state, duplicate)),
        /An account already exists/,
      );
      assert.deepEqual(await store.read(), state);
    }

    const parentId = await store.mutate((state) =>
      addBootstrapAccount(state, {
        authSubject: randomUUID(),
        name: 'Initial parent',
        email: 'parent@example.invalid',
        roles: ['parent'],
        allClasses: true,
      }),
    );
    const withParent = await store.read();
    assert.equal(withParent.accounts.find((account) => account.id === parentId)?.allClasses, false);
    assert.equal(withParent.staff.length, 1);
    assert.equal(
      withParent.staff.some((profile) => profile.userId === parentId),
      false,
    );
  } finally {
    await store.close();
  }
});
