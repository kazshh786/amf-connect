import { randomUUID } from 'node:crypto';
import type { Store } from '../../../apps/api/src/store.js';
import type { State, Account } from '../../../apps/api/src/types.js';
import { actorFor, matchesAudience } from '../../../apps/api/src/access.js';
import { evaluateCoverage } from '../../domain/sunday.mjs';
const londonParts = (at: Date) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
export function londonDate(at: Date) {
  const p = londonParts(at);
  return `${p.year}-${p.month}-${p.day}`;
}
export function daysUntil(date: string, at: Date) {
  return Math.round(
    (Date.parse(date + 'T12:00:00Z') - Date.parse(londonDate(at) + 'T12:00:00Z')) / 86400000,
  );
}
export function queueServiceUpdate(
  s: State,
  account: Account,
  key: string,
  title: string,
  body: string,
  at: Date,
  demo: boolean,
) {
  if (!account.active) return 0;
  const idKey = `automation/${key}/${account.id}`;
  if (s.outbox.some((r) => r.dedupeKey === idKey)) return 0;
  const id = randomUUID(),
    stamp = at.toISOString();
  s.outbox.push({
    id,
    recipientId: account.id,
    channel: 'email',
    subject: title,
    body,
    dedupeKey: idKey,
    status: demo ? 'preview' : 'queued',
    attempts: 0,
    availableAt: stamp,
    createdAt: stamp,
    recipientAddress: account.email.trim().toLowerCase(),
  } as State['outbox'][number]);
  s.deliveries.push({
    id,
    recipientId: account.id,
    channel: 'email',
    status: demo ? 'preview' : 'queued',
    attempts: 0,
    createdAt: stamp,
  });
  return 1;
}
export async function runAutomations(store: Store, at = new Date(), demo = false) {
  let queued = 0;
  const date = londonDate(at),
    parts = londonParts(at),
    minuteOfDay = Number(parts.hour) * 60 + Number(parts.minute);
  await store.mutate((s) => {
    const admins = s.accounts.filter((a) => a.active && a.roles.includes('admin') && a.allClasses);
    for (const session of s.publishedSessions.filter((x) => x.status === 'published')) {
      const days = daysUntil(session.date, at);
      if (days < 0) continue;
      const firstStart = session.items.map((i) => i.start).sort()[0] || s.settings.startTime;
      const [firstHour, firstMinute] = firstStart.split(':').map(Number);
      const firstMinuteOfDay = firstHour! * 60 + firstMinute!;
      const reminderTimeReached =
        days > 0
          ? minuteOfDay >= 18 * 60
          : minuteOfDay >= Math.max(0, firstMinuteOfDay - 60) && minuteOfDay < firstMinuteOfDay;
      const staffIds = [
        ...new Set(
          session.items.flatMap((i) =>
            i.slots.map((slot) => slot.staffId).filter((id): id is string => Boolean(id)),
          ),
        ),
      ];
      for (const staffId of staffIds) {
        const person = s.staff.find((p) => p.id === staffId && p.active),
          account = s.accounts.find((a) => a.id === person?.userId);
        if (!account) continue;
        const response = session.responses[staffId];
        if (['confirmed', 'unavailable'].includes(response?.availability ?? '')) continue;
        if (
          days > 0 &&
          days <= s.settings.confirmationDaysBefore &&
          days > s.settings.reminderDaysBefore &&
          reminderTimeReached
        )
          queued += queueServiceUpdate(
            s,
            account,
            `confirm/${session.id}`,
            `Confirm your Madrassa attendance · ${session.date}`,
            'Please open AMF Connect and confirm your availability for the upcoming Sunday. Your reply helps management identify cover early.',
            at,
            demo,
          );
        if (days <= s.settings.reminderDaysBefore && reminderTimeReached)
          queued += queueServiceUpdate(
            s,
            account,
            `reminder/${session.id}`,
            `Attendance confirmation still needed · ${session.date}`,
            'Your availability is still unconfirmed. Please update it in AMF Connect, even if you are not sure yet.',
            at,
            demo,
          );
      }
      if (days === 1 && minuteOfDay >= 18 * 60) {
        const coverage = evaluateCoverage(session, s.staff),
          critical = session.tasks.filter((t) => t.critical && !t.done).length;
        const title =
          coverage.ready && !critical
            ? 'Sunday staffing and preparation complete'
            : 'Sunday readiness needs attention';
        const body = `${session.title} · ${session.date}\n${coverage.covered} of ${coverage.required} staffing slots confirmed.\n${coverage.gaps.length} staffing gaps and ${critical} critical tasks remain.\nReview the live operations board before opening.`;
        for (const account of admins)
          queued += queueServiceUpdate(
            s,
            account,
            `readiness/${session.id}`,
            title,
            body,
            at,
            demo,
          );
      }
      if (days === 0) {
        const first = session.items.map((i) => i.start).sort()[0];
        if (first) {
          const [hour, minute] = first.split(':').map(Number);
          if (minuteOfDay >= hour! * 60 + minute! + 10) {
            const missing = staffIds.filter(
              (id) => !['checked_in', 'checked_out'].includes(session.responses[id]?.arrival ?? ''),
            );
            if (missing.length)
              for (const account of admins)
                queued += queueServiceUpdate(
                  s,
                  account,
                  `arrivals/${session.id}`,
                  'Staff arrivals need checking',
                  `${missing.length} assigned staff have not checked in. Open Sunday operations to review arrivals and arrange cover if needed.`,
                  at,
                  demo,
                );
          }
        }
      }
    }
    for (const notice of s.announcements.filter(
      (n) =>
        n.status === 'published' &&
        n.requiresAcknowledgement &&
        n.publishedAt &&
        at.getTime() - Date.parse(n.publishedAt) > 48 * 60 * 60 * 1000 &&
        n.category === 'service',
    )) {
      for (const account of s.accounts.filter(
        (a) =>
          a.active &&
          !notice.acknowledgedBy.includes(a.id) &&
          matchesAudience(s, actorFor(s, a), notice),
      ))
        queued += queueServiceUpdate(
          s,
          account,
          `ack/${notice.id}`,
          'Please acknowledge your Madrassa notice',
          'An important notice in AMF Connect is awaiting your acknowledgement. Sign in to read it and confirm you have seen it.',
          at,
          demo,
        );
    }
    const week = Math.floor(Date.parse(date + 'T12:00:00Z') / (7 * 86400000));
    for (const invoice of s.invoices.filter(
      (i) =>
        i.dueDate < date && i.amountPence > i.payments.reduce((sum, p) => sum + p.amountPence, 0),
    )) {
      const child = s.students.find((c) => c.id === invoice.studentId && c.active);
      if (!child) continue;
      for (const account of s.accounts.filter((a) => a.active && child.guardianIds.includes(a.id)))
        queued += queueServiceUpdate(
          s,
          account,
          `fee/${invoice.id}/${week}`,
          'Your Madrassa fees',
          'There is an outstanding fee on your family account. Please open Payments in AMF Connect to see the balance and payment details.',
          at,
          demo,
        );
    }
    if (queued)
      s.audit.push({
        id: randomUUID(),
        actorId: 'automation',
        action: 'automation.queued',
        entityId: date,
        createdAt: at.toISOString(),
      });
  });
  return { queued, date, demo };
}
