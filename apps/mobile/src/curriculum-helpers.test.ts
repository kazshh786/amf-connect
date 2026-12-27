import test from 'node:test';
import assert from 'node:assert/strict';
import {
  completedTopics,
  completionDateForPlan,
  safeResourceName,
  sameResourceContext,
  resourceMimeType,
  yearPreview,
} from './curriculum-helpers';
import type { LessonPlan } from '../../../packages/contracts/src/index';

test('annual planning preserves Sunday dates across BST, skips holidays and alternates periods', () => {
  assert.deepEqual(
    yearPreview({
      academicYear: '2026-2027',
      firstSunday: '2027-03-21',
      periods: [2, 1],
      excludedDates: ['2027-03-28'],
      lessonIds: ['a', 'b', 'c', 'd', 'e'],
    }),
    [
      { lessonId: 'a', date: '2027-03-21', period: 1 },
      { lessonId: 'b', date: '2027-03-21', period: 2 },
      { lessonId: 'c', date: '2027-04-04', period: 1 },
      { lessonId: 'd', date: '2027-04-04', period: 2 },
      { lessonId: 'e', date: '2027-04-11', period: 1 },
    ],
  );
});
test('annual planning rejects invalid dates, overflow, duplicates and empty period patterns', () => {
  const base = {
    academicYear: '2026-2027',
    firstSunday: '2027-08-29',
    periods: [1],
    excludedDates: [],
    lessonIds: ['a'],
  };
  assert.throws(() => yearPreview({ ...base, lessonIds: ['a', 'b'] }), /do not fit/);
  assert.throws(() => yearPreview({ ...base, firstSunday: '2027-08-30' }), /Sunday/);
  assert.throws(() => yearPreview({ ...base, excludedDates: ['2027-02-30'] }), /Holiday/);
  assert.throws(() => yearPreview({ ...base, lessonIds: ['a', 'a'] }), /different/);
  assert.throws(() => yearPreview({ ...base, periods: [] }), /period/);
});
test('repeated teaching does not inflate progress or cross class and academic-year boundaries', () => {
  const plans = [
    {
      groupId: 'islamic-studies/A1',
      academicYear: '2026-2027',
      curriculumLessonId: 'topic',
      status: 'taught',
    },
    {
      groupId: 'islamic-studies/A1',
      academicYear: '2026-2027',
      curriculumLessonId: 'topic',
      status: 'taught',
    },
    {
      groupId: 'islamic-studies/A2',
      academicYear: '2026-2027',
      curriculumLessonId: 'other',
      status: 'taught',
    },
    {
      groupId: 'islamic-studies/A1',
      academicYear: '2025-2026',
      curriculumLessonId: 'old',
      status: 'taught',
    },
    {
      groupId: 'islamic-studies/A1',
      academicYear: '2026-2027',
      curriculumLessonId: 'future',
      status: 'planned',
    },
  ] as LessonPlan[];
  assert.deepEqual([...completedTopics(plans, 'islamic-studies/A1', '2026-2027')], ['topic']);
});
test('file requests cannot follow a changed account, workspace, plan or version', () => {
  const context = { accountId: 'one', role: 'teacher', planId: 'plan-a', version: 3 };
  assert.equal(sameResourceContext(context, { ...context }), true);
  for (const patch of [
    { accountId: 'two' },
    { role: 'parent' },
    { planId: 'plan-b' },
    { version: 4 },
  ])
    assert.equal(sameResourceContext(context, { ...context, ...patch }), false);
  assert.equal(sameResourceContext(context, null), false);
  assert.equal(safeResourceName('../notes\u202efile.pdf'), '_notes_file.pdf');
});

test('native document-provider MIME labels normalize supported formats before server byte validation', () => {
  assert.equal(
    resourceMimeType('Teaching.DOCX', 'application/zip'),
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  assert.equal(resourceMimeType('class.jpg', 'image/jpg'), 'image/jpeg');
  assert.equal(resourceMimeType('notes.pdf'), 'application/pdf');
  assert.equal(
    resourceMimeType('unsupported.exe', 'application/octet-stream'),
    'application/octet-stream',
  );
});

test('completion defaults never suggest future teaching or a date outside a historical academic year', () => {
  assert.equal(
    completionDateForPlan({ academicYear: '2026-2027', plannedDate: '2027-02-14' }, '2027-02-14'),
    '2027-02-14',
  );
  assert.equal(
    completionDateForPlan({ academicYear: '2026-2027', plannedDate: '2027-02-21' }, '2027-02-14'),
    '',
  );
  assert.equal(
    completionDateForPlan({ academicYear: '2025-2026', plannedDate: '2026-03-08' }, '2027-02-14'),
    '2026-03-08',
  );
  assert.equal(completionDateForPlan({ academicYear: '2025-2026' }, '2027-02-14'), '');
});
