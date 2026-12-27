import {
  planMatchesActivity,
  type Bootstrap,
  type LessonPlan,
  type Role,
  type ScheduleItem,
  type Session,
} from '@amf/contracts';

export type CalendarScope = 'mine' | 'all';
export type CalendarMode = 'operational' | 'working';

export interface SundayClock {
  date: string;
  minutes: number;
}

export interface CalendarPositionedItem {
  item: ScheduleItem;
  /** Minutes since local midnight, independent of the browser's timezone. */
  start: number;
  end: number;
  column: number;
  columns: number;
}

export interface CalendarLayout {
  start: number;
  end: number;
  ticks: number[];
  events: CalendarPositionedItem[];
}

function calendarDate(value: string): Date {
  const date = new Date(value + 'T12:00:00Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    throw new RangeError('Choose a valid calendar date.');
  return date;
}

/** The Sunday on or after this calendar date, without a browser-local DST shift. */
export function sundayForDate(value: string): string {
  const date = calendarDate(value);
  date.setUTCDate(date.getUTCDate() + ((7 - date.getUTCDay()) % 7));
  const result = date.toISOString().slice(0, 10);
  calendarDate(result);
  return result;
}

export function shiftSunday(value: string, weeks: number): string {
  if (!Number.isInteger(weeks)) throw new RangeError('Choose a whole number of weeks.');
  const date = calendarDate(sundayForDate(value));
  date.setUTCDate(date.getUTCDate() + weeks * 7);
  if (!Number.isFinite(date.getTime())) throw new RangeError('The Sunday is outside the calendar.');
  const result = date.toISOString().slice(0, 10);
  calendarDate(result);
  return result;
}

const clockFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function londonClock(now = new Date()): SundayClock {
  const parts = Object.fromEntries(
    clockFormatter.formatToParts(now).map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function administrator(data: Bootstrap): boolean {
  return data.actor.roles.includes('admin') && data.actor.allClasses;
}

const byDate = (a: Session, b: Session) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id);

/** Read from the same published snapshot used by operational staffing and registers. */
export function calendarProgrammes(
  data: Bootstrap,
  role: Role,
  mode: CalendarMode = 'operational',
): Session[] {
  if (!data.actor.roles.includes(role) || (role === 'admin' && !administrator(data))) return [];
  if (role !== 'admin') {
    // A workspace switch does not refetch an administrator's broad bootstrap.
    // Never fall back to working data when its published collection is absent.
    const sessions = data.actor.roles.includes('admin')
      ? (data.publishedSessions ?? [])
      : data.sessions;
    return sessions
      .filter((session) => session.status !== 'draft')
      .slice()
      .sort(byDate);
  }
  if (mode === 'working') return data.sessions.slice().sort(byDate);
  const sessions = new Map(data.sessions.map((session) => [session.id, session]));
  for (const published of data.publishedSessions ?? [])
    if (published.status !== 'draft') sessions.set(published.id, published);
  return [...sessions.values()].sort(byDate);
}

function ownStaffIds(data: Bootstrap): Set<string> {
  return new Set(
    data.staff
      .filter((staff) => staff.active && staff.userId === data.actor.id)
      .map((staff) => staff.id),
  );
}

/**
 * "Mine" means an actual timetable assignment, rather than a class the teacher
 * is merely permitted to teach. Shared activities stay visible around duties.
 * This is presentation filtering; the API continues to enforce access rights.
 */
export function calendarItems(
  data: Bootstrap,
  role: Role,
  session: Session,
  scope: CalendarScope = 'mine',
): ScheduleItem[] {
  if (!data.actor.roles.includes(role) || (role === 'admin' && !administrator(data))) return [];
  if (role === 'parent') {
    const children = new Set(data.actor.childIds);
    const groups = new Set(
      data.students
        .filter((student) => children.has(student.id))
        .flatMap((student) => student.groupIds),
    );
    return session.items
      .filter(
        (item) =>
          item.visibility === 'all' ||
          item.visibility === 'parents' ||
          (item.visibility === 'groups' && item.groupIds.some((group) => groups.has(group))),
      )
      .map((item) => ({
        ...item,
        groupIds: item.groupIds.filter((group) => groups.has(group)),
        slots: [],
      }));
  }
  if (scope === 'all' && administrator(data)) return session.items.slice();
  const staffIds = ownStaffIds(data);
  return session.items.flatMap((item) => {
    const slots = item.slots.filter((slot) => !!slot.staffId && staffIds.has(slot.staffId));
    const general =
      (item.visibility === 'all' || item.visibility === 'staff') &&
      (item.kind !== 'Lesson' || item.groupIds.length === 0);
    if (!slots.length && !general) return [];
    const assignedGroups = new Set(slots.flatMap((slot) => (slot.groupId ? [slot.groupId] : [])));
    return [
      {
        ...item,
        slots,
        groupIds:
          assignedGroups.size && !general
            ? item.groupIds.filter((group) => assignedGroups.has(group))
            : item.groupIds,
      },
    ];
  });
}

/** API-scoped plans include legitimate cover handovers outside regular class membership. */
export function matchingCalendarPlans(
  data: Bootstrap,
  role: Role,
  session: Session,
  item: ScheduleItem,
): LessonPlan[] {
  if (role === 'parent' || !data.actor.roles.includes(role)) return [];
  if (role === 'admin' && !administrator(data)) return [];
  return (data.lessonPlans ?? [])
    .filter((plan) => planMatchesActivity(plan, session, item))
    .slice()
    .sort(
      (a, b) =>
        a.groupId.localeCompare(b.groupId) ||
        a.period - b.period ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id),
    );
}

/** Dated curriculum work can exist before a Sunday has a published teaching slot. */
export function unscheduledCalendarPlans(
  data: Bootstrap,
  role: Role,
  date: string,
  scope: CalendarScope = 'mine',
): LessonPlan[] {
  if (role === 'parent' || !data.actor.roles.includes(role)) return [];
  if (role === 'admin' && !administrator(data)) return [];
  const programmes = calendarProgrammes(data, role).filter(
    (session) => session.date === date && session.status !== 'cancelled',
  );
  const published = programmes.filter((session) => session.status !== 'draft');
  let mine: Set<string> | undefined;
  if (administrator(data) && scope !== 'all') {
    const staffIds = ownStaffIds(data);
    mine = new Set([
      ...data.actor.groupIds,
      ...data.staff
        .filter((staff) => staffIds.has(staff.id))
        .flatMap((staff) => staff.approvedGroups),
      ...programmes.flatMap((session) =>
        session.items.flatMap((item) =>
          item.slots.flatMap((slot) =>
            slot.staffId && staffIds.has(slot.staffId) && slot.groupId ? [slot.groupId] : [],
          ),
        ),
      ),
    ]);
  }
  // A normal teacher's response is already restricted by the API, including
  // specific cover handovers outside their permanent class membership.
  return (data.lessonPlans ?? [])
    .filter(
      (plan) =>
        plan.plannedDate === date &&
        (!mine || mine.has(plan.groupId)) &&
        !published.some((session) =>
          session.items.some((item) => planMatchesActivity(plan, session, item)),
        ),
    )
    .sort(
      (a, b) =>
        a.groupId.localeCompare(b.groupId) ||
        a.period - b.period ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id),
    );
}

