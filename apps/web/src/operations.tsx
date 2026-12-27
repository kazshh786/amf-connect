import { AbsenceForm } from './modules';
import { StaffAccountForm } from './Accounts';
import { downloadCalendar } from './calendar';
import SundayCalendar from './SundayCalendar';
import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Plus,
  Users,
  CheckCheck,
  UserCheck,
  AlertTriangle,
  CalendarDays,
  Copy,
  Send,
  ClipboardCheck,
  Clock3,
  BookOpen,
  CheckCircle2,
  FilePenLine,
  Settings2,
  Download,
} from 'lucide-react';
import type {
  Coverage,
  ScheduleItem,
  Session,
  SessionTarget,
  Staff,
  StaffResponse,
  Availability,
  Arrival,
  Student,
  Attendance,
} from '@amf/contracts';
import {
  Agenda,
  Badge,
  Button,
  Confirm,
  Empty,
  Field,
  Form,
  GroupChecks,
  Heading,
  Metric,
  Panel,
  SessionSelect,
  Warning,
  dateText,
  display,
  initials,
  text,
  today,
  uid,
  values,
  type ViewProps,
} from './ui';
const groupLabel = (p: ViewProps, id?: string | null) => {
  const g = p.data.groups.find((g) => g.id === id);
  return g
    ? `${p.data.subjects.find((s) => s.id === g.subjectId)?.name} ${g.name}`
    : 'Supervision duty';
};
const staffLabel = (p: ViewProps, id?: string | null) =>
  p.data.staff.find((s) => s.id === id)?.name || 'Unassigned';

function operationalContext(p: ViewProps) {
  const published = p.data.publishedSessions?.find((s) => s.id === p.session?.id);
  const target: SessionTarget = published ? 'published' : 'working';
  const operations: ViewProps = {
    ...p,
    session: published || p.session,
    data: {
      ...p.data,
      sessions: p.data.sessions.map(
        (s) => p.data.publishedSessions?.find((published) => published.id === s.id) || s,
      ),
    },
  };
  return { operations, target, pendingDraft: !!published && p.session?.status === 'draft' };
}

function OperationalProgramme({
  session,
  target,
  pendingDraft,
}: {
  session: Session | null;
  target: SessionTarget;
  pendingDraft: boolean;
}) {
  if (!session) return null;
  const closed = ['cancelled', 'completed'].includes(session.status);
  return (
    <div className="notice">
      <Badge value={closed || target === 'published' ? session.status : 'draft'} />{' '}
      {closed
        ? `This Sunday is ${session.status}. Availability, arrival and cover changes are closed.`
        : target === 'published'
          ? 'Staffing and cover use the published programme.'
          : 'Draft programme: staffing and cover are for planning until you publish.'}
      {pendingDraft && ' Separate draft changes are waiting in Schedule.'}
    </div>
  );
}

