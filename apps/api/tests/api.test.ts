import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildApp, validateLoopbackPreview } from '../src/app.js';
import { registerAccountRoutes } from '../src/accounts.js';
import { demoState } from '../src/seed.js';
import type {
  Attendance,
  Bootstrap,
  Command,
  Coverage,
  Session,
  Staff,
} from '../../../packages/contracts/src/index.js';
let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => {
  app = await buildApp({ demo: true, databasePath: 'memory://' });
});
after(async () => {
  await app?.close();
});
beforeEach(async () => {
  // Outbox rows are persisted separately from the replaceable application state.
  await app.amfStore.query('DELETE FROM amf.outbox');
  await app.amfStore.mutate((state) => {
    const fresh = demoState();
    Object.assign(state, fresh);
  });
});
const headers = (id = 'admin') => ({ authorization: `Bearer demo:${id}` });
const get = async (id = 'admin') =>
  (await app.inject({ url: '/v1/bootstrap', headers: headers(id) })).json<Bootstrap>();
const cmd = (payload: Command, id = 'admin') =>
  app.inject({ method: 'POST', url: '/v1/commands', headers: headers(id), payload });
const session = async () => (await get()).sessions[0]!;

test('authentication is required and demo accounts are explicitly configured', async () => {
  const anonymous = await app.inject({ url: '/v1/bootstrap' });
  assert.equal(anonymous.statusCode, 401);
  assert.match(String(anonymous.headers['content-security-policy']), /upgrade-insecure-requests/);
  assert.match(String(anonymous.headers['strict-transport-security']), /max-age=/);
  assert.equal(
    (await app.inject({ url: '/v1/bootstrap', headers: headers('unknown') })).statusCode,
    403,
  );
  const config = (await app.inject({ url: '/v1/config' })).json();
  assert.equal(config.demo, true);
  assert.equal(config.demoAccounts.length, 4);
  assert.equal(config.demoAccounts[0].email, undefined);
});
test('loopback HTTP preview is opt-in and rejects public or non-origin addresses', async () => {
  assert.equal(validateLoopbackPreview(undefined, 'http://127.0.0.1:15100'), false);
  for (const origin of [
    'http://127.0.0.1:15100',
    'http://localhost:15100',
    'http://[::1]:15100',
    'http://127.0.0.1:15100/',
  ])
    assert.equal(validateLoopbackPreview(true, origin), true);
  for (const origin of [
    undefined,
    '',
    'not a URL',
    'https://127.0.0.1:15100',
    'http://connect.example.invalid',
    'http://localhost.example.invalid',
    'http://127.0.0.2:15100',
    'http://127.1:15100',
    'http://user:password@localhost:15100',
    'http://localhost:15100/app',
    'http://localhost:15100/app/..',
    'http://localhost:15100?preview=1',
    'http://localhost:15100#preview',
    'http://localhost:15100?',
    'http://localhost:15100#',
  ])
    await assert.rejects(
      () => buildApp({ demo: true, loopbackPreview: true, origin }),
      /AMF_LOOPBACK_PREVIEW requires/,
    );
  await assert.rejects(
    () =>
      registerAccountRoutes(app, app.amfStore, async () => {}, {
        production: true,
        demo: false,
        origin: 'http://127.0.0.1:15100',
        allowAccountInvites: true,
        identityAdmin: {
          getUser: async () => null,
          invite: async () => {
            throw new Error('No provider request is permitted during this test.');
          },
        },
      }),
    /Account invitations require an HTTPS application origin/,
  );
});
test('production refuses demo authentication', async () => {
  await assert.rejects(() => buildApp({ production: true, demo: true }), /Demo authentication/);
});
test('demo cannot attach to an external database connection', async () => {
  await assert.rejects(
    () => buildApp({ demo: true, databaseUrl: 'postgresql://unused@127.0.0.1/amf' }),
    /local synthetic database/,
  );
});
test('admin can teach all groups while parent and teacher records are scoped', async () => {
  const admin = await get(),
    teacher = await get('teacher'),
    parent = await get('parent');
  assert.equal(admin.groups.length, 18);
  assert.equal(admin.actor.allClasses, true);
  assert.ok(admin.actor.roles.includes('teacher'));
  assert.ok(teacher.groups.length < 18);
  assert.equal(teacher.invoices.length, 0);
  assert.equal(teacher.audit.length, 0);
  assert.equal(teacher.staff.length, 1);
  assert.equal(parent.students.length, 2);
  assert.equal(parent.staff.length, 0);
  assert.equal(
    parent.sessions[0]?.responses && Object.keys(parent.sessions[0].responses).length,
    0,
  );
  assert.ok(
    parent.sessions[0]?.items.every((i) => i.visibility !== 'staff' && i.slots.length === 0),
  );
  assert.ok(parent.invoices.every((i) => ['student-1', 'student-2'].includes(i.studentId)));
});
test('public site exposes published pages only and no personnel', async () => {
  const data = (await app.inject({ url: '/v1/public' })).json();
  assert.ok(data.pages.length > 0);
  assert.equal(data.accounts, undefined);
  assert.equal(data.staff, undefined);
});
test('server ignores role forgery and rejects parent management commands', async () => {
  const s = await session();
  assert.equal(
    (await cmd({ type: 'session.save', session: s, expectedVersion: s.version }, 'parent'))
      .statusCode,
    403,
  );
  const invalid = await app.inject({
    method: 'POST',
    url: '/v1/commands',
    headers: headers('parent'),
    payload: {
      type: 'session.publish',
      sessionId: s.id,
      expectedVersion: s.version,
      roles: ['admin'],
    },
  });
  assert.equal(invalid.statusCode, 422);
});
test('confirmation and arrival remain separate, and self attendance cannot alter colleagues', async () => {
  const s = await session();
  const own = {
    type: 'response.save' as const,
    sessionId: s.id,
    staffId: 'teacher',
    response: { availability: 'confirmed' as const, arrival: 'not_arrived' as const },
  };
  assert.equal((await cmd(own, 'teacher')).statusCode, 200);
  assert.equal((await cmd({ ...own, staffId: 'teacher-2' }, 'teacher')).statusCode, 403);
  const live = (
    await app.inject({ url: `/v1/sessions/${s.id}/coverage?mode=live`, headers: headers() })
  ).json();
  assert.equal(live.covered, 0);
  await cmd({ ...own, response: { availability: 'confirmed', arrival: 'checked_in' } }, 'teacher');
  const updated = await get('teacher');
  assert.equal(updated.sessions[0]?.responses.teacher?.arrival, 'checked_in');
});
test('teacher and admin can record physical arrival without changing unavailability', async () => {
  const s = await session();
  for (const actor of ['teacher-3', 'admin']) {
    assert.equal(
      (
        await cmd(
          {
            type: 'response.save',
            sessionId: s.id,
            staffId: 'teacher-3',
            response: { availability: 'unavailable', arrival: 'not_arrived' },
          },
          actor,
        )
      ).statusCode,
      200,
    );
    const arrival = await cmd(
      {
        type: 'response.save',
        sessionId: s.id,
        staffId: 'teacher-3',
        response: { availability: 'unavailable', arrival: 'checked_in' },
      },
      actor,
    );
    assert.equal(arrival.statusCode, 200, arrival.body);
    const current = await get();
    for (const snapshot of [current.sessions[0]!, current.publishedSessions![0]!]) {
      assert.equal(snapshot.responses['teacher-3']?.arrival, 'checked_in');
      assert.equal(snapshot.responses['teacher-3']?.availability, 'unavailable');
    }
    const live = (
      await app.inject({
        url: `/v1/sessions/${s.id}/coverage?mode=live&target=published`,
        headers: headers(),
      })
    ).json<Coverage>();
    assert.equal(live.positions.find((p) => p.slotId === 'slot-urdu-3')?.status, 'unavailable');
  }
});
test('real-auth teacher check-in uses the published date while admin corrections remain available', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-27T10:00:00Z') });
  const secured = await buildApp({
    demo: false,
    databasePath: 'memory://',
    requireMfa: true,
    verifyToken: async (token) =>
      token === 'trusted-teacher'
        ? { id: 'auth-teacher', aal: 'aal1' }
        : token === 'trusted-admin'
          ? { id: 'auth-admin', aal: 'aal2' }
          : null,
  });
  try {
    await secured.amfStore.mutate((state) => {
      Object.assign(state, demoState());
      state.accounts.find((a) => a.id === 'teacher')!.authSubject = 'auth-teacher';
      state.accounts.find((a) => a.id === 'admin')!.authSubject = 'auth-admin';
      state.sessions[0]!.date = '2026-12-27';
      state.publishedSessions[0] = structuredClone(state.sessions[0]!);
    });
    const original = (await secured.amfStore.read()).sessions[0]!;
    const send = (payload: Command, actor: 'teacher' | 'admin') =>
      secured.inject({
        method: 'POST',
        url: '/v1/commands',
        headers: { authorization: `Bearer trusted-${actor}` },
        payload,
      });
    assert.equal(
      (
        await send(
          {
            type: 'session.save',
            session: { ...original, date: '2027-01-03' },
            expectedVersion: original.version,
          },
          'admin',
        )
      ).statusCode,
      200,
    );
    const arrival: Command = {
      type: 'response.save',
      sessionId: original.id,
      staffId: 'teacher',
      response: { availability: 'confirmed', arrival: 'checked_in' },
    };
    const checkedIn = await send(arrival, 'teacher');
    assert.equal(checkedIn.statusCode, 200, checkedIn.body);
    const current = await secured.amfStore.read();
    assert.equal(current.publishedSessions[0]?.date, '2026-12-27');
    assert.equal(current.sessions[0]?.date, '2027-01-03');
    assert.equal(current.publishedSessions[0]?.responses.teacher?.arrival, 'checked_in');
    await secured.amfStore.mutate((state) => {
      state.sessions[0]!.date = '2026-12-27';
      state.publishedSessions[0]!.date = '2027-01-03';
      for (const s of [state.sessions[0]!, state.publishedSessions[0]!])
        s.responses.teacher!.arrival = 'not_arrived';
    });
    assert.equal((await send(arrival, 'teacher')).statusCode, 422);
    assert.equal((await send(arrival, 'admin')).statusCode, 200);
  } finally {
    await secured.close();
  }
});
test('parent can report an absence for own child, never mark presence or another child', async () => {
  const s = await session();
  const record = {
    id: 'r1',
    sessionId: s.id,
    groupId: 'urdu/1',
    studentId: 'student-1',
    status: 'excused' as const,
    note: 'Family absence',
    recordedBy: 'spoof',
  };
  assert.equal(
    (await cmd({ type: 'attendance.save', records: [record] }, 'parent')).statusCode,
    200,
  );
  assert.equal(
    (await cmd({ type: 'attendance.save', records: [{ ...record, status: 'present' }] }, 'parent'))
      .statusCode,
    403,
  );
  assert.equal(
    (
      await cmd(
        { type: 'attendance.save', records: [{ ...record, studentId: 'student-5' }] },
        'parent',
      )
    ).statusCode,
    403,
  );
  assert.equal((await get()).attendance[0]?.recordedBy, 'parent');
});
test('teacher can take own group register but cannot access another group', async () => {
  const s = await session(),
    r = {
      id: 'r',
      sessionId: s.id,
      groupId: 'urdu/1',
      studentId: 'student-1',
      status: 'present' as const,
      note: '',
      recordedBy: '',
    };
  assert.equal((await cmd({ type: 'attendance.save', records: [r] }, 'teacher')).statusCode, 200);
  assert.equal(
    (
      await cmd(
        { type: 'attendance.save', records: [{ ...r, studentId: 'student-2', groupId: 'urdu/2' }] },
        'teacher',
      )
    ).statusCode,
    403,
  );
});
test('published registers survive an unpublished class removal for teachers and administrators', async () => {
  const published = await session();
  const draft = {
    ...published,
    items: published.items.filter((item) => item.id !== 'item-urdu'),
  };
  const saved = await cmd({
    type: 'session.save',
    session: draft,
    expectedVersion: published.version,
  });
  assert.equal(saved.statusCode, 200, saved.body);
  const working = await session();
  for (const actor of ['teacher', 'admin']) {
    const result = await cmd(
      {
        type: 'attendance.save',
        records: [
          {
            id: 'published-register',
            sessionId: published.id,
            groupId: 'urdu/1',
            studentId: 'student-1',
            status: actor === 'teacher' ? 'present' : 'late',
            note: 'Recorded against the published class',
            recordedBy: 'ignored',
          },
        ],
      },
      actor,
    );
    assert.equal(result.statusCode, 200, result.body);
    const current = await get();
    assert.equal(current.attendance.length, 1);
    assert.equal(current.attendance[0]?.recordedBy, actor);
    assert.deepEqual(current.sessions[0], working);
    assert.deepEqual(current.publishedSessions?.[0], published);
  }
});
test('a class added only to a working draft cannot open a published register', async () => {
  const original = await session();
  assert.equal(
    (
      await cmd({
        type: 'session.save',
        session: { ...original, items: original.items.filter((i) => i.id !== 'item-urdu') },
        expectedVersion: original.version,
      })
    ).statusCode,
    200,
  );
  const withoutUrdu = await session();
  assert.equal(
    (
      await cmd({
        type: 'session.publish',
        sessionId: original.id,
        expectedVersion: withoutUrdu.version,
      })
    ).statusCode,
    200,
  );
  const published = await session();
  assert.equal(
    (
      await cmd({
        type: 'session.save',
        session: { ...published, items: original.items },
        expectedVersion: published.version,
      })
    ).statusCode,
    200,
  );
  for (const actor of ['teacher', 'admin', 'parent']) {
    const result = await cmd(
      {
        type: 'attendance.save',
        records: [
          {
            id: 'draft-only-register',
            sessionId: original.id,
            groupId: 'urdu/1',
            studentId: 'student-1',
            status: actor === 'parent' ? 'excused' : 'present',
            note: '',
            recordedBy: '',
          },
        ],
      },
      actor,
    );
    assert.equal(result.statusCode, 422, result.body);
    assert.match(result.json().error, /not scheduled/);
  }
  assert.equal((await get()).attendance.length, 0);
});
test('working-only registers remain administrator-only with class and guardian boundaries intact', async () => {
  const original = await session();
  await app.amfStore.mutate((state) => {
    state.publishedSessions = [];
    state.sessions[0]!.status = 'draft';
  });
  const record: Attendance = {
    id: 'unpublished-register',
    sessionId: original.id,
    groupId: 'urdu/1',
    studentId: 'student-1',
    status: 'excused',
    note: '',
    recordedBy: '',
  };
  for (const actor of ['teacher', 'parent'])
    assert.equal(
      (await cmd({ type: 'attendance.save', records: [record] }, actor)).statusCode,
      403,
    );
  assert.equal((await cmd({ type: 'attendance.save', records: [record] })).statusCode, 200);
  assert.equal(
    (await cmd({ type: 'attendance.save', records: [{ ...record, groupId: 'urdu/2' }] }))
      .statusCode,
    422,
  );
  await app.amfStore.mutate((state) => {
    state.publishedSessions = [structuredClone(original)];
  });
  assert.equal(
    (
      await cmd(
        { type: 'attendance.save', records: [{ ...record, studentId: 'student-5' }] },
        'parent',
      )
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await cmd(
        {
          type: 'attendance.save',
          records: [{ ...record, studentId: 'student-2', groupId: 'urdu/2', status: 'present' }],
        },
        'teacher',
      )
    ).statusCode,
    403,
  );
  assert.equal((await get()).attendance.length, 1);
});
test('published date and closure govern registers without preventing completed staff corrections', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-27T10:00:00Z') });
  const original = await session();
  await app.amfStore.mutate((state) => {
    state.sessions[0]!.status = 'draft';
    state.sessions[0]!.date = '2027-01-03';
    state.publishedSessions[0]!.date = '2026-12-20';
  });
  const record: Attendance = {
    id: 'historical-register',
    sessionId: original.id,
    groupId: 'urdu/1',
    studentId: 'student-1',
    status: 'excused',
    note: '',
    recordedBy: '',
  };
  const save = (actor: string) =>
    cmd(
      {
        type: 'attendance.save',
        records: [{ ...record, status: actor === 'parent' ? 'excused' : 'present' }],
      },
      actor,
    );
  assert.equal((await save('parent')).statusCode, 422);
  for (const status of ['published', 'completed'] as const) {
    await app.amfStore.mutate((state) => {
      state.publishedSessions[0]!.status = status;
    });
    for (const actor of ['teacher', 'admin']) {
      const result = await save(actor);
      assert.equal(result.statusCode, 200, result.body);
    }
    assert.equal((await save('parent')).statusCode, 422);
  }
  await app.amfStore.mutate((state) => {
    state.publishedSessions[0]!.status = 'cancelled';
  });
  for (const actor of ['teacher', 'admin', 'parent']) {
    const result = await save(actor);
    assert.equal(result.statusCode, 422, result.body);
    assert.match(result.json().error, /cancelled/);
  }
});
test('optimistic schedule version prevents lost updates', async () => {
  const s = await session();
  const results = await Promise.all([
    cmd({
      type: 'session.save',
      session: { ...s, title: 'First change' },
      expectedVersion: s.version,
    }),
    cmd({
      type: 'session.save',
      session: { ...s, title: 'Second change' },
      expectedVersion: s.version,
    }),
  ]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
});
test('published parent schedule survives new admin drafts until republished', async () => {
  const s = await session();
  const oldParent = (await get('parent')).sessions[0]!.title;
  await cmd({
    type: 'session.save',
    session: { ...s, title: 'Jashan and activities' },
    expectedVersion: s.version,
  });
  assert.equal((await get('parent')).sessions[0]?.title, oldParent);
  const draft = await session();
  assert.equal(draft.status, 'draft');
  assert.equal(
    (await cmd({ type: 'session.publish', sessionId: draft.id, expectedVersion: draft.version }))
      .statusCode,
    200,
  );
  assert.equal((await get('parent')).sessions[0]?.title, 'Jashan and activities');
});
test('invalid Sunday dates and overlapping pupil programmes are rejected', async () => {
  const s = await session();
  assert.equal(
    (
      await cmd({
        type: 'session.save',
        session: { ...s, date: '2027-02-30' },
        expectedVersion: s.version,
      })
    ).statusCode,
    422,
  );
  const overlap = structuredClone(s);
  overlap.items[2]!.start = '10:20';
  assert.equal(
    (await cmd({ type: 'session.save', session: overlap, expectedVersion: s.version })).statusCode,
    422,
  );
});
test('parallel activities for disjoint groups remain allowed', async () => {
  const s = await session();
  const items = s.items.filter((i) => i.kind === 'Lesson').slice(0, 1);
  const original = items[0]!;
  const one = {
    ...structuredClone(original),
    id: 'group-one',
    title: 'Urdu one',
    groupIds: ['urdu/1'],
    slots: [original.slots[0]!],
  };
  const two = {
    ...structuredClone(original),
    id: 'group-two',
    title: 'Urdu two',
    groupIds: ['urdu/2'],
    slots: [original.slots[1]!],
  };
  const result = await cmd({
    type: 'session.save',
    session: { ...s, items: [one, two] },
    expectedVersion: s.version,
  });
  assert.equal(result.statusCode, 200, result.body);
});
test('cover selection enforces eligibility, conflicts and expiration', async () => {
  const s = await session();
  const query = `/v1/sessions/${s.id}/cover?itemId=item-urdu&slotId=slot-urdu-3`;
  const candidates = (await app.inject({ url: query, headers: headers() })).json();
  assert.ok(candidates.staff.some((p: { id: string }) => p.id === 'cover-1'));
  assert.equal(
    (
      await cmd({
        type: 'cover.assign',
        sessionId: s.id,
        itemId: 'item-urdu',
        slotId: 'slot-urdu-3',
        staffId: 'teacher',
        expectedVersion: s.version,
      })
    ).statusCode,
    422,
  );
  await app.amfStore.mutate((state) => {
    state.staff.find((p) => p.id === 'cover-1')!.clearanceExpires = '2020-01-01';
  });
  assert.equal(
    (
      await cmd({
        type: 'cover.assign',
        sessionId: s.id,
        itemId: 'item-urdu',
        slotId: 'slot-urdu-3',
        staffId: 'cover-1',
        expectedVersion: s.version,
      })
    ).statusCode,
    422,
  );
  assert.equal(
    (
      await cmd({
        type: 'cover.assign',
        sessionId: s.id,
        itemId: 'item-urdu',
        slotId: 'slot-urdu-3',
        staffId: 'cover-2',
        expectedVersion: s.version,
      })
    ).statusCode,
    200,
  );
  const coverage = (
    await app.inject({ url: `/v1/sessions/${s.id}/coverage`, headers: headers() })
  ).json();
  assert.equal(
    coverage.positions.find((p: { slotId: string }) => p.slotId === 'slot-urdu-3').status,
    'pending',
  );
  const current = await get();
  assert.equal(current.sessions[0]?.status, 'published');
  assert.deepEqual(current.publishedSessions?.[0], current.sessions[0]);
  assert.equal(
    (await app.amfStore.read()).outbox.find((o) => o.subject === 'Cover assignment')?.recipientId,
    'cover-2',
  );
});
test('coverage and cover candidates select the requested programme without exposing drafts', async () => {
  const s = await session(),
    draft = structuredClone(s);
  draft.title = 'Unpublished programme';
  draft.items.push({
    id: 'draft-duty',
    title: 'Unpublished staff duty',
    kind: 'Staff',
    start: '10:00',
    end: '10:40',
    location: 'Staff room',
    visibility: 'staff',
    groupIds: [],
    instructions: '',
    slots: [{ id: 'draft-slot', role: 'teacher', staffId: 'cover-1' }],
  });
  const saved = await cmd({ type: 'session.save', session: draft, expectedVersion: s.version });
  assert.equal(saved.statusCode, 200, saved.body);
  const admin = await get();
  assert.equal(admin.sessions[0]?.title, draft.title);
  assert.equal(admin.publishedSessions?.[0]?.title, s.title);
  for (const target of ['working', 'published'] as const) {
    const response = await app.inject({
      url: `/v1/sessions/${s.id}/coverage?mode=live&target=${target}`,
      headers: headers(),
    });
    assert.equal(response.statusCode, 200);
    assert.equal(
      response.json<Coverage>().positions.some((p) => p.slotId === 'draft-slot'),
      target === 'working',
    );
    const candidates = await app.inject({
      url: `/v1/sessions/${s.id}/cover?itemId=item-urdu&slotId=slot-urdu-3&target=${target}`,
      headers: headers(),
    });
    assert.equal(candidates.statusCode, 200);
    assert.equal(
      candidates.json<{ staff: Staff[] }>().staff.some((p) => p.id === 'cover-1'),
      target === 'published',
    );
  }
  const defaultCoverage = await app.inject({
    url: `/v1/sessions/${s.id}/coverage`,
    headers: headers(),
  });
  assert.ok(defaultCoverage.json<Coverage>().positions.some((p) => p.slotId === 'draft-slot'));
  for (const actor of ['teacher', 'parent']) {
    const scoped = await get(actor);
    assert.equal(scoped.publishedSessions, undefined);
    assert.equal(scoped.sessions[0]?.title, s.title);
    assert.ok(!scoped.sessions[0]?.items.some((i) => i.id === 'draft-duty'));
    for (const endpoint of [
      'coverage?target=working',
      'cover?itemId=item-urdu&slotId=slot-urdu-3&target=published',
    ])
      assert.equal(
        (await app.inject({ url: `/v1/sessions/${s.id}/${endpoint}`, headers: headers(actor) }))
          .statusCode,
        403,
      );
  }
  for (const target of ['', '&target=published']) {
    const scoped = await app.inject({
      url: `/v1/sessions/${s.id}/coverage?mode=live${target}`,
      headers: headers('teacher'),
    });
    assert.equal(scoped.statusCode, 200);
    assert.ok(!scoped.json<Coverage>().positions.some((p) => p.slotId === 'draft-slot'));
  }
  for (const endpoint of [
    'coverage?target=invalid',
    'cover?itemId=item-urdu&slotId=slot-urdu-3&target=invalid',
  ])
    assert.equal(
      (await app.inject({ url: `/v1/sessions/${s.id}/${endpoint}`, headers: headers() }))
        .statusCode,
      422,
    );
  const command: Command = {
    type: 'cover.assign',
    sessionId: s.id,
    itemId: 'item-urdu',
    slotId: 'slot-urdu-3',
    staffId: 'cover-1',
    expectedVersion: admin.sessions[0]!.version,
    target: 'working',
  };
  assert.equal((await cmd(command)).statusCode, 422);
  const liveCover = await cmd({ ...command, target: 'published', expectedVersion: s.version });
  assert.equal(liveCover.statusCode, 200, liveCover.body);
});
test('published cover reaches teachers immediately while preserving draft edits and rejecting stale saves', async () => {
  const published = await session(),
    draft = structuredClone(published);
  draft.title = 'Private revision';
  draft.items.find((i) => i.id === 'item-urdu')!.instructions = 'Unpublished instructions';
  draft.tasks.push({ id: 'draft-task', title: 'Unpublished task', done: false, critical: false });
  assert.equal(
    (await cmd({ type: 'session.save', session: draft, expectedVersion: published.version }))
      .statusCode,
    200,
  );
  const working = await session();
  const assign: Command = {
    type: 'cover.assign',
    sessionId: published.id,
    itemId: 'item-urdu',
    slotId: 'slot-urdu-3',
    staffId: 'cover-1',
    expectedVersion: published.version,
    target: 'published',
  };
  assert.equal((await cmd(assign, 'teacher')).statusCode, 403);
  const result = await cmd(assign);
  assert.equal(result.statusCode, 200, result.body);
  const current = await get(),
    live = current.publishedSessions![0]!,
    nextDraft = current.sessions[0]!;
  assert.equal(live.version, nextDraft.version);
  assert.ok(live.version > Math.max(published.version, working.version));
  assert.equal(live.status, 'published');
  assert.equal(nextDraft.status, 'draft');
  const assigned = (s: Session) =>
    s.items.find((i) => i.id === 'item-urdu')!.slots.find((slot) => slot.id === 'slot-urdu-3')!;
  assert.equal(assigned(live).staffId, 'cover-1');
  assert.equal(assigned(nextDraft).staffId, 'cover-1');
  const expectedLive = structuredClone(published),
    expectedDraft = structuredClone(working);
  assigned(expectedLive).staffId = 'cover-1';
  assigned(expectedDraft).staffId = 'cover-1';
  expectedLive.version = expectedDraft.version = live.version;
  assert.deepEqual(live, expectedLive);
  assert.deepEqual(nextDraft, expectedDraft);
  const teacher = await get('cover-1');
  assert.equal(assigned(teacher.sessions[0]!).staffId, 'cover-1');
  assert.equal(teacher.sessions[0]?.title, published.title);
  assert.equal((await get('parent')).sessions[0]?.title, published.title);
  assert.equal(
    (await cmd({ type: 'session.save', session: working, expectedVersion: working.version }))
      .statusCode,
    409,
  );
  assert.equal((await cmd(assign)).statusCode, 409);
  const outbox = (await app.amfStore.read()).outbox.filter((o) => o.subject === 'Cover assignment');
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0]?.recipientId, 'cover-1');
});
for (const change of ['time', 'role', 'group', 'assignment', 'date', 'removed duty'] as const)
  test(`published cover preserves an intentional draft ${change} change`, async () => {
    const published = await session(),
      draft = structuredClone(published),
      item = draft.items.find((i) => i.id === 'item-urdu')!,
      slot = item.slots.find((slot) => slot.id === 'slot-urdu-3')!;
    if (change === 'time') item.start = '10:05';
    if (change === 'role') slot.role = 'assistant';
    if (change === 'group') slot.groupId = 'urdu/4';
    if (change === 'assignment') slot.staffId = 'cover-2';
    if (change === 'date') {
      const next = new Date(draft.date + 'T12:00:00Z');
      next.setUTCDate(next.getUTCDate() + 7);
      draft.date = next.toISOString().slice(0, 10);
    }
    if (change === 'removed duty') draft.items = draft.items.filter((i) => i.id !== item.id);
    const saved = await cmd({
      type: 'session.save',
      session: draft,
      expectedVersion: published.version,
    });
    assert.equal(saved.statusCode, 200, saved.body);
    const before = await session();
    const assigned = await cmd({
      type: 'cover.assign',
      sessionId: published.id,
      itemId: 'item-urdu',
      slotId: 'slot-urdu-3',
      staffId: 'cover-1',
      expectedVersion: published.version,
      target: 'published',
    });
    assert.equal(assigned.statusCode, 200, assigned.body);
    const current = await get();
    assert.ok(current.sessions[0]!.version > before.version);
    assert.deepEqual(current.sessions[0], { ...before, version: current.sessions[0]!.version });
    assert.equal(
      current
        .publishedSessions![0]!.items.find((i) => i.id === 'item-urdu')!
        .slots.find((s) => s.id === 'slot-urdu-3')!.staffId,
      'cover-1',
    );
  });
