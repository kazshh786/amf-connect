import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.js';
import { demoState } from '../src/seed.js';
import { validatePlanFile } from '../src/lesson-plans.js';
import {
  academicYearForDate,
  planMatchesActivity,
  type Bootstrap,
  type Command,
  type LessonPlanInput,
  type Session,
} from '../../../packages/contracts/src/index.js';
let app: Awaited<ReturnType<typeof buildApp>>;
let directory: string;
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'amf-plan-test-'));
  app = await buildApp({
    demo: true,
    databasePath: path.join(directory, 'db'),
    planFileQuotaBytes: 512,
  });
});
after(async () => {
  await app?.close();
  await rm(directory, { recursive: true, force: true });
});
beforeEach(async () => {
  await app.amfStore.query('DELETE FROM amf.outbox');
  await app.amfStore.mutate((state) => Object.assign(state, demoState()));
});
const headers = (actor = 'admin') => ({ authorization: `Bearer demo:${actor}` });
const get = async (actor = 'admin') =>
  (await app.inject({ url: '/v1/bootstrap', headers: headers(actor) })).json<Bootstrap>();
const command = (payload: Command, actor = 'admin') =>
  app.inject({ method: 'POST', url: '/v1/commands', headers: headers(actor), payload });
const input = (id: string, extra: Partial<LessonPlanInput> = {}): LessonPlanInput => ({
  id,
  groupId: 'islamic-studies/A1',
  academicYear: '2026-2027',
  curriculumLessonId: 'tarbiyah-1a-01',
  title: 'Class lesson',
  plannedDate: '2027-01-17',
  period: 1,
  objectives: 'Understand the topic',
  activities: 'Discuss and practise',
  preparation: 'Print worksheet',
  coverNotes: 'Use the lesson resources',
  links: [],
  ...extra,
});
const save = (plan: LessonPlanInput, actor = 'admin', expectedVersion?: number) =>
  command({ type: 'plan.save', plan, expectedVersion }, actor);
const plans = async (actor = 'admin') => (await get(actor)).lessonPlans;
const upload = (
  planId: string,
  expectedVersion: number,
  actor = 'admin',
  bytes = Buffer.from('%PDF-1.7\nsynthetic teaching resource'),
  name = 'lesson.pdf',
  mimeType = 'application/pdf',
) =>
  app.inject({
    method: 'POST',
    url: `/v1/lesson-plans/${planId}/files`,
    headers: headers(actor),
    payload: { name, mimeType, dataBase64: bytes.toString('base64'), expectedVersion },
  });

test('plans and completion are independent per class while parents receive no private teaching material', async () => {
  assert.equal((await save(input('a1'), 'teacher')).statusCode, 200);
  assert.equal(
    (await save(input('a2', { groupId: 'islamic-studies/A2' }), 'teacher')).statusCode,
    403,
  );
  assert.equal((await save(input('a2', { groupId: 'islamic-studies/A2' }))).statusCode, 200);
  assert.equal((await plans()).length, 2);
  const teacher = await get('teacher');
  assert.deepEqual(
    teacher.lessonPlans.map((plan) => plan.id),
    ['a1'],
  );
  assert.equal(teacher.lessonPlans[0].canEdit, true);
  assert.equal(teacher.lessonPlans[0].canComplete, true);
  assert.ok(teacher.editablePlanGroupIds.includes('islamic-studies/A1'));
  for (const actor of ['parent', 'parent-other']) {
    const response = await get(actor);
    assert.deepEqual(response.lessonPlans, []);
    assert.deepEqual(response.editablePlanGroupIds, []);
    assert.equal((await save(input('parent-attempt'), actor)).statusCode, 403);
  }
  // A teacher-parent account does not inherit private teaching access from its child.
  await app.amfStore.mutate((state) => {
    state.accounts.find((account) => account.id === 'parent')!.roles = ['parent', 'teacher'];
  });
  assert.deepEqual(await plans('parent'), []);
});

