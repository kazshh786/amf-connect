import test from 'node:test';
import assert from 'node:assert/strict';
import type { TutorialGuide } from '../apps/web/src/onboarding-content';
import {
  emptyTutorialProgress,
  parseTutorialProgress,
  serializeTutorialProgress,
  tutorialStorageKey,
  type TutorialProgress,
} from '../apps/web/src/onboarding-progress';

const guides: TutorialGuide[] = [
  {
    id: 'teacher-welcome',
    role: 'teacher',
    title: 'Teacher introduction',
    description: 'Find your way around.',
    category: 'Getting started',
    minutes: 2,
    keywords: ['welcome'],
    steps: [
      { id: 'welcome', title: 'Your workspace', body: 'Read your overview.', view: 'Overview' },
      { id: 'calendar', title: 'Your Sunday', body: 'Browse your lessons.', view: 'My timetable' },
    ],
  },
  {
    id: 'teacher-registers',
    role: 'teacher',
    title: 'Registers',
    description: 'Record a register.',
    category: 'Sundays',
    minutes: 3,
    keywords: ['attendance'],
    steps: [
      {
        id: 'choose-class',
        title: 'Choose a class',
        body: 'Use the class selector.',
        view: 'Registers',
      },
    ],
  },
];

test('tutorial storage distinguishes account, active role and content version', () => {
  const keys = [
    tutorialStorageKey('account-one', 'teacher', 1),
    tutorialStorageKey('account-two', 'teacher', 1),
    tutorialStorageKey('account-one', 'admin', 1),
    tutorialStorageKey('account-one', 'parent', 1),
    tutorialStorageKey('account-one', 'teacher', 2),
    tutorialStorageKey('account-one:teacher', 'teacher', 1),
  ];
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(keys[0], 'amf:tutorial:v1:account-one:teacher');
  assert.match(keys.at(-1)!, /account-one%3Ateacher/);
});

test('missing, malformed, oversized and old-version tutorial data starts cleanly', () => {
  for (const raw of [
    null,
    '',
    '{',
    'null',
    '[]',
    'true',
    '42',
    'x'.repeat(64_001),
    JSON.stringify({ version: 0, welcomeDismissed: true }),
  ]) {
    assert.deepEqual(parseTutorialProgress(raw, guides, 1), emptyTutorialProgress(1));
  }
});

test('resume only restores a known step and completed guides are role-scoped and deduplicated', () => {
  const result = parseTutorialProgress(
    JSON.stringify({
      version: 1,
      welcomeDismissed: true,
      completed: [
        'teacher-registers',
        'admin-accounts',
        'teacher-welcome',
        'teacher-welcome',
        7,
        null,
      ],
      resume: { guideId: 'teacher-welcome', stepId: 'calendar' },
    }),
    guides,
    1,
  );
  assert.deepEqual(result, {
    version: 1,
    welcomeDismissed: true,
    completed: ['teacher-welcome', 'teacher-registers'],
    resume: { guideId: 'teacher-welcome', stepId: 'calendar' },
  });
});

test('cross-role or removed resume positions are discarded without losing valid completion', () => {
  for (const resume of [
    { guideId: 'admin-accounts', stepId: 'welcome' },
    { guideId: 'teacher-welcome', stepId: 'removed-step' },
    { guideId: 'teacher-registers', stepId: 'calendar' },
    { guideId: 'teacher-welcome', stepId: 0 },
    ['teacher-welcome', 'welcome'],
    'teacher-welcome',
  ]) {
    const result = parseTutorialProgress(
      JSON.stringify({ version: 1, completed: ['teacher-registers'], resume }),
      guides,
      1,
    );
    assert.equal(result.resume, null);
    assert.deepEqual(result.completed, ['teacher-registers']);
  }
});

test('welcome dismissal requires a boolean and unexpected fields never survive serialization', () => {
  const supplied = {
    version: 1,
    welcomeDismissed: 'true',
    completed: ['teacher-welcome'],
    resume: { guideId: 'teacher-welcome', stepId: 'welcome', token: 'private-token' },
    accountName: 'Private Person',
    childNames: ['Private Child'],
    completedAttendance: true,
  } as unknown as TutorialProgress;
  const serialized = serializeTutorialProgress(supplied, guides, 1);
  assert.equal(serialized.includes('Private'), false);
  assert.equal(serialized.includes('token'), false);
  assert.equal(serialized.includes('Attendance'), false);
  assert.deepEqual(JSON.parse(serialized), {
    version: 1,
    welcomeDismissed: false,
    completed: ['teacher-welcome'],
    resume: { guideId: 'teacher-welcome', stepId: 'welcome' },
  });
});

test('an empty permitted catalogue cannot restore any completed or active guide', () => {
  const value = JSON.stringify({
    version: 1,
    completed: ['teacher-welcome'],
    resume: { guideId: 'teacher-welcome', stepId: 'welcome' },
  });
  assert.deepEqual(parseTutorialProgress(value, [], 1), emptyTutorialProgress(1));
});