export function useCoverage(p: ViewProps, mode: 'planned' | 'live', target: SessionTarget) {
  const [result, setResult] = useState<{
    session: Session;
    mode: 'planned' | 'live';
    target: SessionTarget;
    value: Coverage | null;
    error: string;
  } | null>(null);
  useEffect(() => {
    let stopped = false;
    const session = p.session;
    if (session)
      p.client
        .coverage(session.id, mode, target)
        .then((v) => {
          if (!stopped) setResult({ session, mode, target, value: v, error: '' });
        })
        .catch((e) => {
          if (!stopped) setResult({ session, mode, target, value: null, error: e.message });
        });
    return () => {
      stopped = true;
    };
  }, [p.session, p.client, mode, target]);
  const current =
    result?.session === p.session && result?.mode === mode && result?.target === target;
  return { value: current ? result.value : null, error: current ? result.error : '' };
}
export function CoverChooser({
  p,
  itemId,
  slotId,
  target,
}: {
  p: ViewProps;
  itemId: string;
  slotId: string;
  target: SessionTarget;
}) {
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let stopped = false;
    p.client
      .candidates(p.session!.id, itemId, slotId, target)
      .then((r) => {
        if (!stopped) setStaff(r.staff);
      })
      .catch((e) => {
        if (!stopped) setError(e.message);
      });
    return () => {
      stopped = true;
    };
  }, [p.client, p.session, itemId, slotId, target]);
  return (
    <div className="stack">
      <Warning>
        Only approved staff who are available and have no overlapping assignment are offered.{' '}
        {target === 'published'
          ? 'This updates cover on the published programme.'
          : 'This saves cover to the draft. Publish the programme to share it with staff.'}
      </Warning>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {staff === null && !error ? (
        <p>Finding eligible cover…</p>
      ) : staff?.length ? (
        staff.map((s) => (
          <div className="person-row" key={s.id}>
            <span className="avatar">{initials(s.name)}</span>
            <div>
              <b>{s.name}</b>
              <small>
                {s.approvedRoles.join(', ')} ·{' '}
                {display(p.session!.responses[s.id]?.availability || 'pending')}
              </small>
            </div>
            <Button
              small
              variant="primary"
              disabled={p.busy}
              onClick={async () => {
                if (
                  await p.commit(
                    {
                      type: 'cover.assign',
                      sessionId: p.session!.id,
                      itemId,
                      slotId,
                      staffId: s.id,
                      target,
                      expectedVersion: p.session!.version,
                    },
                    target === 'published'
                      ? 'Cover assigned to the published programme.'
                      : 'Cover saved to the draft. Publish the programme when it is ready.',
                  )
                )
                  p.close();
              }}
            >
              Assign cover
            </Button>
          </div>
        ))
      ) : !error ? (
        <Empty
          title="No eligible staff available"
          description="Review availability, teaching approval and conflicting duties in the staff register."
        />
      ) : null}
    </div>
  );
}
export function openCover(p: ViewProps, itemId: string, slotId: string, target: SessionTarget) {
  p.open(
    'Arrange staff cover',
    <CoverChooser p={p} itemId={itemId} slotId={slotId} target={target} />,
    `${target === 'published' ? 'Published programme' : 'Draft programme'} · ${dateText(p.session!.date)} · Revision ${p.session!.version}`,
  );
}
function Gaps({
  p,
  coverage,
  target,
  limit = 5,
}: {
  p: ViewProps;
  coverage: Coverage | null;
  target: SessionTarget;
  limit?: number;
}) {
  if (!coverage) return <div className="panel-body muted">Calculating staffing coverage…</div>;
  if (!coverage.required)
    return (
      <Empty
        title="No staffing duties scheduled"
        description="Add the required roles to your activities to assess coverage."
      />
    );
  return coverage.gaps.length ? (
    <div className="gap-list">
      {coverage.gaps.slice(0, limit).map((g) => (
        <div className="gap" key={g.slotId}>
          <span className="gap-icon">
            <AlertTriangle size={17} />
          </span>
          <div>
            <b>{groupLabel(p, g.groupId)}</b>
            <p>
              {p.session?.items.find((i) => i.id === g.itemId)?.title} · {staffLabel(p, g.staffId)}
            </p>
            <Badge value={g.status} />
          </div>
          <Button
            small
            disabled={p.busy || !p.session || ['cancelled', 'completed'].includes(p.session.status)}
            onClick={() => openCover(p, g.itemId, g.slotId, target)}
          >
            Find cover <ArrowRight size={14} />
          </Button>
        </div>
      ))}
      {coverage.gaps.length > limit && (
        <Button variant="ghost" onClick={() => p.navigate('Staff & cover')}>
          View all {coverage.gaps.length} gaps <ArrowRight size={15} />
        </Button>
      )}
    </div>
  ) : (
    <div className="success-state">
      <CheckCircle2 size={29} />
      <h3>All staffing slots covered</h3>
      <p>Every scheduled duty has a suitable member of staff.</p>
    </div>
  );
}
export function Dashboard(p: ViewProps) {
  const [mode, setMode] = useState<'planned' | 'live'>('planned');
  const { operations, target, pendingDraft } = operationalContext(p);
  const { value: coverage, error } = useCoverage(operations, mode, target);
  const s = operations.session;
  const tasks = p.session?.tasks || [];
  const expected = [
    ...new Set(s?.items.flatMap((i) => i.slots.map((x) => x.staffId).filter(Boolean)) || []),
  ];
  const confirmed = expected.filter((id) => s?.responses[id!]?.availability === 'confirmed').length;
  const awaiting = expected.filter(
    (id) => !['confirmed', 'unavailable'].includes(s?.responses[id!]?.availability || 'pending'),
  ).length;
  const unavailable = expected.filter(
    (id) => s?.responses[id!]?.availability === 'unavailable',
  ).length;
  const arrived = expected.filter((id) => s?.responses[id!]?.arrival === 'checked_in').length;
  return (
    <>
      <Heading
        eyebrow="Your Madrassa, in one place"
        title="Sunday operations"
        description="A clear picture of the day. A little less to chase."
        actions={
          <>
            <SessionSelect {...operations} />
            <Button variant="primary" onClick={() => newSession(p)}>
              <Plus size={16} /> Plan a Sunday
            </Button>
          </>
        }
      />
      <OperationalProgramme session={s} target={target} pendingDraft={pendingDraft} />
      {!s ? (
        <Empty
          title="Your first Sunday starts here"
          description="Build the programme, add staffing requirements and invite your team to confirm."
          action={
            <Button variant="primary" onClick={() => newSession(p)}>
              Create a Sunday
            </Button>
          }
        />
      ) : (
        <>
          <div className={`readiness-banner ${coverage?.gaps.length ? 'attention' : ''}`}>
            <div>
              <span className="eyebrow">{dateText(s.date)}</span>
              <h2>
                {coverage?.gaps.length
                  ? `${coverage.gaps.length} staffing ${coverage.gaps.length === 1 ? 'gap needs' : 'gaps need'} your attention`
                  : s.status === 'draft'
                    ? 'Your programme is taking shape'
                    : coverage?.ready
                      ? 'Staffing is covered for Sunday'
                      : 'Let’s get Sunday ready'}
              </h2>
              <p>
                {s.status === 'draft'
                  ? 'Review the schedule and publish it when you are ready.'
                  : 'Keep an eye on confirmations, arrivals and any last-minute changes.'}
              </p>
            </div>
            <Button onClick={() => p.navigate('Schedule')}>
              Open programme <ArrowRight size={16} />
            </Button>
            <div className="banner-ornament" aria-hidden="true">
              ✧
            </div>
          </div>
          <div className="metrics">
            {' '}
            <Metric
              label="Staff expected"
              value={expected.length}
              detail="Unique staff on the programme"
              icon={Users}
            />
            <Metric
              label="Confirmed"
              value={confirmed}
              detail={`${awaiting} awaiting a decision · ${unavailable} unavailable`}
              icon={CheckCheck}
              tone="green"
            />
            <Metric
              label="Checked in"
              value={arrived}
              detail="Arrivals recorded on the day"
              icon={UserCheck}
            />
            <Metric
              label="Coverage gaps"
              value={coverage?.gaps.length ?? '—'}
              detail={`${coverage?.covered ?? 0} of ${coverage?.required ?? 0} duties covered`}
              icon={AlertTriangle}
              tone={coverage?.gaps.length ? 'amber' : 'green'}
            />
          </div>
          <div className="dashboard-grid">
            <div className="stack">
              <Panel
                title="Staffing that needs attention"
                description="Availability and actual arrival tell different stories."
                action={
                  <div className="segmented">
                    <button
                      className={mode === 'planned' ? 'active' : ''}
                      onClick={() => setMode('planned')}
                    >
                      Planning
                    </button>
                    <button
                      className={mode === 'live' ? 'active' : ''}
                      onClick={() => setMode('live')}
                    >
                      Live arrivals
                    </button>
                  </div>
                }
              >
                {error ? (
                  <div className="notice danger">{error}</div>
                ) : (
                  <Gaps p={operations} coverage={coverage} target={target} />
                )}
              </Panel>
              <Panel
                title="The Sunday programme"
                description={`${s.items.length} activities · ${s.title}`}
                action={
                  <Button small onClick={() => p.navigate('Schedule')}>
                    View schedule <ArrowRight size={14} />
                  </Button>
                }
              >
                <Agenda session={s} />
              </Panel>
            </div>
            <div className="stack">
              <Panel
                title="A little preparation"
                description={
                  pendingDraft
                    ? 'Preparation checklist for the working draft.'
                    : 'The checklist for a smoother Sunday.'
                }
              >
                <div className="panel-body">
                  <div className="progress">
                    <span
                      style={{
                        width: `${tasks.length ? (tasks.filter((t) => t.done).length / tasks.length) * 100 : 0}%`,
                      }}
                    />
                  </div>
                  <p className="small muted">
                    {tasks.filter((t) => t.done).length} of {tasks.length} tasks complete
                  </p>
                  {tasks.map((t) => (
                    <label className="check-task" key={t.id}>
                      <input
                        type="checkbox"
                        checked={t.done}
                        disabled={p.busy}
                        onChange={(e) =>
                          p.commit(
                            {
                              type: 'task.toggle',
                              sessionId: s.id,
                              taskId: t.id,
                              done: e.target.checked,
                            },
                            'Checklist updated.',
                          )
                        }
                      />
                      <span>
                        {t.title}
                        {t.critical && <small>Essential preparation</small>}
                      </span>
                    </label>
                  ))}
                  <Button small variant="ghost" onClick={() => taskForm(p)}>
                    <Plus size={14} /> Add a task
                  </Button>
                </div>
              </Panel>
              <Panel
                title="Staff confirmations"
                description="Stay ahead of the last-minute calls."
                action={<Users size={18} />}
              >
                <div className="panel-body">
                  {['confirmed', 'pending', 'tentative', 'unavailable', 'available'].map(
                    (status) => (
                      <div className="stat-row" key={status}>
                        <Badge value={status} />
                        <b>
                          {
                            Object.values(s.responses).filter((r) => r.availability === status)
                              .length
                          }
                        </b>
                      </div>
                    ),
                  )}
                  <Button small onClick={() => p.navigate('Staff & cover')}>
                    Open staff register <ArrowRight size={14} />
                  </Button>
                </div>
              </Panel>
              <div className="tip-card">
                <span className="eyebrow">Built around your Sunday</span>
                <h3>Different programme? Same calm.</h3>
                <p>
                  Jashans, lessons, assemblies and activities can all share one flexible schedule.
                </p>
                <Button variant="ghost" onClick={() => p.navigate('Schedule')}>
                  Arrange the day <ArrowRight size={15} />
                </Button>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
export function taskForm(p: ViewProps) {
  if (!p.session) return;
  p.open(
    'Add preparation task',
    <Form
      onSave={async (fd) => {
        const s = p.session!;
        const copy = {
          ...s,
          tasks: [
            ...s.tasks,
            { id: uid(), title: text(fd, 'title'), done: false, critical: fd.has('critical') },
          ],
        };
        if (
          await p.commit(
            { type: 'session.save', session: copy, expectedVersion: s.version },
            'Task added.',
          )
        )
          p.close();
      }}
    >
      <Field label="Task">
        <input name="title" required maxLength={160} placeholder="Prepare classroom resources" />
      </Field>
      <label className="checkbox">
        <input name="critical" type="checkbox" /> This is essential before opening
      </label>
    </Form>,
  );
}
function nextSunday() {
  const d = new Date(today() + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
}
export function newSession(p: ViewProps, duplicate?: Session) {
  let date = nextSunday();
  if (duplicate) {
    const d = new Date(duplicate.date + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + 7);
    date = d.toISOString().slice(0, 10);
  }
  p.open(
    duplicate ? 'Duplicate programme' : 'Plan a Sunday',
    <Form
      saveLabel="Create Sunday"
      onSave={async (fd) => {
        const session: Session = {
          id: uid(),
          date: text(fd, 'date'),
          title: text(fd, 'title'),
          status: 'draft',
          version: 0,
          items: duplicate
            ? duplicate.items.map((i) => ({
                ...i,
                id: uid(),
                slots: i.slots.map((s) => ({ ...s, id: uid() })),
              }))
            : [],
          responses: {},
          tasks: duplicate
            ? duplicate.tasks.map((t) => ({ ...t, id: uid(), done: false }))
            : [
                {
                  id: uid(),
                  title: 'Registers and teaching resources ready',
                  done: false,
                  critical: true,
                },
                { id: uid(), title: 'Rooms and equipment prepared', done: false, critical: true },
                { id: uid(), title: 'Parent update reviewed', done: false, critical: false },
              ],
        };
        if (await p.commit({ type: 'session.save', session }, 'Sunday created.')) {
          p.setSessionId(session.id);
          p.close();
          p.navigate('Schedule');
        }
      }}
    >
      <div className="form-grid">
        <Field label="Sunday date">
          <input type="date" name="date" defaultValue={date} required />
        </Field>
        <Field label="Programme title">
          <input
            name="title"
            required
            defaultValue={duplicate?.title || 'Sunday Madrassa'}
            maxLength={160}
          />
        </Field>
      </div>
      <Warning>
        {duplicate
          ? 'Activities and staff allocations will be copied. Attendance confirmations reset for the new date.'
          : 'Start with a blank programme. Add the lessons and activities you need, at the times that suit this Sunday.'}
      </Warning>
    </Form>,
  );
}
function ActivityForm({ p, item }: { p: ViewProps; item?: ScheduleItem }) {
  const [groups, setGroups] = useState<string[]>(item?.groupIds || []);
  const [slotCount, setSlotCount] = useState(item?.slots.length || 1);
  const [kind, setKind] = useState(item?.kind || 'Lesson');
  return (
    <Form
      saveLabel={item ? 'Save activity' : 'Add activity'}
      onSave={async (fd) => {
        const s = p.session!;
        const selected = values(fd, 'groupIds');
        const needed = Number(text(fd, 'required'));
        const existing = item?.slots || [];
        const slots = Array.from({ length: needed }, (_, n) => ({
          id: existing[n]?.id || uid(),
          role: text(fd, `slotRole:${n}`) || text(fd, 'staffRole') || 'teacher',
          ...(text(fd, `slotGroup:${n}`) ? { groupId: text(fd, `slotGroup:${n}`) } : {}),
          ...(text(fd, `slotStaff:${n}`) ? { staffId: text(fd, `slotStaff:${n}`) } : {}),
        }));
        if (text(fd, 'kind') === 'Lesson')
          for (const slot of slots)
            if (slot.groupId && !selected.includes(slot.groupId)) selected.push(slot.groupId);
        const next: ScheduleItem = {
          id: item?.id || uid(),
          title: text(fd, 'title'),
          kind: text(fd, 'kind'),
          start: text(fd, 'start'),
          end: text(fd, 'end'),
          location: text(fd, 'location'),
          visibility: text(fd, 'visibility') as ScheduleItem['visibility'],
          groupIds: selected,
          instructions: text(fd, 'instructions'),
          slots,
        };
        const updated = {
          ...s,
          status: 'draft' as const,
          items: item ? s.items.map((i) => (i.id === item.id ? next : i)) : [...s.items, next],
        };
        if (
          await p.commit(
            { type: 'session.save', session: updated, expectedVersion: s.version },
            'Activity saved. Review and publish the programme.',
          )
        )
          p.close();
      }}
    >
      <div className="form-grid">
        <Field label="Activity title" full>
          <input
            name="title"
            required
            defaultValue={item?.title}
            placeholder="Urdu lessons, Jashan programme, assembly…"
            maxLength={160}
          />
        </Field>
        <Field label="Activity type">
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            {[
              'Lesson',
              'Jashan',
              'Majlis',
              'Salah',
              'Assembly',
              'Break',
              'Activity',
              'Examination',
              'Staff briefing',
              'Other',
            ].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Field>
        <Field label="Location">
          <input
            name="location"
            defaultValue={item?.location || ''}
            placeholder="Classrooms or main hall"
          />
        </Field>
        <Field label="Starts">
          <input name="start" type="time" required defaultValue={item?.start || '10:00'} />
        </Field>
        <Field label="Ends">
          <input name="end" type="time" required defaultValue={item?.end || '10:40'} />
        </Field>
        <Field label="Visible to">
          <select name="visibility" defaultValue={item?.visibility || 'all'}>
            <option value="all">Everyone</option>
            <option value="staff">Staff only</option>
            <option value="parents">Parents</option>
            <option value="groups">Selected teaching groups</option>
          </select>
        </Field>
        <Field label="Required staff">
          <input
            name="required"
            type="number"
            min="0"
            max="50"
            required
            value={slotCount}
            onChange={(e) => setSlotCount(Number(e.target.value))}
          />
        </Field>
        <Field label="Staff responsibility">
          <select name="staffRole" defaultValue={item?.slots[0]?.role || 'teacher'}>
            <option value="teacher">Teacher</option>
            <option value="assistant">Teaching assistant</option>
            <option value="supervisor">Supervisor</option>
          </select>
        </Field>
        <Field label="Instructions" full>
          <textarea
            name="instructions"
            rows={3}
            defaultValue={item?.instructions}
            placeholder="Anything staff or parents should know?"
          />
        </Field>
      </div>
      <div
        onChange={(e) => {
          const selected = Array.from(
            e.currentTarget.querySelectorAll<HTMLInputElement>('input[name=groupIds]:checked'),
          ).map((x) => x.value);
          setGroups(selected);
          if (kind === 'Lesson' && selected.length > slotCount) setSlotCount(selected.length);
        }}
      >
        <GroupChecks data={p.data} selected={item?.groupIds} />
      </div>
      <fieldset className="slot-fields">
        <legend>Planned staff allocations</legend>
        <p className="small muted">
          Allocate regular duties before asking staff to confirm. Unconfirmed staff remain visible
          as coverage gaps.
        </p>
        {Array.from({ length: slotCount }, (_, n) => (
          <div className="slot-row" key={n}>
            <span className="eyebrow">Duty {n + 1}</span>
            <div className="form-grid">
              <Field label="Teaching group">
                <select
                  name={`slotGroup:${n}`}
                  defaultValue={item?.slots[n]?.groupId || groups[n] || ''}
                >
                  <option value="">General supervision</option>
                  {p.data.groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {groupLabel(p, g.id)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Responsibility">
                <select name={`slotRole:${n}`} defaultValue={item?.slots[n]?.role || 'teacher'}>
                  <option value="teacher">Teacher</option>
                  <option value="assistant">Teaching assistant</option>
                  <option value="supervisor">Supervisor</option>
                </select>
              </Field>
              <Field label="Assigned staff" full>
                <select name={`slotStaff:${n}`} defaultValue={item?.slots[n]?.staffId || ''}>
                  <option value="">Unassigned — arrange later</option>
                  {p.data.staff
                    .filter((st) => st.active)
                    .map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
          </div>
        ))}
      </fieldset>
      <Warning>
        Parallel activities are allowed. Staffing conflicts are checked against their actual start
        and end times. Changing an activity returns the programme to draft.
      </Warning>
    </Form>
  );
}
export function Schedule(p: ViewProps) {
  const s = p.session;
  const { value: coverage, error } = useCoverage(p, 'planned', 'working');
  const closed = !!s && ['cancelled', 'completed'].includes(s.status);
  return (
    <>
      <Heading
        title="A Sunday, your way"
        description="Arrange lessons, celebrations and everything in between."
        actions={
          <>
            <SessionSelect {...p} />
            <Button variant="primary" onClick={() => newSession(p)}>
              <Plus size={16} /> New Sunday
            </Button>
          </>
        }
      />
      {!s ? (
        <Empty
          title="Start with a blank programme"
          action={<Button onClick={() => newSession(p)}>Create a Sunday</Button>}
        />
      ) : (
        <>
          <div className="programme-toolbar">
            <div>
              <Badge value={s.status} />
              <span>
                {dateText(s.date)} · Revision {s.version}
              </span>
            </div>
            <div className="inline-actions">
              <Button small disabled={!s.items.length} onClick={() => downloadCalendar(s)}>
                <Download size={14} /> Export calendar
              </Button>
              <Button small onClick={() => newSession(p, s)}>
                <Copy size={14} /> Duplicate
              </Button>
              {!closed &&
                (s.status !== 'published' ? (
                  <Button
                    small
                    variant="primary"
                    disabled={p.busy || !s.items.length}
                    onClick={() =>
                      p.commit(
                        { type: 'session.publish', sessionId: s.id, expectedVersion: s.version },
                        'Programme published.',
                      )
                    }
                  >
                    <Send size={14} /> Publish programme
                  </Button>
                ) : (
                  <Button
                    small
                    onClick={() =>
                      p.commit(
                        {
                          type: 'session.save',
                          session: { ...s, status: 'draft' },
                          expectedVersion: s.version,
                        },
                        'Programme returned to draft. The last published programme stays visible until you publish your changes.',
                      )
                    }
                  >
                    <FilePenLine size={14} /> Edit a new revision
                  </Button>
                ))}
            </div>
          </div>
          {!closed && (
            <Warning>
              Schedule changes and cover assignments here are saved to the draft. Publish the
              programme when it is ready. For cover on the published Sunday, use Staff & cover.
            </Warning>
          )}
          {s.status === 'cancelled' && (
            <Warning>
              This Sunday is cancelled. Review and publish the cancellation notice in Communications
              so families and staff receive the update.
            </Warning>
          )}
          <div className="dashboard-grid">
            <Panel
              title={s.title}
              description="Each activity has its own time, audience and staff requirements."
              action={
                !closed ? (
                  <Button
                    small
                    variant="primary"
                    onClick={() => p.open('Add an activity', <ActivityForm p={p} />)}
                  >
                    <Plus size={15} /> Add activity
                  </Button>
                ) : undefined
              }
            >
              <SundayCalendar
                p={p}
                date={s.date}
                mode="working"
                onEdit={
                  !closed
                    ? (item) => p.open('Edit activity', <ActivityForm p={p} item={item} />)
                    : undefined
                }
                onRemove={
                  closed
                    ? undefined
                    : (item) =>
                        p.open(
                          'Remove activity',
                          <Confirm
                            message={`Remove “${item.title}” and its staffing slots from this programme?`}
                            label="Remove activity"
                            onCancel={p.close}
                            onConfirm={async () => {
                              if (
                                await p.commit(
                                  {
                                    type: 'session.save',
                                    session: {
                                      ...s,
                                      status: 'draft',
                                      items: s.items.filter((i) => i.id !== item.id),
                                    },
                                    expectedVersion: s.version,
                                  },
                                  'Activity removed.',
                                )
                              )
                                p.close();
                            }}
                          />,
                        )
                }
              />
            </Panel>
            <div className="stack">
              {!closed && (
                <Panel
                  title="Draft staffing overview"
                  description={`${coverage?.covered ?? 0} of ${coverage?.required ?? 0} duties covered`}
                >
                  {error ? (
                    <div className="notice danger">{error}</div>
                  ) : (
                    <Gaps p={p} coverage={coverage} target="working" limit={99} />
                  )}
                </Panel>
              )}
              <Panel title="Programme tools">
                <div className="panel-body stack">
                  {!closed && (
                    <Button onClick={() => taskForm(p)}>
                      <ClipboardCheck size={16} /> Add a preparation task
                    </Button>
                  )}
                  <p className="small muted">
                    Calendar files use UK local time. Re-download after schedule changes to update
                    your calendar.
                  </p>
                  {!closed && s.date >= today() && (
                    <Button
                      variant="danger"
                      onClick={() =>
                        p.open(
                          'Cancel this Sunday',
                          <Form
                            saveLabel="Cancel Sunday and prepare notice"
                            onSave={async (fd) => {
                              if (
                                await p.commit(
                                  {
                                    type: 'session.cancel',
                                    sessionId: s.id,
                                    expectedVersion: s.version,
                                    reason: text(fd, 'reason'),
                                  },
                                  'Sunday cancelled. A notice draft is ready in Communications.',
                                )
                              )
                                p.close();
                            }}
                          >
                            <Warning>
                              Cancelling closes this programme and prepares a notice for families
                              and staff. Review and publish that draft in Communications to send the
                              update.
                            </Warning>
                            <Field label="Reason for cancellation">
                              <textarea
                                name="reason"
                                rows={4}
                                required
                                maxLength={1000}
                                placeholder="Explain the cancellation clearly for parents and staff."
                              />
                            </Field>
                            <label className="checkbox">
                              <input type="checkbox" required />
                              Cancel the programme for {dateText(s.date)}.
                            </label>
                          </Form>,
                        )
                      }
                    >
                      Cancel Sunday
                    </Button>
                  )}
                  {s.status === 'draft' && (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        p.open(
                          'Delete an unpublished draft',
                          <Confirm
                            message={`Delete the unpublished programme for ${dateText(s.date)}? A Sunday that has already been published or has attendance records cannot be deleted.`}
                            label="Delete draft"
                            onCancel={p.close}
                            onConfirm={async () => {
                              if (
                                await p.commit(
                                  {
                                    type: 'session.delete',
                                    sessionId: s.id,
                                    expectedVersion: s.version,
                                  },
                                  'Programme deleted.',
                                )
                              )
                                p.close();
                            }}
                          />,
                        )
                      }
                    >
                      Delete unpublished draft
                    </Button>
                  )}
                </div>
              </Panel>
            </div>
          </div>
        </>
      )}
    </>
  );
}
export function StaffView(p: ViewProps) {
  const [filter, setFilter] = useState('all');
  const [mode, setMode] = useState<'planned' | 'live'>('planned');
  const { operations, target, pendingDraft } = operationalContext(p);
  const { value: coverage, error } = useCoverage(operations, mode, target);
  const s = operations.session;
  const closed = !!s && ['cancelled', 'completed'].includes(s.status);
  const staff = p.data.staff.filter(
    (staff) => filter === 'all' || (s?.responses[staff.id]?.availability || 'pending') === filter,
  );
  const unlinkedAccounts = (p.data.accounts || []).filter(
    (account) =>
      (account.roles.includes('teacher') || account.roles.includes('admin')) &&
      !p.data.staff.some((staff) => staff.userId === account.id),
  );
  return (
    <>
      <Heading
        title="People who make Sunday happen"
        description="Confirmations, arrival and the right cover, in one place."
        actions={
          <>
            <SessionSelect {...operations} />
            {!!unlinkedAccounts.length && (
              <Button onClick={() => p.open('Link an existing staff account', <StaffForm p={p} />)}>
                Link existing account
              </Button>
            )}
            <Button
              variant="primary"
              onClick={() => p.open('Create a teacher account', <StaffAccountForm p={p} />)}
            >
              <Plus size={16} /> Add staff
            </Button>
          </>
        }
      />
      <OperationalProgramme session={s} target={target} pendingDraft={pendingDraft} />
      <div className="filter-row">
        <div className="tabs">
          {['all', 'pending', 'confirmed', 'unavailable'].map((f) => (
            <button className={filter === f ? 'active' : ''} key={f} onClick={() => setFilter(f)}>
              {display(f)}
            </button>
          ))}
        </div>
        <span className="muted small">{staff.length} staff members</span>
      </div>
      <Panel
        title="Staff register"
        description="Confirming availability does not check someone in."
      >
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Staff member</th>
                <th>Availability</th>
                <th>Arrival</th>
                <th>Assigned duties</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {staff.map((st) => {
                const r = s?.responses[st.id] || {
                  availability: 'pending',
                  arrival: 'not_arrived',
                };
                return (
                  <tr key={st.id}>
                    <td>
                      <div className="person">
                        <span className="avatar">{initials(st.name)}</span>
                        <div>
                          <b>{st.name}</b>
                          <small>{st.approvedRoles.join(' · ')}</small>
                        </div>
                      </div>
                    </td>
                    <td>
                      <select
                        aria-label={`${st.name} availability`}
                        disabled={!s || closed || p.busy}
                        value={r.availability}
                        onChange={(e) =>
                          p.commit(
                            {
                              type: 'response.save',
                              sessionId: s!.id,
                              staffId: st.id,
                              response: { ...r, availability: e.target.value as Availability },
                            },
                            'Availability updated.',
                          )
                        }
                      >
                        {['pending', 'confirmed', 'tentative', 'unavailable', 'available'].map(
                          (v) => (
                            <option key={v} value={v}>
                              {display(v)}
                            </option>
                          ),
                        )}
                      </select>
                    </td>
                    <td>
                      <select
                        aria-label={`${st.name} arrival`}
                        disabled={!s || closed || p.busy}
                        value={r.arrival}
                        onChange={(e) =>
                          p.commit(
                            {
                              type: 'response.save',
                              sessionId: s!.id,
                              staffId: st.id,
                              response: { ...r, arrival: e.target.value as Arrival },
                            },
                            'Arrival updated.',
                          )
                        }
                      >
                        {['not_arrived', 'checked_in', 'late', 'checked_out', 'no_show'].map(
                          (v) => (
                            <option key={v} value={v}>
                              {display(v)}
                            </option>
                          ),
                        )}
                      </select>
                    </td>
                    <td>
                      {s?.items.reduce(
                        (n, i) => n + i.slots.filter((s) => s.staffId === st.id).length,
                        0,
                      ) || 0}
                    </td>
                    <td>
                      <Button
                        small
                        onClick={() => p.open('Staff profile', <StaffForm p={p} staff={st} />)}
                      >
                        Manage
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!staff.length && <Empty title="No staff match this view" />}
      </Panel>
      {s && (
        <Panel
          title="Resolve cover gaps"
          action={
            <div className="segmented">
              <button
                className={mode === 'planned' ? 'active' : ''}
                onClick={() => setMode('planned')}
              >
                Planning
              </button>
              <button className={mode === 'live' ? 'active' : ''} onClick={() => setMode('live')}>
                Live arrivals
              </button>
            </div>
          }
        >
          {error ? (
            <div className="notice danger">{error}</div>
          ) : (
            <Gaps p={operations} coverage={coverage} target={target} limit={99} />
          )}
        </Panel>
      )}
    </>
  );
}
function StaffForm({ p, staff }: { p: ViewProps; staff?: Staff }) {
  const accounts = (p.data.accounts || []).filter(
    (account) =>
      account.id === staff?.userId ||
      ((account.roles.includes('teacher') || account.roles.includes('admin')) &&
        !p.data.staff.some((linked) => linked.userId === account.id)),
  );
  return (
    <Form
      onSave={async (fd) => {
        const next: Staff = {
          id: staff?.id || uid(),
          userId: text(fd, 'userId'),
          name: text(fd, 'name'),
          email: text(fd, 'email'),
          phone: text(fd, 'phone'),
          active: fd.has('active'),
          approvedRoles: values(fd, 'approvedRoles'),
          approvedGroups: values(fd, 'groupIds'),
          safeguardingCleared: fd.has('clearance'),
          clearanceExpires: text(fd, 'expiry') || undefined,
        };
        if (await p.commit({ type: 'staff.save', staff: next }, 'Staff profile saved.')) p.close();
      }}
    >
      <div className="form-grid">
        <Field label="Full name">
          <input name="name" defaultValue={staff?.name} required />
        </Field>
        <Field label="Email">
          <input name="email" type="email" defaultValue={staff?.email} required />
        </Field>
        <Field label="Phone">
          <input name="phone" type="tel" defaultValue={staff?.phone} />
        </Field>
        <Field label="Linked account">
          <select name="userId" required defaultValue={staff?.userId || ''}>
            <option value="">Choose staff account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.email}
              </option>
            ))}
            {staff && !accounts.some((a) => a.id === staff.userId) && (
              <option value={staff.userId}>{staff.name}</option>
            )}
          </select>
        </Field>
        <Field label="Clearance review date">
          <input type="date" name="expiry" defaultValue={staff?.clearanceExpires?.slice(0, 10)} />
        </Field>
      </div>
      <div className="inline-actions">
        <label className="checkbox">
          <input name="active" type="checkbox" defaultChecked={staff?.active ?? true} />
          Active member of staff
        </label>
        <label className="checkbox">
          <input name="clearance" type="checkbox" defaultChecked={staff?.safeguardingCleared} />
          Approved safeguarding clearance recorded
        </label>
      </div>
      <fieldset>
        <legend>Approved responsibilities</legend>
        <div className="inline-actions">
          {['teacher', 'assistant', 'supervisor'].map((r) => (
            <label className="checkbox" key={r}>
              <input
                name="approvedRoles"
                type="checkbox"
                value={r}
                defaultChecked={staff?.approvedRoles.includes(r) ?? false}
              />
              {display(r)}
            </label>
          ))}
        </div>
      </fieldset>
      <GroupChecks data={p.data} selected={staff?.approvedGroups} />
      {!accounts.length && !staff && (
        <Warning>
          Every eligible account already has a staff profile. Use Add staff to create a teacher
          account, or manage an existing profile from the staff register.
        </Warning>
      )}
    </Form>
  );
}
export function Classes(p: ViewProps) {
  const [subject, setSubject] = useState('all');
  return (
    <>
      <Heading
        title={p.role === 'admin' ? 'Every class, connected' : 'Your teaching groups'}
        description="Independent progress in Urdu, Arabic and Islamic Studies."
      />
      <div className="tabs">
        {[{ id: 'all', name: 'All subjects' }, ...p.data.subjects].map((s) => (
          <button
            key={s.id}
            className={subject === s.id ? 'active' : ''}
            onClick={() => setSubject(s.id)}
          >
            {s.name}
          </button>
        ))}
      </div>
      {p.data.subjects
        .filter((s) => subject === 'all' || s.id === subject)
        .map((s) => (
          <section key={s.id} className="subject-section">
            <div className="section-label">
              <span className={`subject-dot ${s.id}`} />
              <h2>{s.name}</h2>
              <small>{p.data.groups.filter((g) => g.subjectId === s.id).length} groups</small>
            </div>
            <div className="class-grid">
              {p.data.groups
                .filter((g) => g.subjectId === s.id)
                .map((g) => {
                  const students = p.data.students.filter((st) => st.groupIds.includes(g.id));
                  return (
                    <button
                      key={g.id}
                      className="class-card"
                      onClick={() =>
                        p.open(`${s.name} · ${g.name}`, <GroupDetail p={p} groupId={g.id} />)
                      }
                    >
                      <span className={`class-icon ${s.id}`}>
                        <BookOpen size={23} />
                      </span>
                      <span className="eyebrow">{s.name}</span>
                      <h3>{g.name}</h3>
                      <p>
                        <Users size={14} />
                        {students.length} students
                      </p>
                      <span className="card-link">
                        Open class <ArrowRight size={15} />
                      </span>
                    </button>
                  );
                })}
            </div>
          </section>
        ))}
    </>
  );
}
export function GroupDetail({ p, groupId }: { p: ViewProps; groupId: string }) {
  const students = p.data.students.filter((s) => s.groupIds.includes(groupId));
  return (
    <div className="stack">
      <p className="muted">
        {students.length} students · {p.data.lessons.filter((l) => l.groupId === groupId).length}{' '}
        lesson plans
      </p>
      {students.map((s) => (
        <div className="person-row" key={s.id}>
          <span className="avatar">{initials(s.name)}</span>
          <div>
            <b>{s.name}</b>
            <small>{s.groupIds.map((id) => groupLabel(p, id)).join(' · ')}</small>
          </div>
          <Badge value={s.active ? 'active' : 'inactive'} />
        </div>
      ))}
      <Button
        onClick={() => {
          p.close();
          p.navigate('Registers');
        }}
      >
        <ClipboardCheck size={16} /> Open attendance registers
      </Button>
    </div>
  );
}
export function StudentForm({ p, student }: { p: ViewProps; student?: Student }) {
  const accounts = p.data.accounts || [];
  return (
    <Form
      onSave={async (fd) => {
        const next: Student = {
          id: student?.id || uid(),
          name: text(fd, 'name'),
          dateOfBirth: text(fd, 'dateOfBirth') || undefined,
          guardianIds: values(fd, 'guardianIds'),
          groupIds: values(fd, 'groupIds'),
          emergencyContact: text(fd, 'emergencyContact'),
          active: fd.has('active'),
        };
        if (await p.commit({ type: 'student.save', student: next }, 'Student profile saved.'))
          p.close();
      }}
    >
      <div className="form-grid">
        <Field label="Student name">
          <input name="name" required defaultValue={student?.name} />
        </Field>
        <Field label="Date of birth">
          <input name="dateOfBirth" type="date" max={today()} defaultValue={student?.dateOfBirth} />
        </Field>
        <Field label="Emergency contact" full>
          <input
            name="emergencyContact"
            defaultValue={student?.emergencyContact}
            placeholder="Name and telephone number"
          />
        </Field>
      </div>
      <label className="checkbox">
        <input name="active" type="checkbox" defaultChecked={student?.active ?? true} />
        Currently enrolled
      </label>
      <fieldset>
        <legend>Linked parent accounts</legend>
        {accounts
          .filter((a) => a.roles.includes('parent'))
          .map((a) => (
            <label className="checkbox" key={a.id}>
              <input
                type="checkbox"
                name="guardianIds"
                value={a.id}
                defaultChecked={student?.guardianIds.includes(a.id)}
              />
              {a.name} <small>{a.email}</small>
            </label>
          ))}
        {!accounts.some((a) => a.roles.includes('parent')) && (
          <p className="muted">
            No parent accounts available. Secure account onboarding is required before linking a
            guardian.
          </p>
        )}
      </fieldset>
      <GroupChecks data={p.data} selected={student?.groupIds} />
    </Form>
  );
}
export function Students(p: ViewProps) {
  const [query, setQuery] = useState('');
  const list = p.data.students.filter((s) => s.name.toLowerCase().includes(query.toLowerCase()));
  return (
    <>
      <Heading
        title={p.role === 'parent' ? 'Your children' : 'Students & families'}
        description={
          p.role === 'parent'
            ? 'One place for each child’s Madrassa life.'
            : 'A single record, with independent groups for each subject.'
        }
        actions={
          p.role === 'admin' ? (
            <Button
              variant="primary"
              onClick={() => p.open('Add a student', <StudentForm p={p} />)}
            >
              <Plus size={16} /> Add student
            </Button>
          ) : undefined
        }
      />
      <input
        className="search-input"
        aria-label="Search students"
        placeholder="Search students by name…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="student-grid">
        {list.map((s) => (
          <Panel
            key={s.id}
            title={s.name}
            action={<span className="avatar">{initials(s.name)}</span>}
          >
            <div className="panel-body stack">
              <div className="subject-tags">
                {s.groupIds.map((g) => (
                  <span className="pill" key={g}>
                    {groupLabel(p, g)}
                  </span>
                ))}
              </div>
              <Badge value={s.active ? 'active' : 'inactive'} />
              {p.role === 'parent' && (
                <Button
                  small
                  onClick={() =>
                    p.open('Report a child’s absence', <AbsenceForm p={p} student={s} />)
                  }
                >
                  Report absence
                </Button>
              )}
              {p.role === 'admin' ? (
                <Button
                  small
                  onClick={() => p.open('Student profile', <StudentForm p={p} student={s} />)}
                >
                  Manage profile <ArrowRight size={14} />
                </Button>
              ) : (
                <Button
                  small
                  onClick={() =>
                    p.open(
                      `${s.name} · Learning progress`,
                      <div className="stack">
                        {p.data.assessments
                          .filter((a) => a.studentId === s.id)
                          .map((a) => (
                            <div className="list-item" key={a.id}>
                              <b>{a.title}</b>
                              <p>
                                {a.score} / {a.maximum} · {groupLabel(p, a.groupId)}
                              </p>
                              <p>{a.feedback}</p>
                            </div>
                          ))}
                        {!p.data.assessments.some((a) => a.studentId === s.id) && (
                          <Empty title="No assessments published yet" />
                        )}
                      </div>,
                    )
                  }
                >
                  Learning progress <ArrowRight size={14} />
                </Button>
              )}
            </div>
          </Panel>
        ))}
      </div>
      {!list.length && <Empty title="No students found" />}
    </>
  );
}
export function Registers(p: ViewProps) {
  const [groupId, setGroupId] = useState(p.data.groups[0]?.id || '');
  const [marks, setMarks] = useState<Record<string, Attendance['status']>>({});
  const [dirty, setDirty] = useState(false);
  const registerKey = `${p.session?.id || ''}:${groupId}`;
  const activeKey = useRef(registerKey);
  useEffect(() => {
    if (activeKey.current !== registerKey) {
      activeKey.current = registerKey;
      setDirty(false);
    } else if (dirty) return;
    setMarks(
      Object.fromEntries(
        p.data.attendance
          .filter((a) => a.sessionId === p.session?.id && a.groupId === groupId)
          .map((a) => [a.studentId, a.status]),
      ),
    );
  }, [registerKey, groupId, p.session?.id, p.data.attendance, dirty]);
  const students = p.data.students.filter((s) => s.active && s.groupIds.includes(groupId));
  const change = (id: string, status: Attendance['status']) => {
    setDirty(true);
    setMarks((m) => ({ ...m, [id]: status }));
  };
  const closed = p.session?.status === 'cancelled';
  return (
    <>
      <Heading
        title="Class registers"
        description="Record attendance for each subject group, each Sunday."
        actions={<SessionSelect {...p} />}
      />
      <div className="filter-row">
        <label className="field">
          <span>Teaching group</span>
          <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
            {p.data.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {groupLabel(p, g.id)}
              </option>
            ))}
          </select>
        </label>
        <Button
          disabled={!p.session || !students.length || closed}
          onClick={() => {
            setDirty(true);
            setMarks(Object.fromEntries(students.map((s) => [s.id, 'present'])));
          }}
        >
          Mark all present
        </Button>
        {dirty && <Badge value="draft">Unsaved register</Badge>}
      </div>
      <Panel
        title="Student attendance"
        description={p.session ? dateText(p.session.date) : 'Choose a Sunday'}
        action={
          <Button
            variant="primary"
            disabled={p.busy || !p.session || !Object.keys(marks).length || closed}
            onClick={async () => {
              const records: Attendance[] = students
                .filter((s) => marks[s.id])
                .map((s) => ({
                  id:
                    p.data.attendance.find(
                      (a) =>
                        a.studentId === s.id &&
                        a.groupId === groupId &&
                        a.sessionId === p.session!.id,
                    )?.id || uid(),
                  sessionId: p.session!.id,
                  groupId,
                  studentId: s.id,
                  status: marks[s.id],
                  note:
                    p.data.attendance.find(
                      (a) =>
                        a.studentId === s.id &&
                        a.groupId === groupId &&
                        a.sessionId === p.session!.id,
                    )?.note || '',
                  recordedBy: p.data.actor.id,
                }));
              if (await p.commit({ type: 'attendance.save', records }, 'Register saved.'))
                setDirty(false);
            }}
          >
            <CheckCheck size={16} /> Save register
          </Button>
        }
      >
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Attendance</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div className="person">
                      <span className="avatar small">{initials(s.name)}</span>
                      <div>
                        <b>{s.name}</b>
                        {p.data.attendance.find(
                          (a) =>
                            a.studentId === s.id &&
                            a.groupId === groupId &&
                            a.sessionId === p.session?.id,
                        )?.note && (
                          <small>
                            {
                              p.data.attendance.find(
                                (a) =>
                                  a.studentId === s.id &&
                                  a.groupId === groupId &&
                                  a.sessionId === p.session?.id,
                              )?.note
                            }
                          </small>
                        )}
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="attendance-options">
                      {(['present', 'absent', 'late', 'excused'] as const).map((st) => (
                        <button
                          disabled={closed}
                          aria-pressed={marks[s.id] === st}
                          className={marks[s.id] === st ? `selected ${st}` : ''}
                          key={st}
                          onClick={() => change(s.id, st)}
                        >
                          {display(st)}
                        </button>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!students.length && <Empty title="No enrolled students in this group" />}
      </Panel>
    </>
  );
}
