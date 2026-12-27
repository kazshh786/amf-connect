import test from 'node:test';
import assert from 'node:assert/strict';
import type { Bootstrap, LessonPlan, ScheduleItem, Session } from '../packages/contracts/src/index';
import {
  calendarItems,
  calendarProgrammes,
  layoutCalendarItems,
  londonClock,
  matchingCalendarPlans,
  shiftSunday,
  sundayForDate,
  unscheduledCalendarPlans,
} from '../apps/web/src/sunday-calendar-model';

function item(
  id: string,
  start = '10:00',
  end = '10:50',
  extra: Partial<ScheduleItem> = {},
): ScheduleItem {
  return {
    id,
    title: id,
    kind: 'Lesson',
    start,
    end,
    location: 'Room one',
    visibility: 'groups',
    groupIds: ['islamic-studies/A1'],
    instructions: '',
    slots: [],
    ...extra,
  };
}

function session(extra: Partial<Session> = {}): Session {
  return {
    id: 'sunday',
    date: '2027-01-10',
    title: 'Sunday Madrassa',
    status: 'published',
    version: 1,
    items: [],
    responses: {},
    tasks: [],
    ...extra,
  };
}

function data(extra: Partial<Bootstrap> = {}): Bootstrap {
  return {
    actor: {
      id: 'staff-account',
      name: 'Test teacher',
      email: 'teacher@example.invalid',
      roles: ['teacher'],
      allClasses: false,
      groupIds: ['islamic-studies/A1'],
      childIds: [],
    },
    demo: true,
    subjects: [],
    groups: [],
    staff: [
      {
        id: 'staff-profile',
        userId: 'staff-account',
        name: 'Test teacher',
        email: 'teacher@example.invalid',
        active: true,
        approvedRoles: ['teacher'],
        approvedGroups: ['islamic-studies/A1'],
        safeguardingCleared: true,
      },
    ],
    students: [],
    sessions: [],
    attendance: [],
    leaveRequests: [],
    invoices: [],
    lessons: [],
    lessonPlans: [],
    editablePlanGroupIds: ['islamic-studies/A1'],
    assessments: [],
    announcements: [],
    threads: [],
    pages: [],
    deliveries: [],
    audit: [],
    settings: {
      name: 'Test Madrassa',
      timezone: 'Europe/London',
      confirmationDaysBefore: 2,
      reminderDaysBefore: 1,
      startTime: '09:45',
      endTime: '14:30',
      contactEmail: 'office@example.invalid',
    },
    ...extra,
  };
}

function plan(id: string, extra: Partial<LessonPlan> = {}): LessonPlan {
  return {
    id,
    groupId: 'islamic-studies/A1',
    academicYear: '2026-2027',
    title: id,
    plannedDate: '2027-01-10',
    period: 1,
    objectives: '',
    activities: '',
    preparation: '',
    coverNotes: '',
    links: [],
    version: 1,
    status: 'planned',
    files: [],
    createdAt: '2027-01-01T12:00:00Z',
    createdBy: 'teacher',
    updatedAt: '2027-01-01T12:00:00Z',
    updatedBy: 'teacher',
    history: [],
    canEdit: true,
    canComplete: true,
    ...extra,
  };
}

test('Sunday navigation crosses year and UK clock changes without moving the date', () => {
  assert.equal(sundayForDate('2027-01-04'), '2027-01-10');
  assert.equal(sundayForDate('2027-01-10'), '2027-01-10');
  assert.equal(shiftSunday('2026-12-27', 1), '2027-01-03');
  assert.equal(shiftSunday('2027-01-03', -1), '2026-12-27');
  assert.equal(shiftSunday('2027-03-21', 1), '2027-03-28');
  assert.equal(shiftSunday('2027-03-28', 1), '2027-04-04');
  assert.equal(shiftSunday('2027-10-31', 1), '2027-11-07');
  assert.throws(() => sundayForDate('2027-02-30'), RangeError);
  assert.throws(() => shiftSunday('2027-01-10', 0.5), RangeError);
  assert.throws(() => shiftSunday('2027-01-10', Number.POSITIVE_INFINITY), RangeError);
});

test('the now marker follows London midnight and daylight saving time', () => {
  assert.deepEqual(londonClock(new Date('2027-06-05T23:30:00Z')), {
    date: '2027-06-06',
    minutes: 30,
  });
  assert.deepEqual(londonClock(new Date('2027-01-10T00:00:00Z')), {
    date: '2027-01-10',
    minutes: 0,
  });
  assert.deepEqual(londonClock(new Date('2027-03-28T01:30:00Z')), {
    date: '2027-03-28',
    minutes: 150,
  });
  assert.deepEqual(londonClock(new Date('2027-10-31T01:30:00Z')), {
    date: '2027-10-31',
    minutes: 90,
  });
});

