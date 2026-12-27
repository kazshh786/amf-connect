import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coverAssignment,
  deepLinkTab,
  isCalendarDate,
  isSundayDate,
  londonDate,
  nextSession,
  outstanding,
  programmeSessions,
  sameStaffingContext,
  staffingContext,
  staffingOpen,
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

function differingProgrammes() {
  const published: Session = {
    id: 'sunday',
    date: '2027-02-07',
    title: 'Published Sunday',
    status: 'published',
    version: 3,
    items: [
      {
        id: 'lesson',
        title: 'Test Arabic lesson',
        kind: 'Lesson',
        start: '09:00',
        end: '09:50',
        location: '',
        visibility: 'groups',
        groupIds: ['arabic/1'],
        instructions: '',
        slots: [{ id: 'teaching', role: 'teacher', groupId: 'arabic/1', staffId: 'original' }],
      },
    ],
    responses: { original: { availability: 'confirmed', arrival: 'checked_in' } },
    tasks: [],
  };
  const working: Session = {
    ...published,
    title: 'Unpublished edits',
    date: '2027-03-07',
    status: 'draft',
    version: 8,
    items: [
      {
        ...published.items[0],
        start: '11:00',
        end: '11:50',
        slots: [{ ...published.items[0].slots[0], staffId: 'draft-teacher' }],
      },
    ],
  };
  const draftOnly: Session = { ...working, id: 'unpublished', date: '2027-02-14' };
  const data = {
    actor: {
      id: 'administrator',
      roles: ['admin', 'teacher', 'parent'],
      allClasses: true,
      groupIds: [],
      childIds: [],
    },
    sessions: [working, draftOnly],
    publishedSessions: [published],
    staff: [],
    students: [],
  } as unknown as Bootstrap;
  return { data, published, working, draftOnly };
}

test('native operations choose published dates, duties and versions while retaining draft-only planning', () => {
  const { data, published, working, draftOnly } = differingProgrammes();
  const sessions = programmeSessions(data, 'admin');
  assert.deepEqual(sessions, [published, draftOnly]);
  assert.equal(nextSession(sessions, '2027-01-01'), published);
  assert.equal(sessions[0].items[0].slots[0].staffId, 'original');
  const context = staffingContext(data, sessions[0], 'admin', 'planned');
  assert.deepEqual(coverAssignment(context, context, 'lesson', 'teaching', 'cover'), {
    type: 'cover.assign',
    sessionId: published.id,
    itemId: 'lesson',
    slotId: 'teaching',
    staffId: 'cover',
    target: 'published',
    expectedVersion: 3,
  });
  assert.equal(working.version, 8);
  assert.equal(working.items[0].slots[0].staffId, 'draft-teacher');
});

test('administrator Teacher and Parent workspaces show only published programmes and retain all-class teaching access', () => {
  const { data, published } = differingProgrammes();
  assert.deepEqual(programmeSessions(data, 'teacher'), [published]);
  assert.deepEqual(programmeSessions(data, 'parent'), [published]);
  assert.deepEqual(
    timetable(data, programmeSessions(data, 'teacher')[0], 'teacher'),
    published.items,
  );
  assert.deepEqual(programmeSessions({ ...data, publishedSessions: undefined }, 'teacher'), []);
  const teacher = {
    ...data,
    actor: { ...data.actor, roles: ['teacher'] },
    sessions: [published],
    publishedSessions: undefined,
  } as Bootstrap;
  assert.equal(programmeSessions(teacher, 'teacher'), teacher.sessions);
  assert.equal(staffingContext(teacher, published, 'teacher', 'planned')?.target, 'published');
});

test('unpublished native cover explicitly saves the working draft and closed Sundays reject staffing actions', () => {
  const { data, draftOnly } = differingProgrammes();
  const context = staffingContext(data, draftOnly, 'admin', 'live');
  assert.equal(coverAssignment(context, context, 'lesson', 'teaching', 'cover')?.target, 'working');
  assert.equal(
    coverAssignment(context, context, 'lesson', 'teaching', 'cover')?.expectedVersion,
    draftOnly.version,
  );
  for (const status of ['completed', 'cancelled'] as const) {
    const closed = { ...draftOnly, status };
    const closedContext = staffingContext(data, closed, 'admin', 'live');
    assert.equal(staffingOpen(closed), false);
    assert.equal(
      coverAssignment(closedContext, closedContext, 'lesson', 'teaching', 'cover'),
      null,
    );
  }
  assert.equal(staffingOpen(undefined), false);
  assert.equal(coverAssignment(context, context, 'missing-item', 'teaching', 'cover'), null);
});

test('old native staffing results cannot be reused after workspace, mode, identity, Sunday or snapshot changes', () => {
  const { data, published } = differingProgrammes();
  const requested = staffingContext(data, published, 'admin', 'planned')!;
  assert.equal(sameStaffingContext(requested, requested), true);
  const changed = [
    staffingContext(data, published, 'teacher', 'planned'),
    staffingContext(data, published, 'admin', 'live'),
    staffingContext(
      { ...data, actor: { ...data.actor, id: 'another-account' } },
      published,
      'admin',
      'planned',
    ),
    staffingContext(data, { ...published, id: 'other-sunday' }, 'admin', 'planned'),
    staffingContext(data, { ...published, version: 4 }, 'admin', 'planned'),
    staffingContext({ ...data }, published, 'admin', 'planned'),
    { ...requested, target: 'working' as const },
    null,
  ];
  for (const current of changed) {
    assert.equal(sameStaffingContext(requested, current), false);
    assert.equal(coverAssignment(requested, current, 'lesson', 'teaching', 'cover'), null);
  }
  // Even accidental in-place mutation must not reuse the captured old revision.
  published.version++;
  assert.equal(sameStaffingContext(requested, requested), false);
  assert.equal(coverAssignment(requested, requested, 'lesson', 'teaching', 'cover'), null);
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
