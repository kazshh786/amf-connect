import type {
  Actor,
  Announcement,
  Bootstrap,
  ScheduleItem,
  Session,
  Staff,
  Student,
} from '../../../packages/contracts/src/index.js';
import type { Account, State } from './types.js';
import { ensure } from './types.js';
import { editablePlanGroups, visibleLessonPlans } from './lesson-plans.js';

export const isAdmin = (a: Actor) => a.roles.includes('admin') && a.allClasses;
export const ownsStaff = (s: State, a: Actor, staffId: string) =>
  s.staff.some((p) => p.id === staffId && p.userId === a.id && p.active);
export const canTeach = (a: Actor, groupId: string) =>
  isAdmin(a) || (a.roles.includes('teacher') && a.groupIds.includes(groupId));
export const ownsChild = (a: Actor, studentId: string) =>
  a.roles.includes('parent') && a.childIds.includes(studentId);
export function sessionForTarget(s: State, a: Actor, sessionId: string, target?: string): Session {
  ensure(
    target === undefined || target === 'working' || target === 'published',
    422,
    'Choose the working or published programme.',
  );
  const selected = target ?? (isAdmin(a) ? 'working' : 'published');
  ensure(
    selected !== 'working' || isAdmin(a),
    403,
    'Administrator access is required for the working programme.',
  );
  const session = (selected === 'working' ? s.sessions : s.publishedSessions).find(
    (session) => session.id === sessionId,
  );
  ensure(session, 404, 'Session was not found.');
  return session;
}
export function actorFor(s: State, account: Account): Actor {
  ensure(account.active, 403, 'Your AMF account is inactive.');
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const end = new Date(today + 'T12:00:00Z');
  end.setUTCDate(end.getUTCDate() + 7);
  const through = end.toISOString().slice(0, 10);
  const temporary = s.publishedSessions
    .filter(
      (session) =>
        session.date >= today && session.date <= through && session.status !== 'cancelled',
    )
    .flatMap((session) =>
      session.items.flatMap((item) =>
        item.slots
          .filter(
            (slot) =>
              slot.groupId && s.staff.find((p) => p.id === slot.staffId)?.userId === account.id,
          )
          .map((slot) => slot.groupId!),
      ),
    );
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    roles: [...account.roles],
    allClasses: account.allClasses && account.roles.includes('admin'),
    groupIds: account.roles.includes('teacher')
      ? [...new Set([...account.groupIds, ...temporary])]
      : [],
    childIds: account.roles.includes('parent')
      ? s.students.filter((c) => c.guardianIds.includes(account.id)).map((c) => c.id)
      : [],
  };
}
export function canSeeStudent(a: Actor, student: Student) {
  return isAdmin(a) || ownsChild(a, student.id) || student.groupIds.some((g) => canTeach(a, g));
}
export function matchesAudience(s: State, a: Actor, announcement: Announcement) {
  const audience = announcement.audience;
  if (audience.type === 'everyone') return a.roles.length > 0;
  if (audience.type === 'staff') return a.roles.includes('admin') || a.roles.includes('teacher');
  if (audience.type === 'parents') return a.roles.includes('parent');
  return audience.groupIds.some(
    (g) => canTeach(a, g) || s.students.some((c) => ownsChild(a, c.id) && c.groupIds.includes(g)),
  );
}
export function visibleItem(s: State, a: Actor, item: ScheduleItem) {
  if (isAdmin(a)) return true;
  if (a.roles.includes('teacher') && item.slots.some((slot) => ownsStaff(s, a, slot.staffId ?? '')))
    return true;
  if (item.visibility === 'staff') return a.roles.includes('teacher');
  if (item.visibility === 'parents') return a.roles.includes('parent');
  if (item.visibility === 'all') return true;
  return item.groupIds.some(
    (g) => canTeach(a, g) || s.students.some((c) => ownsChild(a, c.id) && c.groupIds.includes(g)),
  );
}
export function allowedContacts(s: State, a: Actor): Account[] {
  if (isAdmin(a)) return s.accounts.filter((x) => x.active);
  const allowed = new Set([
    a.id,
    ...s.accounts.filter((x) => x.active && x.roles.includes('admin')).map((x) => x.id),
  ]);
  if (a.roles.includes('teacher')) {
    for (const child of s.students.filter((c) => c.groupIds.some((g) => canTeach(a, g))))
      for (const id of child.guardianIds) allowed.add(id);
    for (const other of s.accounts.filter((x) => x.active && x.roles.includes('teacher')))
      allowed.add(other.id);
  }
  if (a.roles.includes('parent')) {
    const groupIds = s.students.filter((c) => ownsChild(a, c.id)).flatMap((c) => c.groupIds);
    for (const other of s.accounts.filter(
      (x) =>
        x.active &&
        x.roles.includes('teacher') &&
        actorFor(s, x).groupIds.some((g) => groupIds.includes(g)),
    ))
      allowed.add(other.id);
  }
  return s.accounts.filter((x) => x.active && allowed.has(x.id));
}
export function scopedBootstrap(s: State, account: Account, demo: boolean): Bootstrap {
  const a = actorFor(s, account),
    admin = isAdmin(a),
    childIds = new Set(a.childIds);
  const sessions = (admin ? s.sessions : s.publishedSessions)
    .filter((session) => session.status !== 'draft')
    .concat(admin ? s.sessions.filter((session) => session.status === 'draft') : [])
    .map((session) => {
      if (admin) return session;
      const items = session.items
        .filter((item) => visibleItem(s, a, item))
        .map((item) => ({
          ...item,
          lessonPeriodContext: {
            sessionId: session.id,
            sessionVersion: session.version,
            date: session.date,
            periods: Object.fromEntries(
              item.groupIds.map((groupId) => [
                groupId,
                session.items
                  .filter((value) => value.kind === 'Lesson' && value.groupIds.includes(groupId))
                  .slice()
                  .sort(
                    (x, y) =>
                      x.start.localeCompare(y.start) ||
                      x.end.localeCompare(y.end) ||
                      x.id.localeCompare(y.id),
                  )
                  .findIndex((value) => value.id === item.id) + 1,
              ]),
            ),
          },
          slots: a.roles.includes('teacher')
            ? item.slots.filter(
                (slot) =>
                  ownsStaff(s, a, slot.staffId ?? '') ||
                  Boolean(slot.groupId && canTeach(a, slot.groupId)),
              )
            : [],
        }));
      const responses = Object.fromEntries(
        Object.entries(session.responses).filter(([staffId]) => ownsStaff(s, a, staffId)),
      );
      return {
        ...session,
        items,
        responses,
        tasks: a.roles.includes('teacher') ? session.tasks.filter((t) => t.ownerId === a.id) : [],
      };
    });
  const students = s.students
    .filter((c) => canSeeStudent(a, c))
    .map((c) =>
      admin
        ? c
        : {
            ...c,
            guardianIds: c.guardianIds.filter((id) => id === a.id),
            ...(!a.roles.includes('teacher') ? {} : { emergencyContact: c.emergencyContact }),
          },
    );
  const lessonPlans = visibleLessonPlans(s, account);
  const planGroupIds = new Set(lessonPlans.map((plan) => plan.groupId));
  const visibleGroups = s.groups.filter(
    (g) =>
      admin ||
      planGroupIds.has(g.id) ||
      canTeach(a, g.id) ||
      s.students.some((c) => ownsChild(a, c.id) && c.groupIds.includes(g.id)),
  );
  const staff = admin
    ? s.staff
    : s.staff.filter((p) => p.userId === a.id).map((p) => ({ ...p, email: account.email }));
  const applicableLessons = s.lessons.filter(
    (l) =>
      admin ||
      canTeach(a, l.groupId) ||
      (l.published && s.students.some((c) => ownsChild(a, c.id) && c.groupIds.includes(l.groupId))),
  );
  return {
    actor: a,
    demo,
    subjects: s.subjects,
    groups: visibleGroups,
    staff,
    students,
    sessions,
    ...(admin ? { publishedSessions: s.publishedSessions } : {}),
    attendance: s.attendance.filter(
      (r) => admin || canTeach(a, r.groupId) || childIds.has(r.studentId),
    ),
    leaveRequests: s.leaveRequests.filter((l) => admin || ownsStaff(s, a, l.staffId)),
    invoices: s.invoices.filter((i) => admin || childIds.has(i.studentId)),
    lessons: applicableLessons,
    lessonPlans,
    editablePlanGroupIds: editablePlanGroups(s, account),
    assessments: s.assessments.filter(
      (r) => admin || canTeach(a, r.groupId) || childIds.has(r.studentId),
    ),
    announcements: s.announcements
      .filter((n) => admin || (n.status === 'published' && matchesAudience(s, a, n)))
      .map((n) =>
        admin ? n : { ...n, acknowledgedBy: n.acknowledgedBy.filter((id) => id === a.id) },
      ),
    threads: s.threads.filter((t) => t.participantIds.includes(a.id)),
    pages: s.pages.filter((p) => admin || p.published),
    deliveries: admin ? s.deliveries : [],
    audit: admin ? s.audit.slice(-150) : [],
    settings: s.settings,
    accounts: allowedContacts(s, a).map((c) => ({
      id: c.id,
      name: c.name,
      email: admin ? c.email : '',
      roles: c.roles,
    })),
  };
}