test('operational admin calendar preserves the published date and lesson while the editor sees its draft', () => {
  const published = session({ title: 'Published programme', items: [item('published-lesson')] });
  const working = session({
    date: '2027-02-14',
    title: 'Unpublished edit',
    status: 'draft',
    version: 2,
    items: [item('draft-lesson')],
  });
  const draftOnly = session({ id: 'new', date: '2027-01-17', status: 'draft' });
  const archived = session({ id: 'old', date: '2027-01-03', status: 'completed' });
  const state = data({ sessions: [working, draftOnly], publishedSessions: [published, archived] });
  state.actor = { ...state.actor, roles: ['admin', 'teacher', 'parent'], allClasses: true };
  assert.deepEqual(
    calendarProgrammes(state, 'admin').map((value) => [value.id, value.date, value.title]),
    [
      ['old', '2027-01-03', 'Sunday Madrassa'],
      ['sunday', '2027-01-10', 'Published programme'],
      ['new', '2027-01-17', 'Sunday Madrassa'],
    ],
  );
  assert.deepEqual(calendarProgrammes(state, 'admin', 'working'), [draftOnly, working]);
  assert.equal(state.sessions[0], working);
  assert.equal(state.publishedSessions?.[0], published);
});

test('teacher and parent presentation never fall back to an administrator working draft', () => {
  const published = session();
  const working = session({ status: 'draft', title: 'Private draft' });
  const state = data({ sessions: [working], publishedSessions: [published] });
  state.actor = { ...state.actor, roles: ['admin', 'teacher', 'parent'], allClasses: true };
  assert.deepEqual(calendarProgrammes(state, 'teacher', 'working'), [published]);
  assert.deepEqual(calendarProgrammes(state, 'parent'), [published]);
  assert.deepEqual(calendarProgrammes({ ...state, publishedSessions: undefined }, 'teacher'), []);
  const scoped = data({ sessions: [published, session({ id: 'invalid-draft', status: 'draft' })] });
  assert.deepEqual(calendarProgrammes(scoped, 'teacher'), [published]);
  assert.deepEqual(calendarProgrammes(scoped, 'admin'), []);
});

test('my timetable uses actual duties, includes general activities, and does not invent approved-class assignments', () => {
  const own = item('assigned', '10:00', '10:50', {
    groupIds: ['islamic-studies/A1', 'islamic-studies/A2'],
    slots: [
      { id: 'own-slot', role: 'teacher', groupId: 'islamic-studies/A1', staffId: 'staff-profile' },
      {
        id: 'other-slot',
        role: 'teacher',
        groupId: 'islamic-studies/A2',
        staffId: 'other-profile',
      },
    ],
  });
  const cover = item('assigned-cover', '11:00', '11:50', {
    groupIds: ['islamic-studies/E2'],
    slots: [
      {
        id: 'cover-slot',
        role: 'teacher',
        groupId: 'islamic-studies/E2',
        staffId: 'staff-profile',
      },
    ],
  });
  const assembly = item('assembly', '09:45', '10:00', {
    kind: 'Assembly',
    visibility: 'all',
    groupIds: [],
  });
  const briefing = item('briefing', '09:30', '09:45', {
    kind: 'Staff',
    visibility: 'staff',
    groupIds: [],
  });
  const unassigned = item('permitted-but-not-assigned');
  const broadcastLesson = item('another-class', '12:00', '12:50', { visibility: 'all' });
  const parentOnly = item('parent-meeting', '13:00', '13:30', {
    visibility: 'parents',
    kind: 'Meeting',
    groupIds: [],
  });
  const programme = session({
    items: [assembly, briefing, own, cover, unassigned, broadcastLesson, parentOnly],
  });
  const state = data();
  const mine = calendarItems(state, 'teacher', programme, 'mine');
  assert.deepEqual(
    mine.map((value) => value.id),
    ['assembly', 'briefing', 'assigned', 'assigned-cover'],
  );
  assert.deepEqual(mine.find((value) => value.id === 'assigned')?.groupIds, ['islamic-studies/A1']);
  assert.deepEqual(
    mine.find((value) => value.id === 'assigned')?.slots.map((slot) => slot.id),
    ['own-slot'],
  );
  assert.deepEqual(calendarItems(state, 'teacher', programme, 'all'), mine);
  assert.equal(own.slots.length, 2);
  state.actor = { ...state.actor, roles: ['admin', 'teacher'], allClasses: true };
  assert.deepEqual(calendarItems(state, 'teacher', programme, 'all'), programme.items);
  assert.deepEqual(calendarItems(state, 'teacher', programme, 'mine'), mine);
  state.staff[0].active = false;
  assert.deepEqual(
    calendarItems(state, 'teacher', programme, 'mine').map((value) => value.id),
    ['assembly', 'briefing'],
  );
});