test('academic year, catalogue band, calendar and resource-link validation are enforced server-side', async () => {
  for (const bad of [
    input('bad-band', { curriculumLessonId: 'tarbiyah-1b-01' }),
    input('bad-topic', { curriculumLessonId: 'invented-lesson' }),
    input('bad-subject', { groupId: 'urdu/1' }),
    input('bad-year', { academicYear: '2026-2028' }),
    input('out-of-year', { plannedDate: '2027-09-05' }),
    input('not-sunday', { plannedDate: '2027-01-18' }),
    input('bad-date', { plannedDate: '2027-02-30' }),
    input('half-binding', { sessionId: 'sunday-id' }),
    input('bad-url', { links: [{ id: 'link', title: 'Unsafe link', url: 'javascript:alert(1)' }] }),
    input('credentials', {
      links: [
        {
          id: 'link',
          title: 'Credential link',
          url: 'https://name:secret@example.invalid/resource',
        },
      ],
    }),
  ])
    assert.equal((await save(bad)).statusCode, 422, bad.id);
  assert.equal(
    (
      await save(
        input('custom', {
          groupId: 'urdu/1',
          curriculumLessonId: undefined,
          title: 'Custom Urdu plan',
          plannedDate: undefined,
        }),
      )
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await save(
        input('links', {
          links: [
            {
              id: 'reference',
              title: 'External resource',
              url: 'https://example.invalid/worksheet',
            },
          ],
        }),
      )
    ).statusCode,
    200,
  );
});

test('class teachers can edit content on an existing draft binding without gaining draft scheduling or cover access', async () => {
  await app.amfStore.mutate((state) => {
    const session = state.sessions[0];
    session.id = 'private-draft';
    session.date = '2027-01-17';
    session.status = 'draft';
    const item = session.items.find((value) => value.id === 'item-islamic-studies')!;
    item.groupIds.push('urdu/1');
    item.slots.find((slot) => slot.groupId === 'islamic-studies/A1')!.staffId = 'cover-1';
    const other = structuredClone(item);
    other.id = 'private-second-lesson';
    other.start = '13:00';
    other.end = '13:45';
    session.items.push(other);
    state.publishedSessions = [];
  });
  const original = input('draft-bound', {
    sessionId: 'private-draft',
    itemId: 'item-islamic-studies',
  });
  assert.equal((await save(original)).statusCode, 200);
  const teacher = await get('teacher');
  assert.equal(teacher.lessonPlans[0].canEdit, true);
  assert.deepEqual(teacher.sessions, []);
  assert.deepEqual(await plans('cover-1'), []);
  assert.equal((await save(original, 'cover-1', 1)).statusCode, 403);
  const edited = {
    ...original,
    objectives: 'Teacher-prepared learning objective',
    activities: 'Teach the topic with a short practical activity.',
    coverNotes: 'The worksheet is ready for a cover teacher.',
  };
  assert.equal((await save(edited, 'teacher', 1)).statusCode, 200);
  assert.equal((await plans('teacher'))[0].activities, edited.activities);
  assert.equal((await plans('teacher'))[0].version, 2);
  assert.equal((await save(edited, 'teacher', 1)).statusCode, 409);

  // The exception preserves an authorised binding; it cannot create one.
  assert.equal((await save({ ...edited, id: 'new-draft-binding' }, 'teacher')).statusCode, 422);
  assert.equal((await save(input('originally-unbound'), 'teacher')).statusCode, 200);
  assert.equal((await save({ ...edited, id: 'originally-unbound' }, 'teacher', 1)).statusCode, 422);
  for (const changes of [
    { period: 2 },
    { itemId: 'private-second-lesson' },
    { sessionId: 'different-draft' },
    { plannedDate: '2027-01-24' },
    { groupId: 'urdu/1', curriculumLessonId: undefined },
  ])
    assert.equal((await save({ ...edited, ...changes }, 'teacher', 2)).statusCode, 422);

  const working = (await app.amfStore.read()).sessions[0];
  for (const invalidTarget of ['cancelled', 'missing-item', 'missing-programme']) {
    await app.amfStore.mutate((state) => {
      state.sessions = invalidTarget === 'missing-programme' ? [] : [structuredClone(working)];
      if (invalidTarget === 'cancelled') state.sessions[0].status = 'cancelled';
      if (invalidTarget === 'missing-item')
        state.sessions[0].items = state.sessions[0].items.filter(
          (item) => item.id !== original.itemId,
        );
    });
    assert.equal((await save(edited, 'teacher', 2)).statusCode, 422, invalidTarget);
  }
  assert.equal((await plans('teacher')).find((plan) => plan.id === edited.id)!.version, 2);
  assert.deepEqual(await plans('cover-1'), []);
  assert.deepEqual((await get('teacher')).sessions, []);
});