function localMinutes(value: string): number | null {
  if (value === '24:00') return 1440;
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hours, minutes] = value.split(':').map(Number);
  return Math.min(1440, Math.max(0, hours * 60 + minutes));
}

/** Place parallel activities beside one another; adjacent activities can reuse a lane. */
export function layoutCalendarItems(items: ScheduleItem[]): CalendarLayout {
  const events: CalendarPositionedItem[] = items.flatMap((item) => {
    const start = localMinutes(item.start);
    const end = localMinutes(item.end);
    return start === null || end === null || end <= start
      ? []
      : [{ item, start, end, column: 0, columns: 1 }];
  });
  events.sort((a, b) => a.start - b.start || a.end - b.end || a.item.id.localeCompare(b.item.id));
  let cluster: CalendarPositionedItem[] = [];
  let clusterEnd = -1;
  const positionCluster = () => {
    const columnEnds: number[] = [];
    for (const event of cluster) {
      let column = columnEnds.findIndex((end) => end <= event.start);
      if (column === -1) column = columnEnds.length;
      columnEnds[column] = event.end;
      event.column = column;
    }
    for (const event of cluster) event.columns = columnEnds.length;
  };
  for (const event of events) {
    if (cluster.length && event.start >= clusterEnd) {
      positionCluster();
      cluster = [];
      clusterEnd = -1;
    }
    cluster.push(event);
    clusterEnd = Math.max(clusterEnd, event.end);
  }
  positionCluster();
  const start = events.length ? Math.floor(events[0].start / 30) * 30 : 9 * 60;
  const end = events.length
    ? Math.ceil(Math.max(...events.map((event) => event.end)) / 30) * 30
    : 15 * 60;
  return {
    start,
    end,
    ticks: Array.from({ length: (end - start) / 30 + 1 }, (_, index) => start + index * 30),
    events,
  };
}
