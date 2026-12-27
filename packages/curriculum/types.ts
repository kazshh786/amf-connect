export type CurriculumBand = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type CurriculumLinkStatus = 'user-provided' | 'verified-listed' | 'unavailable';

export interface CurriculumModule {
  id: number;
  title: string;
  description: string;
  overviewUrl: string;
}

export interface CurriculumLessonSource {
  id: string;
  code: string;
  band: CurriculumBand;
  moduleNumber: number;
  lessonNumber: number;
  title: string;
  variant?: 'boys' | 'girls';
  sourceLine: number;
  lessonUrl?: string;
  resourceUrl?: string;
}

export interface CurriculumLesson extends CurriculumLessonSource {
  moduleUrl?: string;
  linkStatus: {
    module: CurriculumLinkStatus;
    lesson: CurriculumLinkStatus;
    resource: CurriculumLinkStatus;
  };
}

export interface CurriculumGap {
  band: CurriculumBand;
  moduleNumber: number;
  lessonNumber?: number;
  message: string;
}