test('bulk annual planning is atomic and supports intentional revision topics within one period', async () => {
  const revisionBefore = (
    await app.amfStore.query("SELECT value FROM amf.metadata WHERE key='revision'")
  ).rows[0].value;
  const failed = await command(
    {
      type: 'plan.bulkSave',
      plans: [
        { plan: input('first') },
        { plan: input('wrong-band', { curriculumLessonId: 'tarbiyah-1b-01' }) },
      ],
    },
    'teacher',
  );
  assert.equal(failed.statusCode, 422);
  assert.deepEqual(await plans(), []);
  assert.equal(
    (await app.amfStore.query("SELECT value FROM amf.metadata WHERE key='revision'")).rows[0].value,
    revisionBefore,
  );
  const valid = await command(
    {
      type: 'plan.bulkSave',
      plans: [
        { plan: input('first') },
        { plan: input('revision', { title: 'Revision of the topic' }) },
      ],
    },
    'teacher',
  );
  assert.equal(valid.statusCode, 200, valid.body);
  assert.equal((await plans()).length, 2);
  const duplicate = await command({
    type: 'plan.bulkSave',
    plans: [{ plan: input('duplicate') }, { plan: input('duplicate') }],
  });
  assert.equal(duplicate.statusCode, 422);
  const excessive = await command({
    type: 'plan.bulkSave',
    plans: Array.from({ length: 121 }, (_, i) => ({ plan: input(`plan-${i}`) })),
  });
  assert.equal(excessive.statusCode, 422);
});

test('completion and reopening preserve history and require versions before rescheduling', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-17T13:00:00Z') });
  assert.equal((await save(input('complete'), 'teacher')).statusCode, 200);
  const mark = {
    type: 'plan.complete' as const,
    planId: 'complete',
    expectedVersion: 1,
    taughtDate: '2027-01-17',
    notes: 'Completed the discussion.',
  };
  assert.equal((await command({ ...mark, taughtDate: '2027-01-18' }, 'teacher')).statusCode, 422);
  const attempts = await Promise.all([command(mark, 'teacher'), command(mark, 'teacher')]);
  assert.deepEqual(attempts.map((result) => result.statusCode).sort(), [200, 409]);
  const completed = (await plans())[0];
  assert.equal(completed.status, 'taught');
  assert.equal(completed.taughtDate, '2027-01-17');
  assert.equal(completed.completedBy, 'teacher');
  assert.equal(
    (await save(input('complete', { plannedDate: '2027-01-24' }), 'teacher', completed.version))
      .statusCode,
    409,
  );
  assert.equal(
    (
      await command(
        { type: 'plan.delete', planId: completed.id, expectedVersion: completed.version },
        'teacher',
      )
    ).statusCode,
    409,
  );
  assert.equal(
    (
      await command(
        {
          type: 'plan.reopen',
          planId: completed.id,
          expectedVersion: completed.version,
          reason: 'More practice required.',
        },
        'teacher',
      )
    ).statusCode,
    200,
  );
  const reopened = (await plans())[0];
  assert.equal(reopened.status, 'planned');
  assert.equal(reopened.taughtDate, undefined);
  assert.ok(
    reopened.history.some(
      (event) =>
        event.action === 'taught' &&
        event.taughtDate === '2027-01-17' &&
        event.curriculumLessonId === 'tarbiyah-1a-01',
    ),
  );
  assert.ok(
    reopened.history.some(
      (event) => event.action === 'reopened' && event.taughtDate === '2027-01-17',
    ),
  );
  assert.equal(
    (await save(input('complete', { plannedDate: '2027-01-24' }), 'teacher', reopened.version))
      .statusCode,
    200,
  );
});

