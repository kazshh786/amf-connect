import test from 'node:test';
import assert from 'node:assert/strict';
import type { Role } from '../packages/contracts/src/index';
import {
  guideForPage,
  quickStartFor,
  ROLE_TUTORIAL_INTRO,
  TUTORIAL_VERSION,
  tutorialsFor,
} from '../apps/web/src/onboarding-content';

const views: Record<Role, string[]> = {
  admin: [
    'Overview',
    'Schedule',
    'Staff & cover',
    'Classes',
    'Students',
    'Registers',
    'Curriculum',
    'HR & leave',
    'Finance',
    'Communications',
    'Learning',
    'Messages',
    'Email',
    'Reports',
    'Accounts',
    'Settings',
    'Help & tutorials',
  ],
  teacher: [
    'Overview',
    'My timetable',
    'Classes',
    'Registers',
    'Curriculum',
    'Learning',
    'Availability & leave',
    'Announcements',
    'Messages',
    'Email',
    'Help & tutorials',
  ],
  parent: [
    'Overview',
    'My children',
    'Calendar',
    'Learning',
    'Fees & payments',
    'Announcements',
    'Messages',
    'Help & tutorials',
  ],
};
const roles = Object.keys(views) as Role[];
const byId = (role: Role, id: string) => {
  const guide = tutorialsFor(role).find((g) => g.id === `${role}-${id}`);
  assert.ok(guide, `${role} is missing its ${id} guide`);
  return guide;
};
const words = (role: Role, id: string) => JSON.stringify(byId(role, id));

test('each role has a tailored first-time route that starts at home and reaches help', () => {
  assert.ok(Number.isInteger(TUTORIAL_VERSION) && TUTORIAL_VERSION > 0);
  for (const role of roles) {
    assert.ok(ROLE_TUTORIAL_INTRO[role].title.length > 5);
    assert.ok(ROLE_TUTORIAL_INTRO[role].description.length > 30);
    const welcome = quickStartFor(role);
    assert.equal(welcome.role, role);
    assert.equal(welcome.id, `${role}-welcome`);
    assert.equal(welcome.steps[0]?.view, 'Overview');
    assert.equal(welcome.steps.at(-1)?.view, 'Help & tutorials');
    assert.ok(welcome.steps.some((step) => /own controls|own screen|screen’s own/.test(step.body)));
  }
});

test('every available workspace page has a relevant guide within that same role', () => {
  for (const role of roles) {
    for (const view of views[role]) {
      const guide = guideForPage(role, view);
      assert.ok(guide, `${role}: ${view} has no contextual guide`);
      assert.equal(guide.role, role);
      assert.ok(
        guide.steps.some((step) => step.view === view),
        `${guide.id} never visits ${view}`,
      );
    }
    assert.equal(guideForPage(role, 'Not a workspace page'), undefined);
  }
  assert.equal(guideForPage('parent', 'Accounts'), undefined);
  assert.equal(guideForPage('teacher', 'Finance'), undefined);
  assert.deepEqual(tutorialsFor('unknown' as Role), []);
});

test('guide and step identities are unique, stable, role-scoped and navigable', () => {
  const guideIds = new Set<string>();
  const stepIds = new Set<string>();
  for (const role of roles) {
    for (const guide of tutorialsFor(role)) {
      assert.equal(guide.role, role);
      assert.ok(guide.id.startsWith(role + '-'));
      assert.ok(!guideIds.has(guide.id), `Duplicate guide ${guide.id}`);
      guideIds.add(guide.id);
      assert.ok(guide.title.trim() && guide.description.trim() && guide.category.trim());
      assert.ok(guide.minutes > 0 && guide.minutes <= 10);
      assert.ok(guide.keywords.length >= 3);
      assert.ok(guide.steps.length >= 3 && guide.steps.length <= 6);
      for (const step of guide.steps) {
        assert.ok(!stepIds.has(step.id), `Duplicate step ${step.id}`);
        stepIds.add(step.id);
        assert.ok(step.id.startsWith(guide.id + '-'));
        assert.ok(
          views[role].includes(step.view),
          `${guide.id} targets unavailable page ${step.view}`,
        );
        assert.ok(step.title.trim() && step.body.trim().length >= 60);
      }
    }
  }
  assert.ok(guideIds.size >= 40, 'The tutorial must cover task guides beyond three welcome tours.');
});