test('an administrator in the parent workspace sees family activities without staff assignments or private plans', () => {
  const state = data();
  state.actor = {
    ...state.actor,
    roles: ['admin', 'teacher', 'parent'],
    allClasses: true,
    childIds: ['own-child'],
  };
  state.students = [
    {
      id: 'own-child',
      name: 'Own child',
      active: true,
      guardianIds: [state.actor.id],
      groupIds: ['islamic-studies/A1'],
    },
    {
      id: 'other-child',
      name: 'Other child',
      active: true,
      guardianIds: ['other'],
      groupIds: ['islamic-studies/E2'],
    },
  ];
  const own = item('family-class', '10:00', '10:50', {
    groupIds: ['islamic-studies/A1', 'islamic-studies/A2'],
    slots: [{ id: 'staff-secret', staffId: 'another-teacher', role: 'teacher' }],
  });
  const programme = session({
    items: [
      own,
      item('other-family', '11:00', '11:50', { groupIds: ['islamic-studies/E2'] }),
      item('staff-only', '09:30', '09:45', { kind: 'Staff', visibility: 'staff', groupIds: [] }),
      item('assembly', '09:45', '10:00', { kind: 'Assembly', visibility: 'all', groupIds: [] }),
    ],
  });
  const visible = calendarItems(state, 'parent', programme, 'all');
  assert.deepEqual(
    visible.map((value) => value.id),
    ['family-class', 'assembly'],
  );
  assert.deepEqual(visible[0].groupIds, ['islamic-studies/A1']);
  assert.deepEqual(visible[0].slots, []);
  state.lessonPlans = [plan('private plan')];
  assert.deepEqual(matchingCalendarPlans(state, 'parent', programme, own), []);
});

test('calendar plans use response period context and retain an authorised cover handover', () => {
  const second = item('second', '12:20', '13:05', {
    groupIds: ['islamic-studies/E2'],
    lessonPeriodContext: {
      sessionId: 'sunday',
      sessionVersion: 1,
      date: '2027-01-10',
      periods: { 'islamic-studies/E2': 2 },
    },
  });
  const programme = session({ items: [second] });
  const correct = plan('cover second period', {
    groupId: 'islamic-studies/E2',
    period: 2,
    canEdit: false,
    canComplete: true,
  });
  const wrongPeriod = plan('first period', { groupId: 'islamic-studies/E2', period: 1 });
  const wrongItem = plan('explicit other lesson', {
    groupId: 'islamic-studies/E2',
    sessionId: programme.id,
    itemId: 'other',
  });
  const state = data({ lessonPlans: [correct, wrongPeriod, wrongItem] });
  assert.deepEqual(matchingCalendarPlans(state, 'teacher', programme, second), [correct]);
  assert.deepEqual(
    matchingCalendarPlans(state, 'teacher', { ...programme, version: 2 }, second),
    [],
  );
  assert.deepEqual(
    matchingCalendarPlans(state, 'teacher', { ...programme, date: '2027-01-17' }, second),
    [],
  );
});

test('future dated plans stay available without an invented timetable and parents see no private planning', () => {
  const regular = plan('future class plan', { plannedDate: '2027-02-07' });
  const cover = plan('future authorised cover', {
    groupId: 'islamic-studies/E2',
    plannedDate: '2027-02-07',
    canEdit: false,
    canComplete: true,
  });
  const anotherDate = plan('another week');
  const state = data({ lessonPlans: [cover, regular, anotherDate] });
  const before = structuredClone(state);
  assert.deepEqual(unscheduledCalendarPlans(state, 'teacher', '2027-02-07'), [regular, cover]);
  assert.deepEqual(unscheduledCalendarPlans(state, 'teacher', '2027-02-14'), []);
  assert.deepEqual(state, before);
  state.actor = { ...state.actor, roles: ['admin', 'teacher', 'parent'], allClasses: true };
  assert.deepEqual(unscheduledCalendarPlans(state, 'parent', '2027-02-07', 'all'), []);
});