test('unbound completion respects published cancellation and matches the class and teaching period', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-17T15:00:00Z') });
  await app.amfStore.mutate((state) => {
    const working = state.sessions[0];
    working.id = 'cancelled-programme';
    working.date = '2027-01-17';
    working.status = 'draft';
    const second = structuredClone(
      working.items.find((item) => item.id === 'item-islamic-studies')!,
    );
    second.id = 'second-islamic-studies';
    second.start = '13:00';
    second.end = '13:45';
    working.items.push(second);
    const published = structuredClone(working);
    published.status = 'cancelled';
    state.publishedSessions = [published];
  });
  assert.equal((await save(input('cancelled-first'), 'teacher')).statusCode, 200);
  assert.equal((await save(input('cancelled-second', { period: 2 }), 'teacher')).statusCode, 200);
  const complete = (planId: string, actor = 'teacher') =>
    command(
      {
        type: 'plan.complete',
        planId,
        expectedVersion: 1,
        taughtDate: '2027-01-17',
        notes: '',
      },
      actor,
    );
  for (const actor of ['teacher', 'admin']) {
    const result = await complete('cancelled-first', actor);
    assert.equal(result.statusCode, 422, result.body);
    assert.match(result.json().error, /cancelled Sunday.*Reschedule/);
  }
  assert.equal((await complete('cancelled-second')).statusCode, 422);
  const unchanged = (await plans()).find((plan) => plan.id === 'cancelled-first')!;
  assert.equal(unchanged.status, 'planned');
  assert.equal(unchanged.version, 1);
  assert.deepEqual(
    unchanged.history.map((event) => event.action),
    ['created'],
  );

  // An open duplicate for another class is not an applicable alternative.
  await app.amfStore.mutate((state) => {
    const other = structuredClone(state.publishedSessions[0]);
    other.id = 'other-class-programme';
    other.status = 'published';
    other.items = other.items.map((item) => ({
      ...item,
      groupIds: item.groupIds.filter((id) => id !== 'islamic-studies/A1'),
    }));
    state.publishedSessions.push(other);
  });
  assert.equal((await complete('cancelled-first')).statusCode, 422);

  // A genuine open period-one alternative permits period one, not period two.
  await app.amfStore.mutate((state) => {
    const replacement = structuredClone(
      state.publishedSessions.find((session) => session.id === 'cancelled-programme')!,
    );
    replacement.id = 'replacement-programme';
    replacement.status = 'published';
    replacement.items = replacement.items.filter((item) => item.id !== 'second-islamic-studies');
    state.publishedSessions.push(replacement);
  });
  assert.equal((await complete('cancelled-second')).statusCode, 422);
  assert.equal((await complete('cancelled-first')).statusCode, 200);
});

