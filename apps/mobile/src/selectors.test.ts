import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deepLinkTab,
  isCalendarDate,
  isSundayDate,
  londonDate,
  nextSession,
  outstanding,
  timetable,
} from './selectors';
import { createSessionStorage, type NativeStore } from './secure-storage';
import type { Bootstrap, Invoice, Session } from '../../../packages/contracts/src/index';

test('dates use the Madrassa timezone across BST midnight', () => {
  assert.equal(londonDate(new Date('2027-06-05T23:30:00Z')), '2027-06-06');
});
test('invalid and non-Sunday leave dates are rejected without a date exception', () => {
  assert.equal(isCalendarDate('2027-99-99'), false);
  assert.equal(isCalendarDate('2027-02-30'), false);
  assert.equal(isSundayDate('2027-01-10'), true);
  assert.equal(isSundayDate('2027-01-11'), false);
});
test('next session ignores cancelled Sundays', () => {
  const sessions = [
    { id: 'cancelled', date: '2027-01-03', status: 'cancelled' },
    { id: 'next', date: '2027-01-10', status: 'published' },
  ] as Session[];
  assert.equal(nextSession(sessions, '2027-01-01')?.id, 'next');
});
test('invoice balance uses integer pence', () => {
  assert.equal(
    outstanding({
      amountPence: 4500,
      payments: [{ amountPence: 1500 }],
    } as Invoice),
    3000,
  );
});
test('parent presentation hides drafts, staff briefings and unrelated group items', () => {
  const data = {
    actor: { childIds: ['own'] },
    students: [{ id: 'own', groupIds: ['urdu/1'] }],
  } as Bootstrap;
  const s = {
    status: 'published',
    items: [
      { id: 'staff', visibility: 'staff', groupIds: [] },
      { id: 'own', visibility: 'groups', groupIds: ['urdu/1'] },
      { id: 'other', visibility: 'groups', groupIds: ['urdu/2'] },
      { id: 'all', visibility: 'all', groupIds: [] },
    ],
  } as Session;
  assert.deepEqual(
    timetable(data, s, 'parent').map((i) => i.id),
    ['own', 'all'],
  );
  assert.equal(timetable(data, { ...s, status: 'draft' }, 'parent').length, 0);
});
test('notification routes only handle the app scheme', () => {
  assert.equal(deepLinkTab('amfconnect://announcements/one'), 'Inbox');
  assert.equal(deepLinkTab('https://external.example/announcements'), null);
});
test('secure storage round trips large sessions, replacement and removal', async () => {
  const values = new Map<string, string>();
  const store: NativeStore = {
    getItemAsync: async (key) => values.get(key) ?? null,
    setItemAsync: async (key, value) => {
      assert.ok(Buffer.byteLength(value) < 2048);
      assert.equal(Buffer.from(value).toString('utf8'), value);
      values.set(key, value);
    },
    deleteItemAsync: async (key) => {
      values.delete(key);
    },
  };
  const storage = createSessionStorage(store);
  const token = 'a'.repeat(399) + '😀مثال'.repeat(1500);
  await storage.setItem('supabase-session', token);
  assert.equal(await storage.getItem('supabase-session'), token);
  await storage.setItem('supabase-session', 'replacement');
  assert.equal(await storage.getItem('supabase-session'), 'replacement');
  assert.equal(values.size, 2);
  await storage.removeItem('supabase-session');
  assert.equal(await storage.getItem('supabase-session'), null);
  assert.equal(values.size, 0);
});
test('failed secure session replacement keeps the previous session readable', async () => {
  const values = new Map<string, string>();
  let fail = false;
  const store: NativeStore = {
    getItemAsync: async (key) => values.get(key) ?? null,
    setItemAsync: async (key, value) => {
      if (fail) throw new Error('Device storage full');
      values.set(key, value);
    },
    deleteItemAsync: async (key) => {
      values.delete(key);
    },
  };
  const storage = createSessionStorage(store);
  await storage.setItem('session', 'original');
  fail = true;
  await assert.rejects(storage.setItem('session', 'replacement'));
  assert.equal(await storage.getItem('session'), 'original');
});