test('staff guides cover yearly planning, private handover resources and separate class completion', () => {
  for (const role of ['admin', 'teacher'] as const) {
    const curriculum = byId(role, 'curriculum');
    assert.equal(
      curriculum.steps.find((s) => s.title === 'Explore the eight modules')?.checklist?.length,
      8,
    );
    assert.match(words(role, 'curriculum'), /A1 and A2/);
    assert.match(words(role, 'curriculum'), /separate plans and completion records/);
    assert.match(words(role, 'year-plan'), /Preview year plan/);
    assert.match(words(role, 'year-plan'), /Save annual plan/);
    assert.match(
      words(role, 'year-plan'),
      /Sunday programmes are prepared and published separately/,
    );
    assert.match(words(role, 'resources'), /20 files/);
    assert.match(words(role, 'resources'), /8 MB/);
    assert.match(words(role, 'resources'), /authorised teaching and cover staff/);
    assert.match(words(role, 'completion'), /Confirm lesson taught/);
    assert.match(words(role, 'completion'), /Reason for reopening/);
  }
  assert.ok(
    tutorialsFor('parent').every(
      (g) =>
        !['curriculum', 'resources', 'completion', 'year-plan'].some(
          (id) => g.id === `parent-${id}`,
        ),
    ),
  );
});

test('urgent staffing guidance distinguishes availability, arrival, leave and published cover', () => {
  assert.match(words('admin', 'staff-cover'), /published programme or an unpublished draft/);
  assert.match(words('admin', 'staff-cover'), /Live arrivals/);
  assert.match(words('admin', 'staff-cover'), /Find cover/);
  assert.match(words('admin', 'staff-cover'), /Assign cover/);
  assert.match(words('teacher', 'availability'), /I can’t attend/);
  assert.match(words('teacher', 'availability'), /Expected arrival/);
  assert.match(words('teacher', 'availability'), /I’ve arrived/);
  assert.match(words('teacher', 'leave'), /also use I can’t attend/);
});

test('payments and communications instructions respect actual capability boundaries', () => {
  assert.match(words('admin', 'finance'), /does not charge a bank account or card/);
  assert.match(words('parent', 'fees'), /no online card checkout/);
  assert.match(words('admin', 'communications'), /Save draft/);
  assert.match(words('admin', 'communications'), /Delivery details/);
  assert.match(words('admin', 'communications'), /Preview records are previews/);
  assert.match(words('admin', 'communications'), /provider acceptance/);
  assert.match(words('admin', 'accounts'), /invitations are disabled/);
  assert.match(words('admin', 'schedule'), /Review and publish that draft in Communications/);
});

test('parent task guidance covers absence, family links, homework and read acknowledgements', () => {
  assert.match(words('parent', 'absence'), /Sunday session/);
  assert.match(words('parent', 'absence'), /upcoming published/);
  assert.match(words('parent', 'children'), /family link/);
  assert.match(words('parent', 'learning'), /homework instructions and due date/);
  assert.match(words('parent', 'announcements'), /I have read this/);
  assert.match(words('parent', 'calendar'), /not a live subscription/);
});

test('staff email guidance matches personal mailbox and honest sending boundaries', () => {
  for (const role of ['admin', 'teacher'] as const) {
    assert.equal(guideForPage(role, 'Email')?.id, `${role}-mail-inbox`);
    assert.match(words(role, 'mail-connect'), /@almahdifoundation\.co\.uk/);
    assert.match(
      words(role, 'mail-connect'),
      /does not give you access to another staff member’s inbox/,
    );
    assert.match(words(role, 'mail-connect'), /connection check does not send an email/);
    assert.match(words(role, 'mail-inbox'), /Related messages in this folder/);
    assert.match(words(role, 'mail-inbox'), /not a complete conversation across every folder/);
    assert.match(words(role, 'mail-compose'), /Send email once/);
    assert.match(words(role, 'mail-compose'), /connecting a mailbox does not enable sending/);
    assert.match(words(role, 'mail-drafts-status'), /do not automatically synchronise/);
    assert.match(words(role, 'mail-drafts-status'), /does not confirm delivery/);
    assert.match(words(role, 'mail-drafts-status'), /Edit rejected draft/);
    assert.match(words(role, 'mail-drafts-status'), /does not automatically resend/);
    assert.match(words(role, 'mail-drafts-status'), /do not resend simply to create that copy/);
  }
  assert.equal(guideForPage('parent', 'Email'), undefined);
  assert.ok(
    tutorialsFor('parent').every((item) => item.steps.every((item) => item.view !== 'Email')),
  );
});
