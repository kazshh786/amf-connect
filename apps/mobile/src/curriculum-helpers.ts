import {
  academicYearForDate,
  type LessonPlan,
  type LessonPlanInput,
} from '../../../packages/contracts/src/index';
import { isSundayDate } from './selectors';

export const MAX_RESOURCE_BYTES = 8 * 1024 * 1024;
const RESOURCE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  txt: 'text/plain',
  csv: 'text/csv',
};
/** Document providers vary; the API separately validates the actual file bytes. */
export function resourceMimeType(name: string, reported?: string): string {
  return RESOURCE_TYPES[name.split('.').at(-1)?.toLowerCase() ?? ''] ?? reported ?? '';
}
export function completionDateForPlan(
  plan: Pick<LessonPlan, 'academicYear' | 'plannedDate'>,
  today: string,
): string {
  if (plan.plannedDate && plan.plannedDate > today) return '';
  if (academicYearForDate(today) === plan.academicYear) return today;
  return plan.plannedDate && plan.plannedDate <= today ? plan.plannedDate : '';
}
export interface ResourceContext {
  accountId: string;
  role: string;
  planId: string;
  version: number;
}
export function sameResourceContext(a: ResourceContext, b: ResourceContext | null): boolean {
  return (
    !!b &&
    b.role !== 'parent' &&
    a.accountId === b.accountId &&
    a.role === b.role &&
    a.planId === b.planId &&
    a.version === b.version
  );
}
export function safeResourceName(name: string): string {
  return (
    name
      .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069/\\]/g, '_')
      .replace(/^\.+/, '')
      .trim()
      .slice(0, 150) || 'lesson-resource'
  );
}
export function planInput(plan: LessonPlan): LessonPlanInput {
  const {
    id,
    groupId,
    academicYear,
    curriculumLessonId,
    title,
    plannedDate,
    period,
    sessionId,
    itemId,
    objectives,
    activities,
    preparation,
    coverNotes,
    links,
  } = plan;
  return {
    id,
    groupId,
    academicYear,
    curriculumLessonId,
    title,
    plannedDate,
    period,
    sessionId,
    itemId,
    objectives,
    activities,
    preparation,
    coverNotes,
    links: links.map((link) => ({ ...link })),
  };
}
export function completedTopics(
  plans: readonly LessonPlan[],
  groupId: string,
  year: string,
): Set<string> {
  return new Set(
    plans
      .filter(
        (plan) =>
          plan.groupId === groupId &&
          plan.academicYear === year &&
          plan.status === 'taught' &&
          plan.curriculumLessonId,
      )
      .map((plan) => plan.curriculumLessonId!),
  );
}
export function yearPreview(options: {
  academicYear: string;
  firstSunday: string;
  periods: number[];
  excludedDates: string[];
  lessonIds: string[];
}): { lessonId: string; date: string; period: number }[] {
  const { academicYear, firstSunday, lessonIds } = options;
  if (
    !/^\d{4}-\d{4}$/.test(academicYear) ||
    Number(academicYear.slice(5)) !== Number(academicYear.slice(0, 4)) + 1
  )
    throw new Error('Enter an academic year such as 2026-2027.');
  if (!isSundayDate(firstSunday) || academicYearForDate(firstSunday) !== academicYear)
    throw new Error('Choose a first Sunday within this academic year.');
  const periods = [...new Set(options.periods)].sort((a, b) => a - b);
  if (
    !periods.length ||
    periods.some((period) => !Number.isInteger(period) || period < 1 || period > 8)
  )
    throw new Error('Select at least one teaching period.');
  if (
    options.excludedDates.some(
      (date) => !isSundayDate(date) || academicYearForDate(date) !== academicYear,
    )
  )
    throw new Error('Holiday dates must be Sundays within this academic year.');
  if (!lessonIds.length || lessonIds.length > 120 || new Set(lessonIds).size !== lessonIds.length)
    throw new Error('Select between 1 and 120 different topics.');
  const excluded = new Set(options.excludedDates);
  const preview: { lessonId: string; date: string; period: number }[] = [];
  const date = new Date(`${firstSunday}T12:00:00Z`);
  while (preview.length < lessonIds.length) {
    const value = date.toISOString().slice(0, 10);
    if (academicYearForDate(value) !== academicYear)
      throw new Error(
        'These topics do not fit before the end of the academic year. Start earlier, select fewer topics or use more periods.',
      );
    if (!excluded.has(value))
      for (const period of periods) {
        if (preview.length === lessonIds.length) break;
        preview.push({ lessonId: lessonIds[preview.length], date: value, period });
      }
    date.setUTCDate(date.getUTCDate() + 7);
  }
  return preview;
}