test('completion isolates explicit programme bindings and gives published snapshots priority', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-17T15:00:00Z') });
  await app.amfStore.mutate((state) => {
    const active = state.sessions[0];
    active.id = 'active-programme';
    active.date = '2027-01-17';
    active.status = 'published';
    const duplicate = structuredClone(active);
    duplicate.id = 'cancelled-duplicate';
    state.sessions = [active, duplicate];
    state.publishedSessions = structuredClone(state.sessions);
    const draftOnly = structuredClone(
      duplicate.items.find((item) => item.id === 'item-islamic-studies')!,
    );
    draftOnly.id = 'draft-only-activity';
    duplicate.items.push(draftOnly);
    duplicate.status = 'draft';
  });
  for (const [id, sessionId, itemId] of [
    ['active-bound', 'active-programme', 'item-islamic-studies'],
    ['cancelled-bound', 'cancelled-duplicate', 'item-islamic-studies'],
    ['draft-only-bound', 'cancelled-duplicate', 'draft-only-activity'],
  ])
    assert.equal((await save(input(id, { sessionId, itemId }))).statusCode, 200);
  assert.equal((await save(input('active-unbound'), 'teacher')).statusCode, 200);
  await app.amfStore.mutate((state) => {
    state.publishedSessions.find((session) => session.id === 'cancelled-duplicate')!.status =
      'cancelled';
    // Neither inverse working-state edit may override its published snapshot.
    state.sessions.find((session) => session.id === 'active-programme')!.status = 'cancelled';
    state.sessions.find((session) => session.id === 'cancelled-duplicate')!.status = 'draft';
  });
  for (const [planId, expectedStatus] of [
    ['active-bound', 200],
    ['cancelled-bound', 422],
    ['draft-only-bound', 422],
    ['active-unbound', 200],
  ] as const) {
    const result = await command(
      {
        type: 'plan.complete',
        planId,
        expectedVersion: 1,
        taughtDate: '2027-01-17',
        notes: '',
      },
      'teacher',
    );
    assert.equal(result.statusCode, expectedStatus, `${planId}: ${result.body}`);
  }
});

test('one shared timetable matcher distinguishes teaching periods and explicit special activities', () => {
  const groupId = 'islamic-studies/A1';
  const item = (id: string, kind: string, start: string) => ({
    id,
    title: id,
    kind,
    start,
    end: start,
    groupIds: [groupId],
    slots: [],
    location: '',
    visibility: 'groups' as const,
    instructions: '',
  });
  const session: Session = {
    id: 'session',
    date: '2027-01-17',
    title: 'Test programme',
    status: 'published',
    version: 1,
    responses: {},
    tasks: [],
    items: [
      item('second', 'Lesson', '12:00'),
      item('special', 'Jashan', '09:00'),
      item('first', 'Lesson', '11:00'),
    ],
  };
  assert.equal(planMatchesActivity(input('first'), session, session.items[2]), true);
  assert.equal(
    planMatchesActivity(input('second', { period: 2 }), session, session.items[0]),
    true,
  );
  assert.equal(planMatchesActivity(input('first'), session, session.items[1]), false);
  assert.equal(
    planMatchesActivity(
      input('special', { sessionId: 'session', itemId: 'special' }),
      session,
      session.items[1],
    ),
    true,
  );
  assert.equal(
    planMatchesActivity(
      input('other-date', { plannedDate: '2027-01-24' }),
      session,
      session.items[2],
    ),
    false,
  );
  assert.equal(academicYearForDate('2027-08-31'), '2026-2027');
  assert.equal(academicYearForDate('2027-09-01'), '2027-2028');
});

