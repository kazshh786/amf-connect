import { z } from 'zod';
import { planCommandSchemas } from './plan-validation.js';
const id = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9_\-/.]+$/);
const text = z.string().trim().max(16000);
const short = z.string().trim().min(1).max(180);
export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(v + 'T12:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'Invalid calendar date');
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const ids = z
  .array(id)
  .max(1000)
  .refine((v) => new Set(v).size === v.length, 'Duplicate identifiers');
export const responseSchema = z
  .object({
    availability: z.enum(['pending', 'confirmed', 'tentative', 'unavailable', 'available']),
    arrival: z.enum(['not_arrived', 'checked_in', 'late', 'checked_out', 'no_show']),
    eta: time.optional(),
    note: text.optional(),
    updatedAt: z.string().optional(),
  })
  .strict();
export const sessionSchema = z
  .object({
    id,
    date,
    title: short,
    status: z.enum(['draft', 'published', 'completed', 'cancelled']),
    version: z.number().int().nonnegative(),
    items: z
      .array(
        z
          .object({
            id,
            title: short,
            kind: short,
            start: time,
            end: time,
            location: text.max(200),
            visibility: z.enum(['all', 'staff', 'parents', 'groups']),
            groupIds: ids,
            instructions: text,
            slots: z
              .array(
                z
                  .object({ id, role: short, groupId: id.optional(), staffId: id.optional() })
                  .strict(),
              )
              .max(100),
          })
          .strict(),
      )
      .max(100),
    responses: z.record(z.string(), responseSchema),
    tasks: z
      .array(
        z
          .object({
            id,
            title: short,
            done: z.boolean(),
            ownerId: id.optional(),
            critical: z.boolean(),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();
export const staffSchema = z
  .object({
    id,
    userId: id,
    name: short,
    email: z.string().email().max(254),
    phone: text.max(80).optional(),
    active: z.boolean(),
    approvedRoles: ids,
    approvedGroups: ids,
    safeguardingCleared: z.boolean(),
    clearanceExpires: date.optional(),
  })
  .strict();
export const studentSchema = z
  .object({
    id,
    name: short,
    dateOfBirth: date.optional(),
    guardianIds: ids,
    groupIds: ids,
    active: z.boolean(),
    emergencyContact: text.max(500).optional(),
  })
  .strict();
const paymentSchema = z
  .object({
    id,
    amountPence: z.number().int().positive().max(100000000),
    method: z.enum(['cash', 'bank', 'card']),
    reference: text.max(180),
    date,
  })
  .strict();
export const invoiceSchema = z
  .object({
    id,
    studentId: id,
    description: short,
    amountPence: z.number().int().positive().max(100000000),
    dueDate: date,
    payments: z.array(paymentSchema).max(1000),
  })
  .strict();
export const attendanceSchema = z
  .object({
    id,
    sessionId: id,
    groupId: id,
    studentId: id,
    status: z.enum(['present', 'absent', 'late', 'excused']),
    note: text.max(1000),
    recordedBy: z.string(),
  })
  .strict();
export const leaveSchema = z
  .object({
    id,
    staffId: id,
    dates: z.array(date).min(1).max(100),
    reason: text.max(2000),
    status: z.enum(['pending', 'approved', 'declined']),
    reviewedBy: id.optional(),
  })
  .strict();
export const lessonSchema = z
  .object({
    id,
    groupId: id,
    title: short,
    content: text,
    homework: text,
    dueDate: date.optional(),
    published: z.boolean(),
  })
  .strict();
export const assessmentSchema = z
  .object({
    id,
    studentId: id,
    groupId: id,
    title: short,
    score: z.number().nonnegative(),
    maximum: z.number().positive().max(10000),
    feedback: text,
    date,
  })
  .strict();
export const announcementSchema = z
  .object({
    id,
    title: short,
    body: text.min(1),
    audience: z
      .object({ type: z.enum(['parents', 'staff', 'everyone', 'groups']), groupIds: ids })
      .strict(),
    channels: z
      .array(z.enum(['email', 'push', 'inapp']))
      .min(1)
      .max(3)
      .refine((v) => new Set(v).size === v.length),
    requiresAcknowledgement: z.boolean(),
    category: z.enum(['service', 'marketing']),
    status: z.enum(['draft', 'published']),
    publishedAt: z.string().optional(),
    acknowledgedBy: ids,
  })
  .strict();
export const threadSchema = z
  .object({
    id,
    title: short,
    participantIds: ids,
    messages: z
      .array(z.object({ id, authorId: id, body: text.min(1), createdAt: z.string() }).strict())
      .max(1000),
  })
  .strict();
export const pageSchema = z
  .object({
    id,
    slug: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]*$/)
      .max(80),
    title: short,
    body: text,
    published: z.boolean(),
  })
  .strict();
export const settingsSchema = z
  .object({
    name: short,
    timezone: z.literal('Europe/London'),
    confirmationDaysBefore: z.number().int().min(1).max(14),
    reminderDaysBefore: z.number().int().min(0).max(7),
    startTime: time,
    endTime: time,
    contactEmail: z.string().email(),
  })
  .strict();
export const commandSchema = z.discriminatedUnion('type', [
  ...planCommandSchemas,
  z
    .object({
      type: z.literal('session.save'),
      session: sessionSchema,
      expectedVersion: z.number().int().positive().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.publish'),
      sessionId: id,
      expectedVersion: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.cancel'),
      sessionId: id,
      expectedVersion: z.number().int().positive(),
      reason: text.min(1).max(1000),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.delete'),
      sessionId: id,
      expectedVersion: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      type: z.literal('response.save'),
      sessionId: id,
      staffId: id,
      response: responseSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('cover.assign'),
      sessionId: id,
      itemId: id,
      slotId: id,
      staffId: id,
      expectedVersion: z.number().int().positive(),
      target: z.enum(['working', 'published']).optional(),
    })
    .strict(),
  z
    .object({ type: z.literal('task.toggle'), sessionId: id, taskId: id, done: z.boolean() })
    .strict(),
  z.object({ type: z.literal('student.save'), student: studentSchema }).strict(),
  z.object({ type: z.literal('staff.save'), staff: staffSchema }).strict(),
  z
    .object({
      type: z.literal('absence.report'),
      studentId: id,
      sessionId: id,
      note: text.max(1000),
    })
    .strict(),
  z
    .object({
      type: z.literal('attendance.save'),
      records: z.array(attendanceSchema).min(1).max(500),
    })
    .strict(),
  z.object({ type: z.literal('leave.save'), request: leaveSchema }).strict(),
  z
    .object({
      type: z.literal('leave.review'),
      requestId: id,
      decision: z.enum(['approved', 'declined']),
    })
    .strict(),
  z.object({ type: z.literal('invoice.save'), invoice: invoiceSchema }).strict(),
  z.object({ type: z.literal('payment.record'), invoiceId: id, payment: paymentSchema }).strict(),
  z.object({ type: z.literal('lesson.save'), lesson: lessonSchema }).strict(),
  z.object({ type: z.literal('assessment.save'), assessment: assessmentSchema }).strict(),
  z.object({ type: z.literal('announcement.save'), announcement: announcementSchema }).strict(),
  z.object({ type: z.literal('announcement.publish'), announcementId: id }).strict(),
  z.object({ type: z.literal('announcement.acknowledge'), announcementId: id }).strict(),
  z.object({ type: z.literal('thread.create'), thread: threadSchema }).strict(),
  z.object({ type: z.literal('message.send'), threadId: id, body: text.min(1) }).strict(),
  z.object({ type: z.literal('page.save'), page: pageSchema }).strict(),
  z.object({ type: z.literal('settings.save'), settings: settingsSchema }).strict(),
  z
    .object({
      type: z.literal('device.register'),
      token: z
        .string()
        .min(10)
        .max(300)
        .regex(/^(ExponentPushToken|ExpoPushToken)\[[a-zA-Z0-9_-]+\]$/),
      platform: z.enum(['ios', 'android']),
    })
    .strict(),
  z.object({ type: z.literal('device.unregister'), token: z.string().min(10).max(300) }).strict(),
]);
