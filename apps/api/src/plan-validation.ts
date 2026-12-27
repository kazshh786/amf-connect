import { z } from 'zod';
const id = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9_\-/.]+$/);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(value + 'T12:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'Choose a valid calendar date.');
export const MAX_PLAN_FILE_BYTES = 8 * 1024 * 1024;
export const DEFAULT_PLAN_FILE_QUOTA = 128 * 1024 * 1024;
export const MAX_PLAN_FILE_QUOTA = 128 * 1024 * 1024;
export const planLinkSchema = z
  .object({
    id,
    title: z.string().trim().min(1).max(180),
    url: z
      .string()
      .trim()
      .max(2048)
      .refine((value) => {
        try {
          const url = new URL(value);
          return (
            ['https:', 'http:'].includes(url.protocol) &&
            !url.username &&
            !url.password &&
            !/[\u0000-\u0020\u007f]/.test(value)
          );
        } catch {
          return false;
        }
      }, 'Use a complete http or https link without embedded credentials.'),
  })
  .strict();
export const lessonPlanInputSchema = z
  .object({
    id,
    groupId: id,
    academicYear: z
      .string()
      .regex(/^\d{4}-\d{4}$/)
      .refine((value) => {
        const [start, end] = value.split('-').map(Number);
        return start >= 2000 && start <= 2100 && end === start + 1;
      }, 'Use a September–August academic year, for example 2026-2027.'),
    curriculumLessonId: id.optional(),
    title: z.string().trim().min(1).max(180),
    plannedDate: day.optional(),
    period: z.number().int().min(1).max(8),
    sessionId: id.optional(),
    itemId: id.optional(),
    objectives: z.string().trim().max(6000),
    activities: z.string().trim().max(16000),
    preparation: z.string().trim().max(6000),
    coverNotes: z.string().trim().max(8000),
    links: z
      .array(planLinkSchema)
      .max(20)
      .refine(
        (links) => new Set(links.map((link) => link.id)).size === links.length,
        'Link identifiers must be unique.',
      ),
  })
  .strict();
const savePlanSchema = z
  .object({
    plan: lessonPlanInputSchema,
    expectedVersion: z.number().int().nonnegative().optional(),
  })
  .strict();
export const planCommandSchemas = [
  savePlanSchema.extend({ type: z.literal('plan.save') }).strict(),
  z
    .object({ type: z.literal('plan.bulkSave'), plans: z.array(savePlanSchema).min(1).max(120) })
    .strict(),
  z
    .object({
      type: z.literal('plan.complete'),
      planId: id,
      expectedVersion: z.number().int().positive(),
      taughtDate: day,
      notes: z.string().trim().max(4000),
    })
    .strict(),
  z
    .object({
      type: z.literal('plan.reopen'),
      planId: id,
      expectedVersion: z.number().int().positive(),
      reason: z.string().trim().min(1).max(1000),
    })
    .strict(),
  z
    .object({
      type: z.literal('plan.delete'),
      planId: id,
      expectedVersion: z.number().int().positive(),
    })
    .strict(),
] as const;
export const planUploadSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(180)
      .refine(
        (value) =>
          !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069/\\]/.test(value) && !/^\./.test(value),
        'Use a plain filename without paths or control characters.',
      ),
    mimeType: z.string().trim().max(200),
    dataBase64: z
      .string()
      .min(4)
      .max(Math.ceil(MAX_PLAN_FILE_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export const removePlanFileSchema = z
  .object({ expectedVersion: z.number().int().positive() })
  .strict();