async function arrangeCover(date: string) {
  await app.amfStore.mutate((state) => {
    const session = state.sessions[0];
    session.date = date;
    const first = session.items.find((item) => item.id === 'item-islamic-studies')!;
    first.slots.find((slot) => slot.groupId === 'islamic-studies/A1')!.staffId = 'cover-1';
    const second = structuredClone(first);
    second.id = 'second-islamic-studies';
    second.start = '13:00';
    second.end = '13:45';
    second.slots = second.slots.map((slot) => ({
      ...slot,
      id: `second-${slot.id}`,
      staffId: slot.groupId === 'islamic-studies/A1' ? 'cover-2' : slot.staffId,
    }));
    session.items.push(second);
    state.publishedSessions = [structuredClone(session)];
    // A working edit must not grant cover access or alter the published lesson.
    session.items
      .find((item) => item.id === 'item-islamic-studies')!
      .slots.find((slot) => slot.groupId === 'islamic-studies/A1')!.staffId = 'teacher-3';
    session.status = 'draft';
  });
}
test('future cover sees only its assigned published plan without gaining class-year or pupil access', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T12:00:00Z') });
  await arrangeCover('2027-01-17');
  for (const plan of [
    input('first'),
    input('second', { period: 2 }),
    input('later', { plannedDate: '2027-01-24' }),
    input('backlog', { plannedDate: undefined }),
  ])
    assert.equal((await save(plan)).statusCode, 200);
  const cover = await get('cover-1');
  assert.deepEqual(
    cover.lessonPlans.map((plan) => plan.id),
    ['first'],
  );
  assert.equal(cover.lessonPlans[0].canEdit, false);
  assert.equal(cover.lessonPlans[0].canComplete, true);
  assert.deepEqual(cover.editablePlanGroupIds, []);
  assert.deepEqual(cover.actor.groupIds, []);
  assert.deepEqual(cover.students, []);
  assert.ok(cover.groups.some((group) => group.id === 'islamic-studies/A1'));
  const secondCover = await get('cover-2');
  assert.deepEqual(
    secondCover.lessonPlans.map((plan) => plan.id),
    ['second'],
  );
  const scopedSession = secondCover.sessions.find((session) => session.date === '2027-01-17')!;
  const secondItem = scopedSession.items.find((item) => item.id === 'second-islamic-studies')!;
  assert.ok(secondItem);
  assert.equal(
    scopedSession.items.some((item) => item.id === 'item-islamic-studies'),
    false,
  );
  assert.equal(secondItem.lessonPeriodContext?.periods['islamic-studies/A1'], 2);
  assert.equal(planMatchesActivity(secondCover.lessonPlans[0], scopedSession, secondItem), true);
  assert.equal(planMatchesActivity(input('first'), scopedSession, secondItem), false);
  assert.equal(
    planMatchesActivity(
      secondCover.lessonPlans[0],
      { ...scopedSession, version: scopedSession.version + 1 },
      secondItem,
    ),
    false,
  );
  assert.equal((await save(input('first'), 'cover-1', 1)).statusCode, 403);
  assert.equal((await upload('first', 1, 'cover-1')).statusCode, 403);
  assert.equal(
    (
      await command(
        {
          type: 'plan.complete',
          planId: 'first',
          expectedVersion: 1,
          taughtDate: '2026-12-01',
          notes: '',
        },
        'cover-1',
      )
    ).statusCode,
    422,
  );
  assert.deepEqual(await plans('teacher-3'), []);
});

test('cover resource access and completion end immediately when the published assignment or membership changes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-17T13:00:00Z') });
  await arrangeCover('2027-01-17');
  assert.equal((await save(input('first'))).statusCode, 200);
  const uploaded = await upload('first', 1);
  assert.equal(uploaded.statusCode, 200, uploaded.body);
  const fileId = uploaded.json().id;
  const route = `/v1/lesson-plans/first/files/${fileId}`;
  assert.equal((await app.inject({ url: route, headers: headers('cover-1') })).statusCode, 200);
  assert.equal(
    (
      await command(
        {
          type: 'plan.complete',
          planId: 'first',
          expectedVersion: 2,
          taughtDate: '2027-01-17',
          notes: 'Cover taught the lesson.',
        },
        'cover-1',
      )
    ).statusCode,
    200,
  );
  await app.amfStore.mutate((state) => {
    state.publishedSessions[0].items
      .find((item) => item.id === 'item-islamic-studies')!
      .slots.find((slot) => slot.groupId === 'islamic-studies/A1')!.staffId = 'cover-2';
  });
  assert.equal((await app.inject({ url: route, headers: headers('cover-1') })).statusCode, 403);
  assert.deepEqual(await plans('cover-1'), []);
  await app.amfStore.mutate((state) => {
    state.accounts.find((account) => account.id === 'cover-2')!.active = false;
  });
  assert.equal((await app.inject({ url: route, headers: headers('cover-2') })).statusCode, 403);
});