test('admin personal untimed plans use regular, approved and actually assigned groups while all-class scope stays complete', () => {
  const state = data();
  state.actor = { ...state.actor, roles: ['admin', 'teacher'], allClasses: true };
  state.staff[0].approvedGroups = ['arabic/1'];
  const scheduled = session({
    items: [
      item('cover activity', '10:00', '10:50', {
        groupIds: ['urdu/2'],
        slots: [{ id: 'cover-slot', role: 'teacher', staffId: 'staff-profile', groupId: 'urdu/2' }],
      }),
    ],
  });
  state.sessions = [scheduled];
  state.publishedSessions = [scheduled];
  const regular = plan('regular class');
  const approved = plan('approved group', { groupId: 'arabic/1' });
  const assigned = plan('second cover period', { groupId: 'urdu/2', period: 2 });
  const foreign = plan('other class', { groupId: 'islamic-studies/A2' });
  state.lessonPlans = [regular, approved, assigned, foreign];
  assert.deepEqual(
    unscheduledCalendarPlans(state, 'admin', scheduled.date).map((value) => value.id),
    [approved.id, regular.id, assigned.id],
  );
  assert.deepEqual(
    unscheduledCalendarPlans(state, 'teacher', scheduled.date, 'all').map((value) => value.id),
    [approved.id, regular.id, foreign.id, assigned.id],
  );
});

test('untimed plans exclude matching published or completed periods but retain plans awaiting publication or replacement', () => {
  const first = item('first', '11:05', '11:55');
  const scheduled = session({ items: [first] });
  const timed = plan('first-period plan');
  const untimed = plan('second-period plan', { period: 2 });
  const state = data({ sessions: [scheduled], lessonPlans: [timed, untimed] });
  assert.deepEqual(unscheduledCalendarPlans(state, 'teacher', scheduled.date), [untimed]);
  state.sessions = [{ ...scheduled, status: 'completed' }];
  assert.deepEqual(unscheduledCalendarPlans(state, 'teacher', scheduled.date), [untimed]);
  state.sessions = [{ ...scheduled, status: 'cancelled' }];
  assert.deepEqual(unscheduledCalendarPlans(state, 'teacher', scheduled.date), [timed, untimed]);
  state.actor = { ...state.actor, roles: ['admin', 'teacher'], allClasses: true };
  state.sessions = [{ ...scheduled, status: 'draft' }];
  state.publishedSessions = [];
  assert.deepEqual(unscheduledCalendarPlans(state, 'admin', scheduled.date, 'all'), [
    timed,
    untimed,
  ]);
});

test('parallel and chained calendar events occupy deterministic nonoverlapping lanes', () => {
  const items = [
    item('c', '10:15', '11:00'),
    item('a', '09:00', '10:00'),
    item('b', '09:30', '10:30'),
    item('d', '11:00', '11:30'),
  ];
  const layout = layoutCalendarItems(items);
  assert.deepEqual(
    layout.events.map((event) => [event.item.id, event.column, event.columns]),
    [
      ['a', 0, 2],
      ['b', 1, 2],
      ['c', 0, 2],
      ['d', 0, 1],
    ],
  );
  for (const left of layout.events)
    for (const right of layout.events)
      if (left !== right && left.column === right.column)
        assert.ok(left.end <= right.start || right.end <= left.start);
  assert.deepEqual(layoutCalendarItems(items.slice().reverse()), layout);
  assert.deepEqual(
    items.map((value) => value.id),
    ['c', 'a', 'b', 'd'],
  );
});

test('simultaneous events have separate lanes while adjacent lessons share one', () => {
  const parallel = layoutCalendarItems([item('b'), item('a'), item('c')]);
  assert.deepEqual(
    parallel.events.map((event) => [event.item.id, event.column, event.columns]),
    [
      ['a', 0, 3],
      ['b', 1, 3],
      ['c', 2, 3],
    ],
  );
  const adjacent = layoutCalendarItems([
    item('first', '10:00', '10:50'),
    item('second', '10:50', '11:40'),
  ]);
  assert.ok(adjacent.events.every((event) => event.column === 0 && event.columns === 1));
});

test('time geometry rounds the visible axis without altering event duration and ignores invalid intervals', () => {
  const layout = layoutCalendarItems([
    item('assembly', '09:45', '10:00'),
    item('dismissal', '14:20', '14:30'),
    item('invalid-time', '25:00', '26:00'),
    item('backwards', '12:00', '11:00'),
    item('empty', '12:00', '12:00'),
  ]);
  assert.equal(layout.start, 570);
  assert.equal(layout.end, 870);
  assert.deepEqual(
    layout.events.map((event) => [event.item.id, event.start, event.end]),
    [
      ['assembly', 585, 600],
      ['dismissal', 860, 870],
    ],
  );
  assert.equal(layout.ticks[0], 570);
  assert.equal(layout.ticks.at(-1), 870);
  assert.equal(layoutCalendarItems([item('late', '23:45', '24:00')]).end, 1440);
  assert.deepEqual(layoutCalendarItems([]), {
    start: 540,
    end: 900,
    ticks: Array.from({ length: 13 }, (_, index) => 540 + index * 30),
    events: [],
  });
});
