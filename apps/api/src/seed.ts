import type { Actor, Session, Staff, Student } from '../../../packages/contracts/src/index.js';
import type { Account, State } from './types.js';
export const SUBJECTS = [
  { id: 'urdu', name: 'Urdu' },
  { id: 'arabic', name: 'Arabic' },
  { id: 'islamic-studies', name: 'Islamic Studies' },
];
export const GROUPS = SUBJECTS.flatMap((subject) =>
  (subject.id === 'islamic-studies'
    ? ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'E1', 'E2']
    : ['1', '2', '3', '4']
  ).map((name) => ({
    id: `${subject.id}/${name}`,
    subjectId: subject.id,
    name: subject.id === 'islamic-studies' ? name : `Group ${name}`,
  })),
);
export const SETTINGS = {
  name: 'Al Mahdi Foundation',
  timezone: 'Europe/London' as const,
  confirmationDaysBefore: 3,
  reminderDaysBefore: 1,
  startTime: '10:00',
  endTime: '13:00',
  contactEmail: 'office@example.invalid',
};
export function emptyState(): State {
  return {
    accounts: [],
    subjects: SUBJECTS,
    groups: GROUPS,
    staff: [],
    students: [],
    sessions: [],
    publishedSessions: [],
    attendance: [],
    leaveRequests: [],
    invoices: [],
    lessons: [],
    lessonPlans: [],
    assessments: [],
    announcements: [],
    threads: [],
    pages: [],
    deliveries: [],
    audit: [],
    settings: SETTINGS,
    devices: [],
    outbox: [],
  };
}
export function demoState(): State {
  const state = emptyState();
  const account = (
    id: string,
    name: string,
    roles: Actor['roles'],
    allClasses = false,
  ): Account => ({
    id,
    name,
    email: `${id}@example.invalid`,
    roles,
    allClasses,
    groupIds: [],
    childIds: [],
    active: true,
    marketingOptIn: false,
  });
  state.accounts = [
    account('admin', 'AMF Administrator', ['admin', 'teacher'], true),
    account('teacher', 'Teacher 01', ['teacher']),
    account('parent', 'Sample Parent', ['parent']),
    account('parent-other', 'Another Parent', ['parent']),
  ];
  const people = [
    'teacher',
    ...Array.from({ length: 9 }, (_, i) => `teacher-${i + 2}`),
    'cover-1',
    'cover-2',
  ];
  for (const [i, id] of people.entries())
    if (id !== 'teacher')
      state.accounts.push(
        account(
          id,
          i >= 10 ? `Cover teacher ${i - 9}` : `Teacher ${String(i + 1).padStart(2, '0')}`,
          ['teacher'],
        ),
      );
  state.staff = people.map((id, i): Staff => ({
    id,
    userId: id,
    name: i >= 10 ? `Cover teacher ${i - 9}` : `Teacher ${String(i + 1).padStart(2, '0')}`,
    email: `${id}@example.invalid`,
    active: true,
    approvedRoles: ['teacher', 'assistant', 'supervisor', 'host'],
    approvedGroups: GROUPS.map((g) => g.id),
    safeguardingCleared: true,
    clearanceExpires: '2030-12-31',
  }));
  state.staff.unshift({
    id: 'admin',
    userId: 'admin',
    name: 'AMF Administrator',
    email: 'admin@example.invalid',
    active: true,
    approvedRoles: ['teacher', 'assistant', 'supervisor', 'host'],
    approvedGroups: GROUPS.map((g) => g.id),
    safeguardingCleared: true,
    clearanceExpires: '2030-12-31',
  });
  state.students = Array.from({ length: 36 }, (_, i): Student => ({
    id: `student-${i + 1}`,
    name: `Sample Student ${String(i + 1).padStart(2, '0')}`,
    guardianIds: [i < 2 ? 'parent' : 'parent-other'],
    groupIds: [
      `urdu/${(i % 4) + 1}`,
      `arabic/${(i % 4) + 1}`,
      `islamic-studies/${GROUPS.filter((g) => g.subjectId === 'islamic-studies')[i % 10]!.name}`,
    ],
    active: true,
  }));
  const today = new Date();
  const londonDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(today);
  const d = new Date(londonDate + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7 || 7));
  const date = d.toISOString().slice(0, 10);
  const lesson = (subjectId: string, start: string, end: string) => ({
    id: `item-${subjectId}`,
    title: SUBJECTS.find((s) => s.id === subjectId)!.name,
    kind: 'Lesson',
    start,
    end,
    location: 'Teaching rooms',
    visibility: 'groups' as const,
    groupIds: GROUPS.filter((g) => g.subjectId === subjectId).map((g) => g.id),
    instructions: 'Bring your workbook and a pencil.',
    slots: GROUPS.filter((g) => g.subjectId === subjectId).map((g, i) => ({
      id: `slot-${subjectId}-${i + 1}`,
      role: 'teacher',
      groupId: g.id,
      staffId: people[i],
    })),
  });
  const session: Session = {
    id: `sunday-${date}`,
    date,
    title: 'Sunday Madrassa',
    status: 'published',
    version: 1,
    items: [
      {
        id: 'briefing',
        title: 'Staff briefing',
        kind: 'Staff',
        start: '09:45',
        end: '10:00',
        location: 'Staff room',
        visibility: 'staff',
        groupIds: [],
        instructions: 'Review cover and collection arrangements.',
        slots: [],
      },
      lesson('urdu', '10:00', '10:40'),
      lesson('arabic', '10:40', '11:20'),
      {
        id: 'break',
        title: 'Break & refreshments',
        kind: 'Break',
        start: '11:20',
        end: '11:35',
        location: 'Main hall',
        visibility: 'all',
        groupIds: [],
        instructions: 'Supervised break.',
        slots: [
          { id: 'break-1', role: 'supervisor', staffId: 'teacher' },
          { id: 'break-2', role: 'supervisor', staffId: 'teacher-2' },
        ],
      },
      lesson('islamic-studies', '11:35', '12:20'),
      {
        id: 'salah',
        title: 'Salah & reflection',
        kind: 'Salah',
        start: '12:20',
        end: '12:45',
        location: 'Main hall',
        visibility: 'all',
        groupIds: [],
        instructions: 'Collection from the main entrance at 12:45.',
        slots: [
          { id: 'salah-1', role: 'supervisor', staffId: 'teacher' },
          { id: 'salah-2', role: 'supervisor', staffId: 'teacher-2' },
        ],
      },
    ],
    responses: Object.fromEntries(
      state.staff.map((p, i) => [
        p.id,
        {
          availability:
            p.id === 'teacher-3'
              ? 'unavailable'
              : p.id === 'teacher-7'
                ? 'pending'
                : p.id.startsWith('cover')
                  ? 'available'
                  : 'confirmed',
          arrival: 'not_arrived',
        },
      ]),
    ),
    tasks: [
      { id: 'resources', title: 'Teaching resources prepared', done: true, critical: false },
      { id: 'rooms', title: 'Rooms and equipment checked', done: false, critical: true },
      { id: 'parents', title: 'Parent update published', done: true, critical: false },
    ],
  };
  state.sessions = [session];
  state.publishedSessions = [structuredClone(session)];
  for (const a of state.accounts) {
    a.groupIds = GROUPS.filter((g) =>
      session.items.some((i) =>
        i.slots.some(
          (s) => s.groupId === g.id && state.staff.find((p) => p.id === s.staffId)?.userId === a.id,
        ),
      ),
    ).map((g) => g.id);
    a.childIds = state.students.filter((s) => s.guardianIds.includes(a.id)).map((s) => s.id);
  }
  state.lessons = [
    {
      id: 'lesson-a1',
      groupId: 'islamic-studies/A1',
      title: 'Kindness in everyday life',
      content: 'Explore how thoughtful actions help our family, classmates and community.',
      homework: 'Share one kind action with your family and bring an example on Sunday.',
      dueDate: date,
      published: true,
    },
    {
      id: 'lesson-urdu1',
      groupId: 'urdu/1',
      title: 'Letter recognition',
      content: 'Revise familiar letters and practise careful pronunciation.',
      homework: 'Practise the letters from your workbook for ten minutes.',
      dueDate: date,
      published: true,
    },
  ];
  state.invoices = [
    {
      id: 'fee-1',
      studentId: 'student-1',
      description: 'Spring term Madrassa fees',
      amountPence: 6000,
      dueDate: date,
      payments: [
        {
          id: 'payment-demo',
          amountPence: 2000,
          method: 'bank',
          reference: 'Sample bank transfer',
          date: londonDate,
        },
      ],
    },
    {
      id: 'fee-2',
      studentId: 'student-2',
      description: 'Spring term Madrassa fees',
      amountPence: 6000,
      dueDate: date,
      payments: [],
    },
  ];
  state.announcements = [
    {
      id: 'welcome',
      title: 'Welcome to your Madrassa community',
      body: 'Your Sunday programme, lessons and notices are available here. Please acknowledge this welcome notice so we know you can access AMF Connect.',
      audience: { type: 'parents', groupIds: [] },
      channels: ['inapp'],
      requiresAcknowledgement: true,
      category: 'service',
      status: 'published',
      publishedAt: new Date().toISOString(),
      acknowledgedBy: [],
    },
  ];
  state.threads = [
    {
      id: 'staff-room',
      title: 'Staff room',
      participantIds: state.accounts
        .filter((a) => a.roles.includes('teacher') || a.roles.includes('admin'))
        .map((a) => a.id),
      messages: [
        {
          id: 'message-welcome',
          authorId: 'admin',
          body: 'Please confirm your availability for the next Sunday session.',
          createdAt: new Date().toISOString(),
        },
      ],
    },
    {
      id: 'parent-query',
      title: 'Your Madrassa questions',
      participantIds: ['admin', 'teacher', 'parent'],
      messages: [],
    },
  ];
  state.pages = [
    {
      id: 'home',
      slug: 'home',
      title: 'Growing in knowledge. Together.',
      body: 'Welcome to Al Mahdi Foundation Madrassa. Our Sunday programme brings Urdu, Arabic and Islamic Studies together in a caring learning community.\n\nParents and teachers can use AMF Connect to see schedules, receive updates and stay connected.',
      published: true,
    },
    {
      id: 'madrassa',
      slug: 'madrassa',
      title: 'Our Madrassa',
      body: 'Urdu and Arabic each have four teaching groups. Islamic Studies follows the Tarbiyah bands A1, A2, B1, B2, C1, C2, D1, D2, E1 and E2. Each student is placed in the appropriate group for each subject.',
      published: true,
    },
  ];
  return state;
}