test('private attachments persist as binary rows and enforce permissions, versions and deletion', async () => {
  assert.equal((await save(input('files'), 'teacher')).statusCode, 200);
  const uploaded = await upload('files', 1, 'teacher');
  assert.equal(uploaded.statusCode, 200, uploaded.body);
  const fileId = uploaded.json().id;
  const route = `/v1/lesson-plans/files/files/${fileId}`;
  assert.equal((await app.inject({ url: route })).statusCode, 401);
  for (const actor of ['parent', 'parent-other', 'teacher-2'])
    assert.equal((await app.inject({ url: route, headers: headers(actor) })).statusCode, 403);
  const downloaded = await app.inject({ url: route, headers: headers('teacher') });
  assert.equal(downloaded.statusCode, 200);
  assert.equal(downloaded.body, '%PDF-1.7\nsynthetic teaching resource');
  assert.match(String(downloaded.headers['content-disposition']), /^attachment;/);
  assert.equal(downloaded.headers['x-content-type-options'], 'nosniff');
  const plan = (await plans())[0];
  assert.equal(plan.version, 2);
  assert.equal(plan.files[0].mimeType, 'application/pdf');
  const bootstrap = (await app.inject({ url: '/v1/bootstrap', headers: headers('teacher') })).body;
  assert.ok(!bootstrap.includes('synthetic teaching resource'));
  assert.ok(
    !bootstrap.includes(Buffer.from('%PDF-1.7\nsynthetic teaching resource').toString('base64')),
  );
  assert.equal((await upload('files', 1, 'teacher')).statusCode, 409);
  const removeFile = (expectedVersion: number, actor = 'teacher') =>
    app.inject({
      method: 'POST',
      url: route + '/remove',
      headers: headers(actor),
      payload: { expectedVersion },
    });
  assert.equal((await removeFile(1)).statusCode, 409);
  assert.equal((await removeFile(2, 'parent')).statusCode, 403);
  assert.equal((await removeFile(2)).statusCode, 200);
  assert.equal(
    (await app.amfStore.query('SELECT count(*)::int AS count FROM amf.lesson_files')).rows[0].count,
    0,
  );
  assert.equal((await app.inject({ url: route, headers: headers('teacher') })).statusCode, 404);
});

