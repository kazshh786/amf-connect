export const subjects = Object.freeze([
  Object.freeze({ id: 'urdu', name: 'Urdu', groups: Object.freeze(['1', '2', '3', '4']) }),
  Object.freeze({ id: 'arabic', name: 'Arabic', groups: Object.freeze(['1', '2', '3', '4']) }),
  Object.freeze({
    id: 'islamic-studies',
    name: 'Islamic Studies',
    groups: Object.freeze(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'E1', 'E2']),
  }),
]);
export const groups = Object.freeze(
  subjects.flatMap((s) =>
    s.groups.map((g) =>
      Object.freeze({
        id: s.id + '/' + g,
        subjectId: s.id,
        name: s.id === 'islamic-studies' ? g : 'Group ' + g,
      }),
    ),
  ),
);
const groupIds = new Set(groups.map((g) => g.id));
export function isSunday(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const d = new Date(date + 'T12:00:00Z');
  return (
    Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === date && d.getUTCDay() === 0
  );
}
export function minutes(time) {
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new Error('Invalid local time');
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}
export const overlaps = (a, b) =>
  minutes(a.start) < minutes(b.end) && minutes(b.start) < minutes(a.end);
export function validateSession(session) {
  if (!isSunday(session.date)) throw new Error('A Sunday date is required');
  if (!Array.isArray(session.items)) throw new Error('Schedule items required');
  const ids = new Set(),
    slots = new Set();
  for (const item of session.items) {
    if (
      !item.id ||
      ids.has(item.id) ||
      !item.title?.trim() ||
      minutes(item.end) <= minutes(item.start)
    )
      throw new Error('Invalid schedule item');
    ids.add(item.id);
    if (!Array.isArray(item.slots)) throw new Error('Staffing slots required');
    for (const slot of item.slots) {
      if (
        !slot.id ||
        slots.has(slot.id) ||
        !slot.role ||
        (slot.groupId && !groupIds.has(slot.groupId))
      )
        throw new Error('Invalid staffing slot');
      slots.add(slot.id);
    }
  }
  return session;
}
export function qualified(person, slot, date = new Date().toISOString().slice(0, 10)) {
  return Boolean(
    person?.active === true &&
    person.safeguardingCleared === true &&
    (!person.clearanceExpires || person.clearanceExpires >= date) &&
    person.approvedRoles?.includes(slot.role) &&
    (!slot.groupId || person.approvedGroups?.includes(slot.groupId)),
  );
}
function conflict(session, item, slot, staffId) {
  return session.items.some(
    (other) =>
      overlaps(item, other) && other.slots.some((s) => s.id !== slot.id && s.staffId === staffId),
  );
}
export function evaluateCoverage(session, staff, mode = 'planned') {
  validateSession(session);
  if (!['planned', 'live'].includes(mode)) throw new Error('Invalid coverage mode');
  const byId = new Map(staff.map((p) => [p.id, p]));
  const positions = session.items.flatMap((item) =>
    item.slots.map((slot) => {
      const person = byId.get(slot.staffId),
        response = session.responses?.[slot.staffId];
      let status = 'covered';
      if (!slot.staffId) status = 'unassigned';
      else if (!qualified(person, slot, session.date)) status = 'not_eligible';
      else if (conflict(session, item, slot, slot.staffId)) status = 'conflict';
      else if (response?.availability === 'unavailable') status = 'unavailable';
      else if (mode === 'live')
        status =
          response?.arrival === 'checked_in'
            ? 'covered'
            : response?.arrival === 'late'
              ? 'late'
              : 'not_arrived';
      else if (response?.availability !== 'confirmed')
        status = response?.availability === 'tentative' ? 'tentative' : 'pending';
      return {
        itemId: item.id,
        slotId: slot.id,
        groupId: slot.groupId ?? null,
        staffId: slot.staffId ?? null,
        status,
      };
    }),
  );
  const gaps = positions.filter((s) => s.status !== 'covered');
  return {
    positions,
    gaps,
    required: positions.length,
    covered: positions.length - gaps.length,
    ready: positions.length > 0 && gaps.length === 0,
  };
}
export function coverCandidates(session, itemId, slotId, staff) {
  validateSession(session);
  const item = session.items.find((i) => i.id === itemId),
    slot = item?.slots.find((s) => s.id === slotId);
  if (!slot) throw new Error('Unknown staffing slot');
  return staff.filter(
    (p) =>
      p.id !== slot.staffId &&
      qualified(p, slot, session.date) &&
      ['confirmed', 'available'].includes(session.responses?.[p.id]?.availability) &&
      !conflict(session, item, slot, p.id),
  );
}
