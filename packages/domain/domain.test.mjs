import test from 'node:test';
import assert from 'node:assert/strict';
import {
  actorFromRows,
  canUseWorkspace,
  canReadGroup,
  canReadChild,
  canManageOperations,
} from './access.mjs';
import { groups, isSunday, overlaps, evaluateCoverage, coverCandidates } from './sunday.mjs';
const profile = { userId: 'u', active: true, allClasses: false };
const membership = (role) => ({ userId: 'u', role, active: true });
test('18 independent teaching groups', () => assert.equal(groups.length, 18));
test('real Sunday only', () => {
  assert.equal(isSunday('2027-01-10'), true);
  assert.equal(isSunday('2027-01-11'), false);
  assert.equal(isSunday('2027-02-30'), false);
});
test('adjacent periods do not overlap', () =>
  assert.equal(
    overlaps({ start: '10:00', end: '11:00' }, { start: '11:00', end: '12:00' }),
    false,
  ));
test('multi-role account is scoped', () => {
  const a = actorFromRows(
    'u',
    profile,
    [membership('teacher'), membership('parent')],
    [{ userId: 'u', groupId: 'urdu/1', active: true }],
    [{ userId: 'u', studentId: 'child', active: true }],
  );
  assert.equal(canUseWorkspace(a, 'teacher'), true);
  assert.equal(canUseWorkspace(a, 'parent'), true);
  assert.equal(canReadGroup(a, 'urdu/1'), true);
  assert.equal(canReadGroup(a, 'arabic/1'), false);
  assert.equal(canReadChild(a, 'child'), true);
  assert.equal(canReadChild(a, 'other'), false);
  assert.equal(canManageOperations(a), false);
});
test('admin all-class privilege does not require teaching assignment', () => {
  const a = actorFromRows('u', { ...profile, allClasses: true }, [
    membership('admin'),
    membership('teacher'),
  ]);
  assert.equal(canReadGroup(a, 'arabic/1'), true);
  assert.equal(canManageOperations(a), true);
});
test('teacher cannot self-grant all-class access', () =>
  assert.equal(
    canReadGroup(
      actorFromRows('u', { ...profile, allClasses: true }, [membership('teacher')]),
      'urdu/1',
    ),
    false,
  ));
test('expired cover assignment is denied', () => {
  const a = actorFromRows(
    'u',
    profile,
    [membership('teacher')],
    [{ userId: 'u', groupId: 'urdu/1', active: true, endsAt: '2026-01-01T00:00:00Z' }],
    [],
    new Date('2027-01-01'),
  );
  assert.equal(canReadGroup(a, 'urdu/1'), false);
});
const people = [
  {
    id: 'a',
    active: true,
    safeguardingCleared: true,
    approvedRoles: ['teacher'],
    approvedGroups: ['urdu/1'],
  },
  {
    id: 'b',
    active: true,
    safeguardingCleared: true,
    approvedRoles: ['teacher'],
    approvedGroups: ['urdu/1'],
  },
  {
    id: 'c',
    active: true,
    safeguardingCleared: false,
    approvedRoles: ['teacher'],
    approvedGroups: ['urdu/1'],
  },
];
const fixture = () => ({
  date: '2027-01-10',
  items: [
    {
      id: 'lesson',
      title: 'Urdu',
      start: '10:00',
      end: '11:00',
      slots: [{ id: 'slot', groupId: 'urdu/1', role: 'teacher', staffId: 'a' }],
    },
  ],
  responses: {
    a: { availability: 'confirmed', arrival: 'not_arrived' },
    b: { availability: 'available' },
    c: { availability: 'available' },
  },
});
test('confirmation and actual arrival are independent', () => {
  const s = fixture();
  assert.equal(evaluateCoverage(s, people).ready, true);
  assert.equal(evaluateCoverage(s, people, 'live').ready, false);
  s.responses.a.arrival = 'checked_in';
  assert.equal(evaluateCoverage(s, people, 'live').ready, true);
});
test('cover candidates require approval and safeguarding clearance', () =>
  assert.deepEqual(
    coverCandidates(fixture(), 'lesson', 'slot', people).map((p) => p.id),
    ['b'],
  ));
test('last-minute absence opens a staffing gap', () => {
  const s = fixture();
  s.responses.a.availability = 'unavailable';
  assert.equal(evaluateCoverage(s, people).gaps[0].status, 'unavailable');
});
test('parallel double booking is rejected', () => {
  const s = fixture();
  s.items.push({
    id: 'other',
    title: 'Activity',
    start: '10:30',
    end: '11:30',
    slots: [{ id: 'other-slot', role: 'teacher', staffId: 'a' }],
  });
  assert.equal(evaluateCoverage(s, people).gaps.length, 2);
});
test('blank Sunday is allowed but not marked ready', () => {
  assert.equal(evaluateCoverage({ date: '2027-01-10', items: [] }, people).ready, false);
});
