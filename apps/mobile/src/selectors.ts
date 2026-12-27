import type {
  Bootstrap,
  Command,
  Invoice,
  Role,
  ScheduleItem,
  Session,
  SessionTarget,
} from '../../../packages/contracts/src/index';

export function londonDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function isSundayDate(value: string): boolean {
  return isCalendarDate(value) && new Date(`${value}T12:00:00Z`).getUTCDay() === 0;
}
export function nextSession(sessions: Session[], today = londonDate()): Session | undefined {
  const eligible = sessions
    .filter((s) => s.status !== 'cancelled')
    .sort((a, b) => a.date.localeCompare(b.date));
  return eligible.find((s) => s.date >= today) ?? eligible.at(-1);
}
export function programmeSessions(data: Bootstrap, role: Role): Session[] {
  if (!data.actor.roles.includes('admin')) return data.sessions;
  // Switching workspace does not change the authenticated administrator's API
  // response. Teacher/parent presentation must select its published collection.
  if (role !== 'admin') return data.publishedSessions ?? [];
  return data.sessions.map(
    (working) =>
      data.publishedSessions?.find((published) => published.id === working.id) ?? working,
  );
}
export function staffingOpen(session: Session | undefined): boolean {
  return !!session && session.status !== 'cancelled' && session.status !== 'completed';
}
export interface StaffingContext {
  data: Bootstrap;
  session: Session;
  role: Role;
  mode: 'planned' | 'live';
  target: SessionTarget;
  version: number;
  status: Session['status'];
}
export function staffingContext(
  data: Bootstrap | null,
  session: Session | undefined,
  role: Role,
  mode: 'planned' | 'live',
): StaffingContext | null {
  if (!data || !session) return null;
  return {
    data,
    session,
    role,
    mode,
    target:
      !data.actor.roles.includes('admin') ||
      data.publishedSessions?.some((published) => published === session)
        ? 'published'
        : 'working',
    version: session.version,
    status: session.status,
  };
}
export function sameStaffingContext(
  requested: StaffingContext | null | undefined,
  current: StaffingContext | null | undefined,
): boolean {
  return !!(
    requested &&
    current &&
    requested.data === current.data &&
    requested.session === current.session &&
    requested.role === current.role &&
    requested.mode === current.mode &&
    requested.target === current.target &&
    requested.version === current.version &&
    requested.version === current.session.version &&
    requested.status === current.status &&
    requested.status === current.session.status
  );
}
export function coverAssignment(
  requested: StaffingContext | null,
  current: StaffingContext | null,
  itemId: string,
  slotId: string,
  staffId: string,
): Extract<Command, { type: 'cover.assign' }> | null {
  if (
    !requested ||
    !sameStaffingContext(requested, current) ||
    requested.role !== 'admin' ||
    !requested.data.actor.roles.includes('admin') ||
    !staffingOpen(requested.session) ||
    !requested.session.items.some(
      (item) => item.id === itemId && item.slots.some((slot) => slot.id === slotId),
    )
  )
    return null;
  return {
    type: 'cover.assign',
    sessionId: requested.session.id,
    itemId,
    slotId,
    staffId,
    target: requested.target,
    expectedVersion: requested.version,
  };
}
export function outstanding(invoice: Invoice): number {
  return Math.max(
    0,
    invoice.amountPence - invoice.payments.reduce((sum, p) => sum + p.amountPence, 0),
  );
}
export function formatMoney(pence: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
  }).format(pence / 100);
}
export function formatDay(day: string): string {
  const date = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(date.getTime())
    ? day
    : date.toLocaleDateString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: 'Europe/London',
      });
}
export function ownStaff(data: Bootstrap) {
  return data.staff.find((staff) => staff.userId === data.actor.id);
}
export function timetable(data: Bootstrap, session: Session, role: Role): ScheduleItem[] {
  if (role === 'parent') {
    if (session.status !== 'published' && session.status !== 'completed') return [];
    const groups = new Set(
      data.students
        .filter((child) => data.actor.childIds.includes(child.id))
        .flatMap((child) => child.groupIds),
    );
    return session.items.filter(
      (item) =>
        item.visibility !== 'staff' &&
        (item.visibility !== 'groups' || item.groupIds.some((id) => groups.has(id))),
    );
  }
  if (role === 'admin' || data.actor.allClasses) return session.items;
  const staff = ownStaff(data);
  return session.items.filter(
    (item) =>
      item.visibility === 'staff' ||
      item.slots.some((slot) => slot.staffId === staff?.id) ||
      item.groupIds.some((id) => data.actor.groupIds.includes(id)),
  );
}
export function deepLinkTab(url: string): 'Inbox' | 'Schedule' | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'amfconnect:') return null;
    const destination = `${parsed.hostname}${parsed.pathname}`.replace(/^\/+|\/+$/g, '');
    if (
      destination === 'announcements' ||
      destination.startsWith('announcements/') ||
      destination === 'inbox'
    )
      return 'Inbox';
    if (destination === 'schedule') return 'Schedule';
  } catch {
    /* Ignore malformed external links. */
  }
  return null;
}