test('file validation rejects active formats, misleading names, malformed content, oversized files and library overflow', async () => {
  assert.equal((await save(input('validation'))).statusCode, 200);
  for (const [name, mime, bytes] of [
    ['attack.html', 'text/html', Buffer.from('<script>unsafe</script>')],
    ['../lesson.pdf', 'application/pdf', Buffer.from('%PDF-1.7')],
    ['lesson.pdf', 'application/pdf', Buffer.from('not a PDF')],
    ['lesson.pdf', 'image/png', Buffer.from('%PDF-1.7')],
    ['binary.txt', 'text/plain', Buffer.from([0, 1, 2, 3])],
    [
      'fake.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      Buffer.from('PK\x03\x04not an Office archive'),
    ],
    ['large.pdf', 'application/pdf', Buffer.alloc(8 * 1024 * 1024 + 1)],
  ] as const) {
    const response = await upload('validation', 1, 'admin', bytes, name, mime);
    assert.equal(response.statusCode, 422, `${name}: ${response.body}`);
  }
  const large = Buffer.from('%PDF-1.7\n' + 'x'.repeat(380));
  assert.equal((await upload('validation', 1, 'admin', large)).statusCode, 200);
  assert.equal((await upload('validation', 2, 'admin', large)).statusCode, 422);
  assert.equal(
    (await app.amfStore.query('SELECT count(*)::int AS count FROM amf.lesson_files')).rows[0].count,
    1,
  );
  assert.equal((await plans())[0].files.length, 1);
  assert.equal((await plans())[0].version, 2);
  assert.equal(validatePlanFile('notes.txt', '', Buffer.from('Lesson notes')), 'text/plain');
  // A small, original OOXML document verifies the allowed Office upload path.
  const document = Buffer.from(
    'UEsDBBQAAAAIAAZ0m110JJxTuwAAAD4BAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbJWQuQ7CMAyGX6XKiqgRAwNquwArMPACVuq2EbkUuxxvT8o1sDHa//FZrk73SFzcnPVcq0EkrgFYD+SQyxDJZ6ULyaHkMfUQUZ+xJ1guFivQwQt5mcvUoZpqSx2OVordLa/ZBF+rRJZVsXkZJ1atMEZrNErW4eLbH8r8TShz8unhwUSeZYOCpjpcKCXTUnHEJHt0uQ6uIbXQBj26jCgn41+80HVG0zc/tcUUNDEb3ztbfhWHxn/ugOfbmgdQSwMEFAAAAAgABnSbXWF7L0OJAAAA8gAAAAsAAABfcmVscy8ucmVsc43POw4CIRAG4KsQDrCzWlgYoLLZ1ngBAsMjLo8MGPX2UlisxsJy5p98f0accdU9ltxCrI090pqb5KH3egRoJmDSbSoV80hcoaT7GMlD1eaqPcJ+ng9AW4MrsTXZYiWnxe44uzwr/mMX56LBUzG3hLn/qPi6GLImj13yeyEL9r2eBstBCfh4Ub0AUEsDBBQAAAAIAAZ0m13CyMzweQAAAKEAAAARAAAAd29yZC9kb2N1bWVudC54bWxFzlEOwjAIBuCrLDuALD740NSewEvMFrclAxroUr297Xzw5SP8QIKvLkk8CLkMb9rZXL2PaynZAVhckWa7SEZus5cozaW1ukAVTVklotnGC+1wnaYb0LzxGHx1T0mfXnNHOyU82q7woGhyaEQPPezqaT79HcL/qfAFUEsBAhQDFAAAAAgABnSbXXQknFO7AAAAPgEAABMAAAAAAAAAAAAAAIABAAAAAFtDb250ZW50X1R5cGVzXS54bWxQSwECFAMUAAAACAAGdJtdYXsvQ4kAAADyAAAACwAAAAAAAAAAAAAAgAHsAAAAX3JlbHMvLnJlbHNQSwECFAMUAAAACAAGdJtdwsjM8HkAAAChAAAAEQAAAAAAAAAAAAAAgAGeAQAAd29yZC9kb2N1bWVudC54bWxQSwUGAAAAAAMAAwC5AAAARgIAAAAA',
    'base64',
  );
  assert.equal(
    validatePlanFile('resource.docx', '', document),
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
});

test('deleting a planned lesson atomically removes its attachments without affecting another class', async () => {
  assert.equal((await save(input('remove'))).statusCode, 200);
  assert.equal((await save(input('keep', { groupId: 'islamic-studies/A2' }))).statusCode, 200);
  assert.equal((await upload('remove', 1)).statusCode, 200);
  assert.equal(
    (await command({ type: 'plan.delete', planId: 'remove', expectedVersion: 2 })).statusCode,
    200,
  );
  assert.deepEqual(
    (await plans()).map((plan) => plan.id),
    ['keep'],
  );
  assert.equal(
    (await app.amfStore.query('SELECT count(*)::int AS count FROM amf.lesson_files')).rows[0].count,
    0,
  );
});

test('plans and private file bytes remain readable after database reopen and additive migration replay', async () => {
  assert.equal((await save(input('durable'), 'teacher')).statusCode, 200);
  const uploaded = await upload('durable', 1, 'teacher');
  assert.equal(uploaded.statusCode, 200, uploaded.body);
  const fileId = uploaded.json().id;
  await app.close();
  app = await buildApp({
    demo: true,
    databasePath: path.join(directory, 'db'),
    planFileQuotaBytes: 512,
  });
  assert.equal((await plans('teacher'))[0].files[0].id, fileId);
  const response = await app.inject({
    url: `/v1/lesson-plans/durable/files/${fileId}`,
    headers: headers('teacher'),
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.body, '%PDF-1.7\nsynthetic teaching resource');
});
