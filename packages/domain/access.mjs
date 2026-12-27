// Server-side authorization helpers. Inputs MUST be trusted database records.
const roles = new Set(['admin', 'teacher', 'parent']);
export function actorFromRows(
  userId,
  profile,
  memberships,
  assignments = [],
  links = [],
  at = new Date(),
) {
  if (!profile || profile.userId !== userId || profile.active !== true) return null;
  const roleList = [
    ...new Set(
      memberships
        .filter((m) => m.userId === userId && roles.has(m.role) && m.active === true)
        .map((m) => m.role),
    ),
  ];
  const active = (a) =>
    a.userId === userId &&
    a.active === true &&
    (!a.startsAt || Date.parse(a.startsAt) <= at.getTime()) &&
    (!a.endsAt || Date.parse(a.endsAt) > at.getTime());
  return Object.freeze({
    userId,
    roles: Object.freeze(roleList),
    allClasses: roleList.includes('admin') && profile.allClasses === true,
    groupIds: Object.freeze([...new Set(assignments.filter(active).map((a) => a.groupId))]),
    childIds: Object.freeze([...new Set(links.filter(active).map((a) => a.studentId))]),
  });
}
export const canUseWorkspace = (actor, workspace) => Boolean(actor?.roles.includes(workspace));
export const canReadGroup = (actor, groupId) =>
  Boolean(
    actor &&
    (actor.allClasses || (actor.roles.includes('teacher') && actor.groupIds.includes(groupId))),
  );
export const canReadChild = (actor, studentId, groupIds = []) =>
  Boolean(
    actor &&
    (actor.allClasses ||
      (actor.roles.includes('parent') && actor.childIds.includes(studentId)) ||
      (actor.roles.includes('teacher') && groupIds.some((id) => actor.groupIds.includes(id)))),
  );
export const canManageOperations = (actor) =>
  Boolean(actor?.roles.includes('admin') && actor.allClasses);
export const canRespondForStaff = (actor, userId) =>
  Boolean(actor?.roles.includes('teacher') && actor.userId === userId);
