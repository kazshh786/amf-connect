import { RAW_LESSONS } from './lessons';
import { COURSE_URLS, BAND_URLS as VERIFIED_BAND_URLS, PROVENANCE } from './links';
import { MODULE_DATA } from './modules';
import type { CurriculumBand, CurriculumGap, CurriculumLesson, CurriculumModule } from './types.js';

export type {
  CurriculumBand,
  CurriculumGap,
  CurriculumLesson,
  CurriculumLinkStatus,
  CurriculumModule,
} from './types.js';

export const CURRICULUM_BANDS = Object.freeze(['A', 'B', 'C', 'D', 'E', 'F'] as const);
export const MODULES: readonly CurriculumModule[] = Object.freeze(
  MODULE_DATA.map((module) => Object.freeze(module)),
);
export const BAND_COURSES: Readonly<Record<CurriculumBand, Readonly<Record<number, string>>>> =
  Object.freeze(
    Object.fromEntries(
      Object.entries(COURSE_URLS).map(([band, courses]) => [band, Object.freeze(courses)]),
    ) as Record<CurriculumBand, Readonly<Record<number, string>>>,
  );
export const BAND_URLS: Readonly<Record<CurriculumBand, string>> =
  Object.freeze(VERIFIED_BAND_URLS);
export const CATALOGUE_PROVENANCE = Object.freeze(PROVENANCE);

export const LESSONS: readonly CurriculumLesson[] = Object.freeze(
  RAW_LESSONS.map((source) => {
    const moduleUrl = BAND_COURSES[source.band][source.moduleNumber];
    return Object.freeze({
      ...source,
      moduleUrl,
      linkStatus: Object.freeze({
        module: moduleUrl ? 'verified-listed' : 'unavailable',
        lesson: source.lessonUrl ? 'verified-listed' : 'unavailable',
        resource: source.resourceUrl ? 'verified-listed' : 'unavailable',
      } as const),
    });
  }),
);

export const CATALOGUE_GAPS: readonly CurriculumGap[] = Object.freeze([
  Object.freeze({
    band: 'C' as const,
    moduleNumber: 7,
    message: 'Band C Module 7 is not included in the supplied lesson list.',
  }),
  Object.freeze({
    band: 'C' as const,
    moduleNumber: 6,
    lessonNumber: 6,
    message: 'Lesson 6C-06 is not included in the supplied lesson list.',
  }),
  Object.freeze({
    band: 'E' as const,
    moduleNumber: 5,
    lessonNumber: 5,
    message: 'Lesson 5E-05 is not included in the supplied lesson list.',
  }),
]);

const lessonIndex = new Map(LESSONS.map((lesson) => [lesson.id, lesson]));

/** A1/A2 share a catalogue, but their plans and progress are stored separately. */
export function bandForGroup(groupId: string): CurriculumBand | undefined {
  return /^islamic-studies\/([A-F])[12]$/.exec(groupId)?.[1] as CurriculumBand | undefined;
}

export function lessonsForGroup(groupId: string): readonly CurriculumLesson[] {
  const band = bandForGroup(groupId);
  return band ? LESSONS.filter((lesson) => lesson.band === band) : [];
}

export function lessonById(id: string): CurriculumLesson | undefined {
  return lessonIndex.get(id);
}