test('explicit working cover creates a private draft from a published programme', async () => {
  const published = await session();
  const result = await cmd({
    type: 'cover.assign',
    sessionId: published.id,
    itemId: 'item-urdu',
    slotId: 'slot-urdu-3',
    staffId: 'cover-1',
    expectedVersion: published.version,
    target: 'working',
  });
  assert.equal(result.statusCode, 200, result.body);
  const current = await get(),
    draft = current.sessions[0]!;
  assert.equal(draft.status, 'draft');
  assert.ok(draft.version > published.version);
  assert.equal(
    draft.items.find((i) => i.id === 'item-urdu')!.slots.find((s) => s.id === 'slot-urdu-3')!
      .staffId,
    'cover-1',
  );
  assert.deepEqual(current.publishedSessions?.[0], published);
  assert.equal(
    (await app.amfStore.read()).outbox.filter((o) => o.subject === 'Cover assignment').length,
    0,
  );
});
test('working cover stays private while a draft exists and does not queue a cover message', async () => {
  const published = await session();
  assert.equal(
    (
      await cmd({
        type: 'session.save',
        session: { ...published, title: 'Unpublished revision' },
        expectedVersion: published.version,
      })
    ).statusCode,
    200,
  );
  for (const target of [undefined, 'working'] as const) {
    const working = await session();
    const result = await cmd({
      type: 'cover.assign',
      sessionId: published.id,
      itemId: 'item-urdu',
      slotId: 'slot-urdu-3',
      staffId: target ? 'cover-2' : 'cover-1',
      expectedVersion: working.version,
      ...(target ? { target } : {}),
    });
    assert.equal(result.statusCode, 200, result.body);
    const current = await get();
    assert.equal(current.sessions[0]?.status, 'draft');
    assert.deepEqual(current.publishedSessions?.[0], published);
  }
  assert.equal(
    (await app.amfStore.read()).outbox.filter((o) => o.subject === 'Cover assignment').length,
    0,
  );
});
test('published programme operations never fall back to an unpublished working session', async () => {
  const s = await session();
  await app.amfStore.mutate((state) => {
    state.sessions[0]!.status = 'draft';
    state.publishedSessions = [];
  });
  for (const endpoint of [
    'coverage?mode=live&target=published',
    'cover?itemId=item-urdu&slotId=slot-urdu-3&target=published',
  ])
    assert.equal(
      (await app.inject({ url: `/v1/sessions/${s.id}/${endpoint}`, headers: headers() }))
        .statusCode,
      404,
    );
  assert.equal(
    (
      await cmd({
        type: 'cover.assign',
        sessionId: s.id,
        itemId: 'item-urdu',
        slotId: 'slot-urdu-3',
        staffId: 'cover-1',
        expectedVersion: s.version,
        target: 'published',
      })
    ).statusCode,
    404,
  );
  assert.equal((await session()).version, s.version);
  assert.equal((await get('teacher')).sessions.length, 0);
  assert.equal((await get('parent')).sessions.length, 0);
});
test('approved leave updates Sunday availability and creates operational gaps', async () => {
  const s = await session();
  assert.equal(
    (
      await cmd(
        {
          type: 'leave.save',
          request: {
            id: 'leave',
            staffId: 'teacher',
            dates: [s.date],
            reason: 'Unavailable',
            status: 'approved',
          },
        },
        'teacher',
      )
    ).statusCode,
    200,
  );
  assert.equal((await get()).leaveRequests[0]?.status, 'pending');
  assert.equal(
    (await cmd({ type: 'leave.review', requestId: 'leave', decision: 'approved' }, 'teacher'))
      .statusCode,
    403,
  );
  assert.equal(
    (await cmd({ type: 'leave.review', requestId: 'leave', decision: 'approved' })).statusCode,
    200,
  );
  assert.equal((await session()).responses.teacher?.availability, 'unavailable');
});
test('student enrolment enforces one group per subject and real guardian membership', async () => {
  const child = (await get()).students[0]!;
  assert.equal(
    (await cmd({ type: 'student.save', student: { ...child, groupIds: ['urdu/1', 'urdu/2'] } }))
      .statusCode,
    422,
  );
  assert.equal(
    (await cmd({ type: 'student.save', student: { ...child, guardianIds: ['teacher'] } }))
      .statusCode,
    422,
  );
});
test('payments use integer pence, prevent overpayment and are idempotent', async () => {
  const payment = {
    id: 'bank-1',
    amountPence: 4000,
    method: 'bank' as const,
    reference: 'TRANSFER',
    date: '2026-12-27',
  };
  assert.equal(
    (await cmd({ type: 'payment.record', invoiceId: 'fee-1', payment }, 'parent')).statusCode,
    403,
  );
  assert.equal(
    (
      await cmd({
        type: 'payment.record',
        invoiceId: 'fee-1',
        payment: { ...payment, amountPence: 4001 },
      })
    ).statusCode,
    422,
  );
  assert.equal(
    (await cmd({ type: 'payment.record', invoiceId: 'fee-1', payment })).statusCode,
    200,
  );
  assert.equal(
    (await cmd({ type: 'payment.record', invoiceId: 'fee-1', payment })).statusCode,
    200,
  );
  assert.equal((await get()).invoices.find((i) => i.id === 'fee-1')?.payments.length, 2);
});
test('lesson and assessment access cannot be transferred across unauthorized groups', async () => {
  const lesson = (await get()).lessons[0]!;
  const own = { ...lesson, id: 'own', groupId: 'urdu/1' };
  assert.equal((await cmd({ type: 'lesson.save', lesson: own }, 'teacher')).statusCode, 200);
  assert.equal(
    (await cmd({ type: 'lesson.save', lesson: { ...own, groupId: 'urdu/2' } }, 'teacher'))
      .statusCode,
    403,
  );
  const assessment = {
    id: 'assessment',
    studentId: 'student-1',
    groupId: 'urdu/1',
    title: 'Revision',
    score: 12,
    maximum: 10,
    feedback: '',
    date: '2026-12-27',
  };
  assert.equal((await cmd({ type: 'assessment.save', assessment }, 'teacher')).statusCode, 422);
});
test('announcements deduplicate recipients, queue once and acknowledge only intended parents', async () => {
  const announcement = {
    id: 'notice',
    title: 'Sunday update',
    body: 'Bring your workbook.',
    audience: { type: 'parents' as const, groupIds: [] },
    channels: ['email', 'push', 'inapp'] as ('email' | 'push' | 'inapp')[],
    requiresAcknowledgement: true,
    category: 'service' as const,
    status: 'draft' as const,
    acknowledgedBy: [],
  };
  await cmd({ type: 'announcement.save', announcement });
  assert.ok(!(await get('parent')).announcements.some((n) => n.id === 'notice'));
  await cmd({ type: 'announcement.publish', announcementId: 'notice' });
  await cmd({ type: 'announcement.publish', announcementId: 'notice' });
  const state = await app.amfStore.read();
  assert.equal(
    state.outbox.filter((o) => o.dedupeKey.startsWith('announcement:notice:')).length,
    6,
  );
  assert.ok(state.outbox.every((o) => o.status === 'preview'));
  assert.equal(
    state.outbox.find((o) => o.channel === 'push')?.body,
    'You have a new Madrassa update. Open AMF Connect to read it.',
  );
  assert.equal(
    (await cmd({ type: 'announcement.acknowledge', announcementId: 'notice' }, 'teacher'))
      .statusCode,
    403,
  );
  await cmd({ type: 'announcement.acknowledge', announcementId: 'notice' }, 'parent');
  await cmd({ type: 'announcement.acknowledge', announcementId: 'notice' }, 'parent');
  assert.deepEqual((await get()).announcements.find((n) => n.id === 'notice')?.acknowledgedBy, [
    'parent',
  ]);
});
test('marketing publication requires explicit recorded consent workflow', async () => {
  const n = {
    ...(await get()).announcements[0]!,
    id: 'marketing',
    status: 'draft' as const,
    category: 'marketing' as const,
  };
  await cmd({ type: 'announcement.save', announcement: n });
  assert.equal((await cmd({ type: 'announcement.publish', announcementId: n.id })).statusCode, 422);
});
test('messages are participant-only, with no unrelated parent contact discovery', async () => {
  const parent = await get('parent');
  assert.ok(!parent.accounts?.some((a) => a.id === 'parent-other'));
  assert.equal(
    (await cmd({ type: 'message.send', threadId: 'staff-room', body: 'No access' }, 'parent'))
      .statusCode,
    403,
  );
  assert.equal(
    (await cmd({ type: 'message.send', threadId: 'parent-query', body: 'Thank you' }, 'parent'))
      .statusCode,
    200,
  );
  const thread = {
    id: 'forged',
    title: 'Unrelated',
    participantIds: ['parent', 'parent-other'],
    messages: [],
  };
  assert.equal((await cmd({ type: 'thread.create', thread }, 'parent')).statusCode, 403);
});
test('push tokens stay private and registrations are actor-owned', async () => {
  const token = 'ExpoPushToken[abcdefghijklmnop]';
  assert.equal(
    (await cmd({ type: 'device.register', token, platform: 'ios' }, 'parent')).statusCode,
    200,
  );
  assert.equal(
    (await cmd({ type: 'device.register', token, platform: 'ios' }, 'teacher')).statusCode,
    409,
  );
  await cmd({ type: 'device.unregister', token }, 'teacher');
  assert.equal((await app.amfStore.read()).devices.length, 1);
  assert.equal(JSON.stringify(await get('parent')).includes(token), false);
  await cmd({ type: 'device.unregister', token }, 'parent');
  assert.equal((await app.amfStore.read()).devices.length, 0);
});
test('all database tables use row security, and PUBLIC cannot read private schema', async () => {
  const rows = (
    await app.amfStore.query(
      "SELECT relname,relrowsecurity FROM pg_class JOIN pg_namespace n ON n.oid=relnamespace WHERE n.nspname='amf' AND relkind='r'",
    )
  ).rows;
  assert.ok(rows.length >= 7);
  assert.ok(rows.every((r) => r.relrowsecurity === true));
  await app.amfStore.query('CREATE ROLE test_anon NOLOGIN');
  await assert.rejects(
    () =>
      app.amfStore.transaction(async (q) => {
        await q('SET LOCAL ROLE test_anon');
        await q('SELECT * FROM amf.accounts');
      }),
    /permission denied/,
  );
});
test('local PostgreSQL persistence survives process reopening', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'amf-persistence-'));
  try {
    const databasePath = path.join(dir, 'fresh', 'nested', 'database');
    const first = await buildApp({ demo: true, databasePath });
    await first.amfStore.mutate((state) => {
      state.settings.name = 'Persistence checked';
    });
    await first.close();
    const second = await buildApp({ demo: true, databasePath });
    assert.equal((await second.amfStore.read()).settings.name, 'Persistence checked');
    await second.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('verified identity mapping and administrator MFA remain enforced in loopback preview', async () => {
  const secured = await buildApp({
    demo: false,
    databasePath: 'memory://',
    requireMfa: true,
    loopbackPreview: true,
    origin: 'http://127.0.0.1:15100',
    verifyToken: async (token) =>
      token === 'trusted-admin'
        ? { id: 'auth-admin', aal: 'aal2' }
        : token === 'first-factor'
          ? { id: 'auth-admin', aal: 'aal1' }
          : token === 'trusted-parent'
            ? { id: 'auth-parent', aal: 'aal1' }
            : null,
  });
  try {
    const anonymous = await secured.inject({ url: '/v1/bootstrap' });
    assert.equal(anonymous.statusCode, 401);
    const csp = String(anonymous.headers['content-security-policy']);
    assert.doesNotMatch(csp, /upgrade-insecure-requests/);
    assert.equal(anonymous.headers['strict-transport-security'], undefined);
    for (const directive of [
      "default-src 'self'",
      "script-src 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
    ])
      assert.ok(csp.includes(directive));
    await secured.amfStore.mutate((state) => {
      Object.assign(state, demoState());
      state.accounts.find((a) => a.id === 'admin')!.authSubject = 'auth-admin';
      state.accounts.find((a) => a.id === 'parent')!.authSubject = 'auth-parent';
    });
    const fetch = (token: string) =>
      secured.inject({ url: '/v1/bootstrap', headers: { authorization: `Bearer ${token}` } });
    assert.equal((await fetch('trusted-admin')).statusCode, 200);
    assert.equal((await fetch('first-factor')).json().error, 'MFA_REQUIRED');
    assert.equal((await fetch('demo:admin')).statusCode, 401);
    assert.equal((await fetch('trusted-parent')).json().students.length, 2);
    assert.equal((await fetch('forged')).statusCode, 401);
    await secured.amfStore.mutate((state) => {
      state.accounts.find((a) => a.id === 'parent')!.active = false;
    });
    assert.equal((await fetch('trusted-parent')).statusCode, 403);
  } finally {
    await secured.close();
  }
});
test('server secrets cannot be reflected through public config', async () => {
  await assert.rejects(
    () =>
      buildApp({
        demo: true,
        supabaseUrl: 'https://example.supabase.co',
        supabasePublishableKey: 'sb_secret_no',
      }),
    /server secret/,
  );
  await assert.rejects(
    () =>
      buildApp({
        demo: true,
        supabaseUrl: 'http://example.supabase.co',
        supabasePublishableKey: 'sb_publishable_sample',
      }),
    /HTTPS/,
  );
});
test('future cover does not expose classes before the preparation window', async () => {
  await app.amfStore.mutate((state) => {
    const session = state.sessions[0]!;
    session.date = '2030-01-06';
    state.accounts.find((a) => a.id === 'cover-1')!.groupIds = [];
    session.items[1]!.slots[0]!.staffId = 'cover-1';
    state.publishedSessions[0] = structuredClone(session);
  });
  assert.equal((await get('cover-1')).groups.length, 0);
});
test('whole-day parent absence is limited to linked children and upcoming published Sundays', async () => {
  const s = await session();
  assert.equal(
    (
      await cmd(
        {
          type: 'absence.report',
          studentId: 'student-1',
          sessionId: s.id,
          note: 'Family commitment',
        },
        'parent',
      )
    ).statusCode,
    200,
  );
  const records = (await get()).attendance.filter((r) => r.studentId === 'student-1');
  assert.equal(records.length, 3);
  assert.ok(records.every((r) => r.status === 'excused' && r.recordedBy === 'parent'));
  assert.equal(
    (
      await cmd(
        { type: 'absence.report', studentId: 'student-3', sessionId: s.id, note: '' },
        'parent',
      )
    ).statusCode,
    403,
  );
  await app.amfStore.mutate((state) => {
    state.sessions[0]!.date = '2020-01-05';
  });
  assert.equal(
    (
      await cmd(
        { type: 'absence.report', studentId: 'student-1', sessionId: s.id, note: '' },
        'parent',
      )
    ).statusCode,
    422,
  );
});
test('parent absence cannot overwrite a teacher-observed arrival', async () => {
  const s = await session();
  await cmd(
    {
      type: 'attendance.save',
      records: [
        {
          id: 'present',
          sessionId: s.id,
          studentId: 'student-1',
          groupId: 'urdu/1',
          status: 'present',
          note: '',
          recordedBy: '',
        },
      ],
    },
    'teacher',
  );
  assert.equal(
    (
      await cmd(
        { type: 'absence.report', studentId: 'student-1', sessionId: s.id, note: '' },
        'parent',
      )
    ).statusCode,
    409,
  );
  assert.equal((await get()).attendance[0]?.status, 'present');
});
test('unpublished staffing drafts do not grant new class permissions', async () => {
  await app.amfStore.mutate((state) => {
    state.accounts.find((a) => a.id === 'cover-1')!.groupIds = [];
    state.sessions[0]!.items[1]!.slots[0]!.staffId = 'cover-1';
    state.sessions[0]!.status = 'draft';
  });
  assert.equal((await get('cover-1')).groups.length, 0);
});
test('staff confirmations cannot publish task definitions from an administrator draft', async () => {
  const s = await session();
  const next = structuredClone(s);
  next.tasks.push({
    id: 'unpublished-task',
    title: 'Draft-only responsibility',
    done: false,
    ownerId: 'teacher',
    critical: false,
  });
  await cmd({ type: 'session.save', session: next, expectedVersion: s.version });
  await cmd(
    {
      type: 'response.save',
      sessionId: s.id,
      staffId: 'teacher',
      response: { availability: 'confirmed', arrival: 'not_arrived' },
    },
    'teacher',
  );
  assert.ok(!(await get('teacher')).sessions[0]!.tasks.some((t) => t.id === 'unpublished-task'));
  assert.equal(
    (
      await cmd(
        { type: 'task.toggle', sessionId: s.id, taskId: 'unpublished-task', done: true },
        'teacher',
      )
    ).statusCode,
    403,
  );
});
test('teachers can complete published duties while their next draft is being edited', async () => {
  await app.amfStore.mutate((state) => {
    state.sessions[0]!.tasks[1]!.ownerId = 'teacher';
    state.publishedSessions[0] = structuredClone(state.sessions[0]!);
  });
  const s = await session(),
    draft = structuredClone(s);
  draft.tasks[1]!.title = 'A different draft responsibility';
  draft.tasks[1]!.ownerId = 'admin';
  assert.equal(
    (await cmd({ type: 'session.save', session: draft, expectedVersion: s.version })).statusCode,
    200,
  );
  assert.equal(
    (await cmd({ type: 'task.toggle', sessionId: s.id, taskId: 'rooms', done: true }, 'teacher'))
      .statusCode,
    200,
  );
  const published = (await get('teacher')).sessions[0]!.tasks.find((t) => t.id === 'rooms')!;
  assert.equal(published.title, 'Rooms and equipment checked');
  assert.equal(published.ownerId, 'teacher');
  assert.equal(published.done, true);
  const working = (await get()).sessions[0]!.tasks.find((t) => t.id === 'rooms')!;
  assert.equal(working.title, 'A different draft responsibility');
  assert.equal(working.done, false);
});
