import { randomUUID } from 'node:crypto';
import { executePlanCommand } from './lesson-plans.js';
import { isDeepStrictEqual } from 'node:util';
import type {
  Actor,
  Announcement,
  Command,
  Session,
  Student,
  StaffResponse,
  Coverage,
  Staff,
} from '../../../packages/contracts/src/index.js';
import type { Account, State } from './types.js';
import { ensure, now } from './types.js';
import {
  isAdmin,
  canTeach,
  ownsChild,
  ownsStaff,
  actorFor,
  matchesAudience,
  allowedContacts,
} from './access.js';
import {
  validateSession,
  evaluateCoverage,
  coverCandidates,
  isSunday,
  overlaps,
} from '../../../packages/domain/sunday.mjs';
const todayLondon = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const hasGroup = (s: State, id: string) => s.groups.some((g) => g.id === id);
const upsert = <T extends { id: string }>(list: T[], value: T) => {
  const index = list.findIndex((v) => v.id === value.id);
  if (index < 0) list.push(value);
  else list[index] = value;
};
const requireAdmin = (a: Actor) => ensure(isAdmin(a), 403, 'Administrator access is required.');
const lookup = <T extends { id: string }>(list: T[], id: string): T => {
  const value = list.find((v) => v.id === id);
  ensure(value, 404, 'The record was not found.');
  return value;
};
function sessionVersion(session: Session, expected: number | undefined) {
  ensure(
    expected === session.version,
    409,
    'This schedule changed. Refresh it before saving again.',
  );
}
function bump(session: Session) {
  session.version += 1;
}
function responseToSnapshot(s: State, session: Session) {
  const published = s.publishedSessions.find((x) => x.id === session.id);
  if (published) {
    published.responses = structuredClone(session.responses);
    published.version = session.version;
  }
}
function validateGroups(s: State, ids: string[]) {
  ensure(
    ids.every((id) => hasGroup(s, id)),
    422,
    'Select valid teaching groups.',
  );
}
function validateStudent(s: State, student: Student) {
  validateGroups(s, student.groupIds);
  ensure(
    student.guardianIds.length > 0 &&
      student.guardianIds.every((id) =>
        s.accounts.some((a) => a.id === id && a.active && a.roles.includes('parent')),
      ),
    422,
    'Link at least one active parent account.',
  );
  const subjects = student.groupIds.map((id) => s.groups.find((g) => g.id === id)!.subjectId);
  ensure(
    new Set(subjects).size === subjects.length,
    422,
    'A student can have only one group in each subject.',
  );
}
function validateProgramme(s: State, session: Session) {
  try {
    validateSession(session);
  } catch (error) {
    ensure(false, 422, (error as Error).message);
  }
  ensure(
    new Set(session.tasks.map((t) => t.id)).size === session.tasks.length,
    422,
    'Task IDs must be unique.',
  );
  for (const item of session.items) {
    validateGroups(s, item.groupIds);
    for (const slot of item.slots) {
      if (slot.staffId)
        ensure(
          s.staff.some((p) => p.id === slot.staffId && p.active),
          422,
          'Assign an active member of staff.',
        );
      if (slot.groupId)
        ensure(
          item.groupIds.includes(slot.groupId),
          422,
          'Staffing groups must belong to the activity participants.',
        );
    }
  }
  for (const [index, item] of session.items.entries())
    for (const other of session.items.slice(index + 1))
      if (overlaps(item, other)) {
        const learners = (i: typeof item) =>
          i.visibility === 'staff'
            ? []
            : i.groupIds.length
              ? s.students.filter((c) => c.active && c.groupIds.some((g) => i.groupIds.includes(g)))
              : i.visibility === 'all'
                ? s.students.filter((c) => c.active)
                : [];
        const left = new Set(learners(item).map((c) => c.id));
        ensure(
          !learners(other).some((c) => left.has(c.id)),
          422,
          `Students have overlapping activities: ${item.title} and ${other.title}.`,
        );
      }
}
export function queueDelivery(
  s: State,
  recipient: Account,
  channel: 'email' | 'push' | 'inapp',
  subject: string,
  body: string,
  dedupeKey: string,
  demo: boolean,
  announcementId?: string,
) {
  if (s.outbox.some((o) => o.dedupeKey === dedupeKey)) return;
  const id = randomUUID(),
    createdAt = now(),
    status = demo ? 'preview' : channel === 'inapp' ? 'sent' : 'queued';
  s.deliveries.push({
    id,
    recipientId: recipient.id,
    channel,
    status,
    attempts: 0,
    createdAt,
    ...(announcementId ? { announcementId } : {}),
  });
  s.outbox.push({
    id,
    recipientId: recipient.id,
    channel,
    subject: channel === 'push' ? 'AMF Connect' : subject,
    body:
      channel === 'push' ? 'You have a new Madrassa update. Open AMF Connect to read it.' : body,
    dedupeKey,
    status,
    attempts: 0,
    createdAt,
    availableAt: createdAt,
    ...(channel === 'email' ? { recipientAddress: recipient.email.trim().toLowerCase() } : {}),
  });
}
export function executeCommand(s: State, account: Account, command: Command, demo: boolean) {
  const actor = actorFor(s, account),
    type = command.type,
    eventId = randomUUID();
  let entityId = '';
  switch (type) {
    case 'plan.save':
    case 'plan.bulkSave':
    case 'plan.complete':
    case 'plan.reopen':
    case 'plan.delete':
      return executePlanCommand(s, account, command);
    case 'session.save': {
      requireAdmin(actor);
      const incoming = structuredClone(command.session),
        old = s.sessions.find((x) => x.id === incoming.id);
      if (old) sessionVersion(old, command.expectedVersion);
      else
        ensure(command.expectedVersion === undefined, 409, 'The original schedule was not found.');
      ensure(
        !old || !['cancelled', 'completed'].includes(old.status),
        422,
        'This Sunday session is closed.',
      );
      ensure(
        !s.sessions.some((x) => x.date === incoming.date && x.id !== incoming.id),
        409,
        'A schedule already exists for this Sunday.',
      );
      validateProgramme(s, incoming);
      incoming.status = 'draft';
      incoming.version = (old?.version ?? 0) + 1;
      incoming.responses = old
        ? structuredClone(old.responses)
        : Object.fromEntries(
            s.staff
              .filter((p) => p.active)
              .map((p) => [p.id, { availability: 'pending', arrival: 'not_arrived' }]),
          );
      for (const task of incoming.tasks) {
        if (task.ownerId)
          ensure(
            s.accounts.some((a) => a.id === task.ownerId && a.active),
            422,
            'Task owner must be active.',
          );
      }
      upsert(s.sessions, incoming);
      entityId = incoming.id;
      break;
    }
    case 'session.publish': {
      requireAdmin(actor);
      const session = lookup(s.sessions, command.sessionId);
      sessionVersion(session, command.expectedVersion);
      validateProgramme(s, session);
      ensure(
        !['cancelled', 'completed'].includes(session.status),
        422,
        'This Sunday session is closed.',
      );
      ensure(session.items.length > 0, 422, 'Add at least one activity before publishing.');
      const coverage = evaluateCoverage(session, s.staff) as Coverage;
      ensure(
        !coverage.gaps.some((g) => ['conflict', 'not_eligible'].includes(g.status)),
        422,
        'Resolve conflicting or ineligible staff assignments before publishing.',
      );
      session.status = 'published';
      bump(session);
      upsert(s.publishedSessions, structuredClone(session));
      for (const person of s.accounts.filter((a) => a.active)) {
        const a = actorFor(s, person),
          relevant =
            a.roles.includes('admin') ||
            a.roles.includes('teacher') ||
            s.students.some(
              (c) =>
                ownsChild(a, c.id) &&
                session.items.some(
                  (i) =>
                    i.visibility === 'all' ||
                    i.visibility === 'parents' ||
                    i.groupIds.some((g) => c.groupIds.includes(g)),
                ),
            );
        if (relevant)
          queueDelivery(
            s,
            person,
            'email',
            `Sunday programme · ${session.date}`,
            `The Madrassa programme for ${session.date} has been published. Sign in to AMF Connect to view your timetable.`,
            `schedule:${session.id}:${session.version}:${person.id}`,
            demo,
          );
      }
      entityId = session.id;
      break;
    }
    case 'session.cancel': {
      requireAdmin(actor);
      const session = lookup(s.sessions, command.sessionId);
      sessionVersion(session, command.expectedVersion);
      ensure(
        !['cancelled', 'completed'].includes(session.status) && session.date >= todayLondon(),
        422,
        'Only an upcoming open Sunday session can be cancelled.',
      );
      session.status = 'cancelled';
      bump(session);
      const published = s.publishedSessions.find((x) => x.id === session.id);
      if (published) {
        published.status = 'cancelled';
        published.version = session.version;
      }
      s.announcements.push({
        id: randomUUID(),
        title: `Sunday cancellation · ${session.date}`,
        body: `The Madrassa session scheduled for ${session.date} has been cancelled.\n\n${command.reason}`,
        audience: { type: 'everyone', groupIds: [] },
        channels: ['email', 'push', 'inapp'],
        requiresAcknowledgement: true,
        category: 'service',
        status: 'draft',
        acknowledgedBy: [],
      });
      entityId = session.id;
      break;
    }
    case 'session.delete': {
      requireAdmin(actor);
      const session = lookup(s.sessions, command.sessionId);
      sessionVersion(session, command.expectedVersion);
      ensure(
        session.status === 'draft' &&
          !s.publishedSessions.some((x) => x.id === session.id) &&
          !s.attendance.some((r) => r.sessionId === session.id),
        422,
        'Only an unpublished draft without registers can be deleted.',
      );
      s.sessions = s.sessions.filter((x) => x.id !== session.id);
      entityId = session.id;
      break;
    }
    case 'response.save': {
      const session = lookup(s.sessions, command.sessionId),
        published = s.publishedSessions.find((x) => x.id === session.id);
      ensure(
        isAdmin(actor) || ownsStaff(s, actor, command.staffId),
        403,
        'You can update only your own attendance.',
      );
      ensure(
        s.staff.some((p) => p.id === command.staffId && p.active),
        422,
        'Staff member is inactive.',
      );
      ensure(
        session.status !== 'cancelled' && session.status !== 'completed',
        422,
        'This Sunday session is closed.',
      );
      if (!isAdmin(actor)) ensure(published, 403, 'This session is not published.');
      const response: StaffResponse = {
        availability: command.response.availability,
        arrival: command.response.arrival,
        ...(command.response.eta ? { eta: command.response.eta } : {}),
        ...(command.response.note ? { note: command.response.note } : {}),
      };
      if (!demo && !isAdmin(actor) && response.arrival === 'checked_in')
        ensure(published?.date === todayLondon(), 422, 'Check in on the day of your session.');
      const previous = session.responses[command.staffId];
      const comparable = (r: StaffResponse | undefined) =>
        r
          ? {
              availability: r.availability,
              arrival: r.arrival,
              eta: r.eta || undefined,
              note: r.note || undefined,
            }
          : undefined;
      if (isDeepStrictEqual(comparable(previous), comparable(response)))
        return { ok: true as const, id: session.id };
      response.updatedAt = now();
      if (
        (response.availability === 'unavailable' && previous?.availability !== 'unavailable') ||
        (response.arrival === 'late' &&
          (previous?.arrival !== 'late' || previous?.eta !== response.eta))
      ) {
        for (const recipient of s.accounts.filter((a) => a.active && isAdmin(a)))
          for (const channel of ['email', 'push'] as const)
            queueDelivery(
              s,
              recipient,
              channel,
              'Sunday staffing update',
              'A staff member has reported an availability/arrival change; review Sunday operations in AMF Connect.',
              `staff-response:${eventId}:${recipient.id}:${channel}`,
              demo,
            );
      }
      s.sessions.find((x) => x.id === session.id)!.responses[command.staffId] = response;
      bump(session);
      responseToSnapshot(s, session);
      entityId = session.id;
      break;
    }
    case 'cover.assign': {
      requireAdmin(actor);
      const working = lookup(s.sessions, command.sessionId),
        target = command.target ?? 'working',
        session = target === 'published' ? lookup(s.publishedSessions, command.sessionId) : working;
      sessionVersion(session, command.expectedVersion);
      ensure(
        !['cancelled', 'completed'].includes(session.status),
        422,
        'This Sunday session is closed.',
      );
      const item = lookup(session.items, command.itemId),
        slot = lookup(item.slots, command.slotId);
      const candidates = coverCandidates(session, item.id, slot.id, s.staff) as Staff[];
      ensure(
        candidates.some((p) => p.id === command.staffId),
        422,
        'This person is unavailable, ineligible, or already assigned at that time.',
      );
      if (target === 'published') {
        const workingItem = working.items.find((i) => i.id === item.id),
          workingSlot = workingItem?.slots.find((s) => s.id === slot.id);
        // Carry a live replacement into an unchanged duty, never over an intentional draft edit.
        if (
          working.date === session.date &&
          workingItem?.start === item.start &&
          workingItem.end === item.end &&
          workingSlot?.role === slot.role &&
          workingSlot.groupId === slot.groupId &&
          workingSlot.staffId === slot.staffId
        )
          workingSlot.staffId = command.staffId;
        slot.staffId = command.staffId;
        // Invalidate both views so a stale draft save cannot undo the live replacement.
        const nextVersion = Math.max(working.version, session.version) + 1;
        working.version = nextVersion;
        session.version = nextVersion;
      } else {
        slot.staffId = command.staffId;
        if (command.target === 'working') session.status = 'draft';
        bump(session);
        const published = s.publishedSessions.find((x) => x.id === session.id);
        if (session.status === 'published' && published)
          upsert(s.publishedSessions, structuredClone(session));
      }
      const staff = lookup(s.staff, command.staffId),
        recipient = lookup(s.accounts, staff.userId);
      if (target === 'published' || session.status === 'published')
        queueDelivery(
          s,
          recipient,
          'email',
          'Cover assignment',
          `You have been assigned to ${item.title} on ${session.date}. Confirm attendance in AMF Connect.`,
          `cover:${session.id}:${slot.id}:${session.version}`,
          demo,
        );
      entityId = slot.id;
      break;
    }
    case 'task.toggle': {
      const session = lookup(s.sessions, command.sessionId),
        task = session.tasks.find((t) => t.id === command.taskId),
        publishedTask = s.publishedSessions
          .find((x) => x.id === session.id)
          ?.tasks.find((t) => t.id === command.taskId);
      ensure(
        !['cancelled', 'completed'].includes(session.status),
        422,
        'This Sunday session is closed.',
      );
      ensure(
        isAdmin(actor) ? Boolean(task) : publishedTask?.ownerId === actor.id,
        403,
        'You can update only your own published tasks.',
      );
      if (
        task &&
        (isAdmin(actor) ||
          (publishedTask &&
            task.ownerId === publishedTask.ownerId &&
            task.title === publishedTask.title &&
            task.critical === publishedTask.critical))
      )
        task.done = command.done;
      if (publishedTask) publishedTask.done = command.done;
      bump(session);
      responseToSnapshot(s, session);
      entityId = command.taskId;
      break;
    }
    case 'student.save': {
      requireAdmin(actor);
      validateStudent(s, command.student);
      upsert(s.students, structuredClone(command.student));
      entityId = command.student.id;
      break;
    }
    case 'staff.save': {
      requireAdmin(actor);
      validateGroups(s, command.staff.approvedGroups);
      ensure(
        s.accounts.some(
          (a) =>
            a.id === command.staff.userId &&
            a.active &&
            (a.roles.includes('teacher') || a.roles.includes('admin')),
        ),
        422,
        'Link an active teacher or administrator account.',
      );
      const old = s.staff.find((p) => p.id === command.staff.id);
      ensure(
        !old || old.userId === command.staff.userId,
        422,
        'Staff account links cannot be reassigned.',
      );
      ensure(
        !s.staff.some((p) => p.id !== command.staff.id && p.userId === command.staff.userId),
        409,
        'That account already has a staff profile.',
      );
      upsert(s.staff, structuredClone(command.staff));
      entityId = command.staff.id;
      break;
    }
    case 'absence.report': {
      const student = lookup(s.students, command.studentId),
        session = lookup(s.sessions, command.sessionId);
      ensure(
        student.active && ownsChild(actor, student.id),
        403,
        'You can report an absence only for your linked active child.',
      );
      ensure(
        session.date >= todayLondon() &&
          session.status !== 'completed' &&
          session.status !== 'cancelled',
        422,
        'Choose an upcoming Sunday session.',
      );
      const published = s.publishedSessions.find((x) => x.id === session.id);
      ensure(published, 403, 'This session is not published.');
      ensure(
        !s.attendance.some(
          (r) =>
            r.sessionId === session.id &&
            r.studentId === student.id &&
            ['present', 'late'].includes(r.status),
        ),
        409,
        'Attendance has already been observed by a teacher. Contact the Madrassa to correct it.',
      );
      const scheduled = student.groupIds.filter((g) =>
        published.items.some((i) => i.groupIds.includes(g)),
      );
      const groupIds = scheduled.length ? scheduled : student.groupIds;
      ensure(groupIds.length > 0, 422, 'Contact administration to confirm your child’s groups.');
      for (const groupId of groupIds) {
        const old = s.attendance.find(
          (r) => r.sessionId === session.id && r.studentId === student.id && r.groupId === groupId,
        );
        upsert(s.attendance, {
          id: old?.id ?? randomUUID(),
          sessionId: session.id,
          studentId: student.id,
          groupId,
          status: 'excused',
          note: `Parent-reported absence: ${command.note}`,
          recordedBy: actor.id,
        });
      }
      entityId = student.id;
      break;
    }
    case 'attendance.save': {
      for (const record of command.records) {
        const student = lookup(s.students, record.studentId),
          working = lookup(s.sessions, record.sessionId),
          published = s.publishedSessions.find((x) => x.id === working.id),
          session = published ?? working;
        ensure(
          student.groupIds.includes(record.groupId) && hasGroup(s, record.groupId),
          422,
          'Student is not enrolled in this group.',
        );
        ensure(
          session.status !== 'cancelled',
          422,
          'Registers cannot be changed for a cancelled session.',
        );
        const teacher = canTeach(actor, record.groupId),
          parent = ownsChild(actor, student.id);
        ensure(
          teacher || (parent && record.status === 'excused'),
          403,
          'You cannot mark attendance for this student or group.',
        );
        if (!isAdmin(actor)) ensure(published, 403, 'Session is not published.');
        ensure(
          session.items.some((i) => i.groupIds.includes(record.groupId)),
          422,
          'This group is not scheduled on the selected Sunday.',
        );
        const old = s.attendance.find(
          (x) =>
            x.sessionId === record.sessionId &&
            x.groupId === record.groupId &&
            x.studentId === record.studentId,
        );
        if (parent && !teacher)
          ensure(
            session.date >= todayLondon() && session.status !== 'completed',
            422,
            'Historical registers cannot be changed by parents.',
          );
        if (parent && !teacher && old)
          ensure(
            !['present', 'late'].includes(old.status),
            409,
            'Attendance has already been recorded by a teacher.',
          );
        upsert(s.attendance, { ...record, id: old?.id ?? randomUUID(), recordedBy: actor.id });
      }
      entityId = command.records[0]!.sessionId;
      break;
    }
    case 'leave.save': {
      const request = structuredClone(command.request);
      ensure(
        isAdmin(actor) || ownsStaff(s, actor, request.staffId),
        403,
        'You can request leave only for yourself.',
      );
      const old = s.leaveRequests.find((r) => r.id === request.id);
      ensure(!old || old.staffId === request.staffId, 403, 'Leave cannot be reassigned.');
      ensure(!old || old.status === 'pending', 409, 'A reviewed leave request cannot be edited.');
      ensure(request.dates.every(isSunday), 422, 'Choose Sunday dates for Madrassa leave.');
      request.status = 'pending';
      delete request.reviewedBy;
      upsert(s.leaveRequests, request);
      entityId = request.id;
      break;
    }
    case 'leave.review': {
      requireAdmin(actor);
      const request = lookup(s.leaveRequests, command.requestId);
      ensure(request.status === 'pending', 409, 'This request has already been reviewed.');
      request.status = command.decision;
      request.reviewedBy = actor.id;
      if (command.decision === 'approved')
        for (const session of s.sessions.filter((x) => request.dates.includes(x.date))) {
          session.responses[request.staffId] = {
            availability: 'unavailable',
            arrival: 'not_arrived',
            note: 'Approved leave',
            updatedAt: now(),
          };
          bump(session);
          responseToSnapshot(s, session);
        }
      entityId = request.id;
      break;
    }
    case 'invoice.save': {
      requireAdmin(actor);
      lookup(s.students, command.invoice.studentId);
      const old = s.invoices.find((i) => i.id === command.invoice.id);
      ensure(
        old
          ? isDeepStrictEqual(old.payments, command.invoice.payments)
          : command.invoice.payments.length === 0,
        422,
        'Record payments through the payment action.',
      );
      if (old)
        ensure(
          old.studentId === command.invoice.studentId,
          422,
          'An invoice cannot be moved to another student.',
        );
      const paid = old?.payments.reduce((total, p) => total + p.amountPence, 0) ?? 0;
      ensure(
        command.invoice.amountPence >= paid,
        422,
        'The invoice cannot be reduced below payments received.',
      );
      upsert(s.invoices, structuredClone(command.invoice));
      entityId = command.invoice.id;
      break;
    }
    case 'payment.record': {
      requireAdmin(actor);
      const invoice = lookup(s.invoices, command.invoiceId),
        payment = command.payment,
        old = invoice.payments.find((p) => p.id === payment.id);
      if (old) {
        ensure(
          isDeepStrictEqual(old, payment),
          409,
          'This payment reference has already been used.',
        );
        return { ok: true as const, id: invoice.id };
      }
      ensure(
        !s.invoices.some((i) => i.id !== invoice.id && i.payments.some((p) => p.id === payment.id)),
        409,
        'This payment has already been recorded.',
      );
      const outstanding =
        invoice.amountPence - invoice.payments.reduce((sum, p) => sum + p.amountPence, 0);
      ensure(payment.amountPence <= outstanding, 422, 'Payment exceeds the outstanding amount.');
      invoice.payments.push(structuredClone(payment));
      entityId = invoice.id;
      break;
    }
    case 'lesson.save': {
      ensure(
        canTeach(actor, command.lesson.groupId),
        403,
        'You can edit lessons only for your teaching groups.',
      );
      validateGroups(s, [command.lesson.groupId]);
      const old = s.lessons.find((l) => l.id === command.lesson.id);
      ensure(
        !old || canTeach(actor, old.groupId),
        403,
        'You cannot move another teacher’s lesson.',
      );
      upsert(s.lessons, structuredClone(command.lesson));
      entityId = command.lesson.id;
      break;
    }
    case 'assessment.save': {
      const assessment = command.assessment;
      ensure(canTeach(actor, assessment.groupId), 403, 'You can assess only your teaching groups.');
      const child = lookup(s.students, assessment.studentId);
      ensure(child.groupIds.includes(assessment.groupId), 422, 'Student is not in this group.');
      ensure(assessment.score <= assessment.maximum, 422, 'Score exceeds the maximum.');
      const old = s.assessments.find((x) => x.id === assessment.id);
      ensure(!old || canTeach(actor, old.groupId), 403, 'Assessment access denied.');
      upsert(s.assessments, structuredClone(assessment));
      entityId = assessment.id;
      break;
    }
    case 'announcement.save': {
      requireAdmin(actor);
      const announcement = structuredClone(command.announcement),
        old = s.announcements.find((n) => n.id === announcement.id);
      ensure(
        !old || old.status === 'draft',
        409,
        'Published announcements are immutable. Create a new update.',
      );
      validateGroups(s, announcement.audience.groupIds);
      ensure(
        announcement.audience.type !== 'groups' || announcement.audience.groupIds.length > 0,
        422,
        'Choose at least one recipient group.',
      );
      announcement.status = 'draft';
      announcement.acknowledgedBy = [];
      delete announcement.publishedAt;
      upsert(s.announcements, announcement);
      entityId = announcement.id;
      break;
    }
    case 'announcement.publish': {
      requireAdmin(actor);
      const announcement = lookup(s.announcements, command.announcementId);
      ensure(
        announcement.category === 'service',
        422,
        'Marketing requires recorded consent; use a service update for operational notices.',
      );
      if (announcement.status === 'published') return { ok: true as const, id: announcement.id };
      announcement.status = 'published';
      announcement.publishedAt = now();
      const emails = new Set<string>();
      for (const recipient of s.accounts.filter(
        (a) => a.active && matchesAudience(s, actorFor(s, a), announcement),
      ))
        for (const channel of announcement.channels) {
          const address = recipient.email.trim().toLowerCase();
          if (channel === 'email') {
            if (emails.has(address)) continue;
            emails.add(address);
          }
          queueDelivery(
            s,
            recipient,
            channel,
            announcement.title,
            announcement.body,
            `announcement:${announcement.id}:${channel}:${channel === 'email' ? address : recipient.id}`,
            demo,
            announcement.id,
          );
        }
      entityId = announcement.id;
      break;
    }
    case 'announcement.acknowledge': {
      const announcement = lookup(s.announcements, command.announcementId);
      ensure(
        announcement.status === 'published' && matchesAudience(s, actor, announcement),
        403,
        'Announcement access denied.',
      );
      ensure(
        announcement.requiresAcknowledgement,
        422,
        'This announcement does not require acknowledgement.',
      );
      if (!announcement.acknowledgedBy.includes(actor.id))
        announcement.acknowledgedBy.push(actor.id);
      entityId = announcement.id;
      break;
    }
    case 'thread.create': {
      const thread = structuredClone(command.thread);
      ensure(!s.threads.some((t) => t.id === thread.id), 409, 'Conversation already exists.');
      ensure(thread.messages.length === 0, 422, 'Create the conversation before sending messages.');
      const contacts = new Set(allowedContacts(s, actor).map((a) => a.id));
      ensure(
        thread.participantIds.length >= 2 &&
          thread.participantIds.includes(actor.id) &&
          thread.participantIds.every((id) => contacts.has(id)),
        403,
        'Choose permitted participants and include yourself.',
      );
      if (actor.roles.includes('parent') && !isAdmin(actor) && !actor.roles.includes('teacher'))
        ensure(
          thread.participantIds
            .filter((id) => id !== actor.id)
            .every((id) =>
              s.accounts
                .find((a) => a.id === id)
                ?.roles.some((r) => r === 'teacher' || r === 'admin'),
            ),
          403,
          'Parents can contact their teachers and administration.',
        );
      s.threads.push(thread);
      entityId = thread.id;
      break;
    }
    case 'message.send': {
      const thread = lookup(s.threads, command.threadId);
      ensure(thread.participantIds.includes(actor.id), 403, 'Conversation access denied.');
      thread.messages.push({
        id: randomUUID(),
        authorId: actor.id,
        body: command.body,
        createdAt: now(),
      });
      entityId = thread.id;
      break;
    }
    case 'page.save': {
      ensure(
        !['app', 'v1', 'health', 'webhooks', 'assets'].includes(command.page.slug),
        422,
        'This page address is reserved. Choose another address.',
      );
      requireAdmin(actor);
      ensure(
        !s.pages.some((p) => p.slug === command.page.slug && p.id !== command.page.id),
        409,
        'This public page address is already in use.',
      );
      upsert(s.pages, structuredClone(command.page));
      entityId = command.page.id;
      break;
    }
    case 'settings.save': {
      requireAdmin(actor);
      ensure(
        command.settings.endTime > command.settings.startTime,
        422,
        'End time must follow start time.',
      );
      ensure(
        command.settings.reminderDaysBefore < command.settings.confirmationDaysBefore,
        422,
        'Reminders must follow the first confirmation request.',
      );
      s.settings = structuredClone(command.settings);
      entityId = 'settings';
      break;
    }
    case 'device.register': {
      const old = s.devices.find((d) => d.token === command.token);
      ensure(
        !old || old.accountId === actor.id,
        409,
        'This device is registered to another account. Sign out there first.',
      );
      if (!old)
        s.devices.push({ token: command.token, accountId: actor.id, platform: command.platform });
      else old.platform = command.platform;
      entityId = 'device';
      break;
    }
    case 'device.unregister': {
      s.devices = s.devices.filter((d) => !(d.token === command.token && d.accountId === actor.id));
      entityId = 'device';
      break;
    }
    default:
      ensure(false, 400, 'Unknown command.');
  }
  s.audit.push({ id: eventId, actorId: actor.id, action: type, entityId, createdAt: now() });
  return { ok: true as const, id: entityId };
}
