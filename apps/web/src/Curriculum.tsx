import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  History,
  Link2,
  LoaderCircle,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AmfClient,
  academicYearForDate,
  planMatchesActivity,
  type LessonPlan,
  type LessonPlanInput,
  type Session,
} from '@amf/contracts';
import {
  BAND_COURSES,
  MODULES,
  bandForGroup,
  lessonById,
  lessonsForGroup,
  type CurriculumLesson,
} from '../../../packages/curriculum/index';
import {
  Badge,
  Button,
  Empty,
  Field,
  Heading,
  Modal,
  Panel,
  dateText,
  today,
  uid,
  type PlanNavigation,
  type ViewProps,
} from './ui';

const FILE_LIMIT = 8 * 1024 * 1024;
const MIME_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  txt: 'text/plain',
  csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
type Dialog =
  | { kind: 'view' | 'edit' | 'complete' | 'reopen'; planId: string }
  | { kind: 'new'; seed: Partial<LessonPlanInput> }
  | { kind: 'year' };

const planInput = (plan: LessonPlan): LessonPlanInput => ({
  id: plan.id,
  groupId: plan.groupId,
  academicYear: plan.academicYear,
  curriculumLessonId: plan.curriculumLessonId,
  title: plan.title,
  plannedDate: plan.plannedDate,
  period: plan.period,
  sessionId: plan.sessionId,
  itemId: plan.itemId,
  objectives: plan.objectives,
  activities: plan.activities,
  preparation: plan.preparation,
  coverNotes: plan.coverNotes,
  links: plan.links,
});
const groupLabel = (p: ViewProps, id: string) => {
  const group = p.data.groups.find((g) => g.id === id);
  const subject = p.data.subjects.find((s) => s.id === group?.subjectId);
  return group ? (subject?.name || '') + ' · ' + group.name : 'Class';
};
const yearLabel = (year: string) => year.slice(0, 4) + '/' + year.slice(-2);
const yearBounds = (year: string) => ({
  start: year.slice(0, 4) + '-09-01',
  end: year.slice(-4) + '-08-31',
});
const operationalSessions = (p: ViewProps): Session[] =>
  p.data.sessions.map(
    (working) =>
      p.data.publishedSessions?.find((published) => published.id === working.id) ?? working,
  );
const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? Math.max(1, Math.ceil(bytes / 1024)) + ' KB'
    : (bytes / (1024 * 1024)).toFixed(1) + ' MB';
function safeLink(value: string | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
function External({ url, children }: { url?: string; children: React.ReactNode }) {
  const href = safeLink(url);
  return href ? (
    <a className="curriculum-external" href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <ExternalLink size={13} />
    </a>
  ) : null;
}
function TopicLinks({ lesson }: { lesson: CurriculumLesson }) {
  return (
    <div className="curriculum-resource-links">
      <External url={lesson.moduleUrl}>Module</External>
      <External url={lesson.lessonUrl}>Lesson</External>
      <External url={lesson.resourceUrl}>Teaching resource</External>
      {!lesson.lessonUrl && (
        <span className="small muted">Use the module page to find this lesson.</span>
      )}
    </div>
  );
}
function datePlus(value: string, days: number) {
  const date = new Date(value + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function firstSunday(year: string) {
  const bounds = yearBounds(year);
  const from = today() >= bounds.start && today() <= bounds.end ? today() : bounds.start;
  const day = new Date(from + 'T12:00:00Z').getUTCDay();
  return datePlus(from, (7 - day) % 7);
}

export default function Curriculum(
  p: ViewProps & {
    intent?: { key: number; value: PlanNavigation } | null;
  },
) {
  const allowedGroups = useMemo(
    () =>
      new Set([
        ...(p.data.editablePlanGroupIds || []),
        ...(p.data.lessonPlans || []).map((plan) => plan.groupId),
      ]),
    [p.data.editablePlanGroupIds, p.data.lessonPlans],
  );
  const groups = p.data.groups.filter((g) => allowedGroups.has(g.id));
  const [groupId, setGroupId] = useState(
    () =>
      p.intent?.value.groupId ||
      groups.find((g) => g.subjectId === 'islamic-studies')?.id ||
      groups[0]?.id ||
      '',
  );
  const [year, setYear] = useState(p.intent?.value.academicYear || academicYearForDate(today()));
  const [tab, setTab] = useState<'plan' | 'catalogue'>('plan');
  const [moduleId, setModuleId] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState('');
  const consumed = useRef<number | undefined>(undefined);
  const plans = p.data.lessonPlans || [];
  const canEditClass = (p.data.editablePlanGroupIds || []).includes(groupId);
  const band = bandForGroup(groupId);
  const lessons = lessonsForGroup(groupId);
  const classPlans = plans.filter((plan) => plan.groupId === groupId && plan.academicYear === year);
  const completedTopics = new Set(
    classPlans
      .filter((plan) => plan.status === 'taught')
      .map((plan) => plan.curriculumLessonId)
      .filter(Boolean),
  );
  const selectedPlan =
    dialog && 'planId' in dialog ? plans.find((plan) => plan.id === dialog.planId) : undefined;
  const years = [
    ...new Set([
      academicYearForDate(today()),
      ...plans.map((plan) => plan.academicYear),
      year,
      ...[-1, 1, 2].map((offset) => {
        const current = Number(academicYearForDate(today()).slice(0, 4)) + offset;
        return String(current) + '-' + String(current + 1);
      }),
    ]),
  ].sort();

  useEffect(() => {
    if (groupId && !allowedGroups.has(groupId)) {
      setGroupId(groups[0]?.id || '');
      setDialog(null);
    } else if (!groupId && groups.length) setGroupId(groups[0]!.id);
  }, [allowedGroups, groupId, groups]);
  useEffect(() => {
    const intent = p.intent;
    if (!intent || consumed.current === intent.key) return;
    consumed.current = intent.key;
    if (intent.value.groupId && allowedGroups.has(intent.value.groupId))
      setGroupId(intent.value.groupId);
    if (intent.value.academicYear) setYear(intent.value.academicYear);
    setTab('plan');
    if (intent.value.planId) setDialog({ kind: 'view', planId: intent.value.planId });
    else if (intent.value.plannedDate && intent.value.groupId)
      setDialog({
        kind: 'new',
        seed: {
          groupId: intent.value.groupId,
          academicYear: intent.value.academicYear || academicYearForDate(intent.value.plannedDate),
          plannedDate: intent.value.plannedDate,
          period: intent.value.period || 1,
          sessionId: intent.value.sessionId,
          itemId: intent.value.itemId,
        },
      });
  }, [p.intent, allowedGroups]);
  useEffect(() => {
    if (dialog && 'planId' in dialog && !selectedPlan) {
      setDialog(null);
      setNotice(
        'This plan is no longer available in your workspace. The class view has been refreshed.',
      );
    }
  }, [dialog, selectedPlan]);
  const dialogIdentity = dialog
    ? dialog.kind + ('planId' in dialog ? ':' + dialog.planId : '')
    : '';
  useEffect(() => {
    p.clearActionError?.();
  }, [dialogIdentity]);

  if (p.role === 'parent') return <Empty title="Teaching plans are for staff" />;
  const newPlan = (lesson?: CurriculumLesson) =>
    setDialog({
      kind: 'new',
      seed: {
        groupId,
        academicYear: year,
        period: 1,
        ...(lesson ? { curriculumLessonId: lesson.id, title: lesson.title } : {}),
      },
    });
  const filtered = classPlans
    .filter(
      (plan) =>
        (status === 'all' ||
          (status === 'unscheduled'
            ? !plan.plannedDate && plan.status === 'planned'
            : plan.status === status)) &&
        (!search ||
          (plan.title + ' ' + (lessonById(plan.curriculumLessonId || '')?.code || ''))
            .toLowerCase()
            .includes(search.toLowerCase())),
    )
    .sort(
      (a, b) =>
        (a.plannedDate || '9999').localeCompare(b.plannedDate || '9999') ||
        a.period - b.period ||
        a.title.localeCompare(b.title),
    );
  const upcoming = classPlans
    .filter((plan) => plan.status === 'planned' && plan.plannedDate && plan.plannedDate >= today())
    .sort((a, b) => a.plannedDate!.localeCompare(b.plannedDate!))[0];
  const activeModule = MODULES.find((module) => module.id === moduleId)!;
  const moduleLessons = lessons.filter((lesson) =>
    search
      ? (lesson.title + ' ' + lesson.code).toLowerCase().includes(search.toLowerCase())
      : lesson.moduleNumber === moduleId,
  );
  const openExisting = (plan: LessonPlan) => setDialog({ kind: 'view', planId: plan.id });

  return (
    <>
      <Heading
        title="Curriculum & lesson plans"
        eyebrow="Teaching with continuity"
        description="Plan the year, record what was taught and leave everything the next teacher needs."
        actions={
          <>
            {canEditClass && (
              <Button onClick={() => setDialog({ kind: 'year' })} disabled={!band}>
                <CalendarDays size={16} /> Plan the year
              </Button>
            )}
            {canEditClass && (
              <Button variant="primary" onClick={() => newPlan()}>
                <Plus size={16} /> New lesson plan
              </Button>
            )}
          </>
        }
      />
      {!groups.length ? (
        <Empty
          title="Your teaching classes will appear here"
          description="An administrator can assign your classes. Published cover assignments give access to the relevant lesson plans."
        />
      ) : (
        <>
          <div className="curriculum-toolbar">
            <Field label="Planning class">
              <select
                value={groupId}
                onChange={(event) => {
                  setGroupId(event.target.value);
                  setSearch('');
                  setModuleId(1);
                  setDialog(null);
                }}
              >
                {groups.map((group) => (
                  <option value={group.id} key={group.id}>
                    {groupLabel(p, group.id)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Academic year" hint="September to August">
              <select
                value={year}
                onChange={(event) => {
                  setYear(event.target.value);
                  setDialog(null);
                }}
              >
                {years.map((value) => (
                  <option value={value} key={value}>
                    {yearLabel(value)}
                  </option>
                ))}
              </select>
            </Field>
            <div className="curriculum-scope">
              <BookOpen size={21} />
              <div>
                <strong>{band ? 'Tarbiyah · Band ' + band : 'Class teaching plan'}</strong>
                <p>
                  {canEditClass
                    ? 'This class has its own plan and completion record.'
                    : 'Your assigned cover plans. Open a plan for its teaching resources.'}
                </p>
              </div>
            </div>
          </div>
          {notice && (
            <div className="notice" role="status">
              {notice}
              <Button
                small
                variant="ghost"
                onClick={() => setNotice('')}
                aria-label="Dismiss curriculum message"
              >
                <X size={14} />
              </Button>
            </div>
          )}
          <div className="curriculum-summary">
            <div>
              <span>Lessons planned</span>
              <strong>{classPlans.filter((plan) => plan.status === 'planned').length}</strong>
              <small>In {yearLabel(year)}</small>
            </div>
            <div>
              <span>Topics taught</span>
              <strong>{completedTopics.size}</strong>
              <small>
                {classPlans.filter((plan) => plan.status === 'taught').length} teaching records
              </small>
            </div>
            <div>
              <span>Ready for cover</span>
              <strong>
                {
                  classPlans.filter(
                    (plan) =>
                      plan.coverNotes || plan.activities || plan.files.length || plan.links.length,
                  ).length
                }
              </strong>
              <small>Plans with notes or resources</small>
            </div>
            <div>
              <span>Next planned lesson</span>
              <strong className="curriculum-next-date">
                {upcoming?.plannedDate ? dateText(upcoming.plannedDate, true) : 'Not scheduled'}
              </strong>
              <small>
                {upcoming
                  ? 'Period ' + upcoming.period + ' · ' + upcoming.title
                  : 'Choose a topic and a Sunday'}
              </small>
            </div>
          </div>
          <div className="curriculum-viewbar">
            <div className="segmented" aria-label="Planning view">
              <Button
                aria-pressed={tab === 'plan'}
                variant={tab === 'plan' ? 'primary' : 'ghost'}
                onClick={() => {
                  setTab('plan');
                  setSearch('');
                }}
              >
                Class plan
              </Button>
              {band && (
                <Button
                  aria-pressed={tab === 'catalogue'}
                  variant={tab === 'catalogue' ? 'primary' : 'ghost'}
                  onClick={() => {
                    setTab('catalogue');
                    setSearch('');
                  }}
                >
                  Curriculum catalogue
                </Button>
              )}
            </div>
            <label className="curriculum-search">
              <Search size={16} />
              <input
                aria-label="Search lesson plans or topics"
                placeholder={
                  tab === 'catalogue' ? 'Find a topic or lesson code…' : 'Find a lesson plan…'
                }
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
          </div>
          {tab === 'plan' ? (
            <Panel
              title={groupLabel(p, groupId)}
              description="Teaching plans are visible to your class teachers, administrators and authorised cover staff."
              action={
                <select
                  aria-label="Plan status"
                  value={status}
                  onChange={(event) => setStatus(event.target.value)}
                >
                  <option value="all">All lessons</option>
                  <option value="planned">Planned</option>
                  <option value="taught">Taught</option>
                  <option value="unscheduled">Not scheduled</option>
                </select>
              }
            >
              {filtered.length ? (
                <div className="curriculum-plan-list">
                  {filtered.map((plan) => {
                    const topic = lessonById(plan.curriculumLessonId || '');
                    const matching =
                      plan.plannedDate &&
                      operationalSessions(p).some(
                        (session) =>
                          session.status !== 'cancelled' &&
                          session.items.some((item) => planMatchesActivity(plan, session, item)),
                      );
                    return (
                      <article
                        className="curriculum-plan-row"
                        key={plan.id}
                        data-testid="lesson-plan-row"
                      >
                        <div className="curriculum-plan-when">
                          {plan.plannedDate ? (
                            <>
                              <strong>{dateText(plan.plannedDate, true)}</strong>
                              <span>Period {plan.period}</span>
                            </>
                          ) : (
                            <>
                              <strong>In the year plan</strong>
                              <span>Choose a date when ready</span>
                            </>
                          )}
                          {plan.plannedDate && (
                            <small>
                              {matching
                                ? 'On the Sunday programme'
                                : 'Awaiting a matching Sunday activity'}
                            </small>
                          )}
                        </div>
                        <div className="curriculum-plan-main">
                          <span className="eyebrow">
                            {topic
                              ? 'Module ' + topic.moduleNumber + ' · ' + topic.code
                              : 'Custom class lesson'}
                          </span>
                          <button
                            className="curriculum-title-button"
                            onClick={() => openExisting(plan)}
                          >
                            {plan.title}
                            <ChevronRight size={15} />
                          </button>
                          <p>
                            {plan.objectives ||
                              plan.activities ||
                              'Add objectives and teaching notes to prepare this lesson.'}
                          </p>
                          <div className="curriculum-plan-meta">
                            {plan.files.length > 0 && (
                              <span>
                                <FileText size={12} />
                                {plan.files.length} file{plan.files.length === 1 ? '' : 's'}
                              </span>
                            )}
                            {plan.links.length > 0 && (
                              <span>
                                <Link2 size={12} />
                                {plan.links.length} link{plan.links.length === 1 ? '' : 's'}
                              </span>
                            )}
                            {plan.coverNotes && <span>Cover notes ready</span>}
                          </div>
                        </div>
                        <div className="curriculum-plan-actions">
                          <Badge value={plan.status === 'taught' ? 'approved' : 'planned'}>
                            {plan.status === 'taught' ? 'Taught' : 'Planned'}
                          </Badge>
                          <Button small onClick={() => openExisting(plan)}>
                            Open plan
                          </Button>
                          {plan.canComplete && plan.status === 'planned' && (
                            <Button
                              small
                              variant="ghost"
                              onClick={() => setDialog({ kind: 'complete', planId: plan.id })}
                            >
                              <CheckCircle2 size={14} /> Mark taught
                            </Button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <Empty
                  title={
                    search || status !== 'all'
                      ? 'No lessons match this view'
                      : 'Make the year your own'
                  }
                  description={
                    canEditClass
                      ? 'Choose topics from the curriculum or create a custom lesson. You can set dates now or keep an unscheduled plan for later.'
                      : 'Your assigned lesson plans will appear here when the class teacher prepares them.'
                  }
                  action={
                    canEditClass ? (
                      <Button
                        variant="primary"
                        onClick={() => (band ? setTab('catalogue') : newPlan())}
                      >
                        <BookOpen size={15} />{' '}
                        {band ? 'Explore the curriculum' : 'Create a lesson plan'}
                      </Button>
                    ) : undefined
                  }
                />
              )}
            </Panel>
          ) : (
            <>
              <div className="curriculum-catalogue-intro">
                <span className="eyebrow">Eight modules · Band {band}</span>
                <p>
                  Every class keeps its own progress. Tarbiyah links open in a new tab and may ask
                  you to sign in to your Tarbiyah account.
                </p>
              </div>
              <div className="curriculum-module-grid">
                {MODULES.map((module) => {
                  const topics = lessons.filter((lesson) => lesson.moduleNumber === module.id);
                  const taught = topics.filter((topic) => completedTopics.has(topic.id)).length;
                  const scheduled = classPlans.filter(
                    (plan) =>
                      plan.status === 'planned' &&
                      topics.some((topic) => topic.id === plan.curriculumLessonId),
                  ).length;
                  return (
                    <article
                      key={module.id}
                      className={
                        'curriculum-module-card ' + (moduleId === module.id ? 'selected' : '')
                      }
                    >
                      <button
                        className="curriculum-module-select"
                        aria-pressed={moduleId === module.id}
                        onClick={() => {
                          setModuleId(module.id);
                          setSearch('');
                        }}
                      >
                        <span className="curriculum-module-number">
                          {String(module.id).padStart(2, '0')}
                        </span>
                        <strong>{module.title}</strong>
                        <small>
                          {taught} taught · {scheduled} planned
                        </small>
                        <span className="curriculum-module-total">
                          {topics.length} listed topics
                          <ArrowRight size={14} />
                        </span>
                      </button>
                      <External url={band ? BAND_COURSES[band]?.[module.id] : undefined}>
                        Open module on Tarbiyah
                      </External>
                    </article>
                  );
                })}
              </div>
              <Panel
                title={
                  search
                    ? 'Topics matching “' + search + '”'
                    : 'Module ' + moduleId + ' · ' + activeModule.title
                }
                action={
                  !search && (
                    <External url={band ? BAND_COURSES[band]?.[moduleId] : undefined}>
                      Open Band {band} module
                    </External>
                  )
                }
              >
                {!search && (
                  <div className="panel-body curriculum-module-description">
                    <p>{activeModule.description}</p>
                  </div>
                )}
                {moduleLessons.length ? (
                  <div className="curriculum-topic-list">
                    {moduleLessons.map((lesson) => {
                      const records = classPlans.filter(
                        (plan) => plan.curriculumLessonId === lesson.id,
                      );
                      const taught = records.some((plan) => plan.status === 'taught');
                      return (
                        <article className="curriculum-topic-row" key={lesson.id}>
                          <div className={'curriculum-topic-marker ' + (taught ? 'taught' : '')}>
                            {taught ? (
                              <CheckCircle2 size={18} />
                            ) : (
                              String(lesson.lessonNumber).padStart(2, '0')
                            )}
                          </div>
                          <div className="curriculum-topic-main">
                            <span className="eyebrow">
                              {lesson.code}
                              {lesson.variant ? ' · ' + lesson.variant + ' resource' : ''}
                            </span>
                            <h3>{lesson.title}</h3>
                            <TopicLinks lesson={lesson} />
                          </div>
                          <div className="curriculum-topic-actions">
                            {taught && <Badge value="approved">Taught in this class</Badge>}
                            {!taught && records.length > 0 && (
                              <Badge value="planned">{records.length} planned</Badge>
                            )}
                            {canEditClass && (
                              <Button small onClick={() => newPlan(lesson)}>
                                <Plus size={14} /> Plan lesson
                              </Button>
                            )}
                            {records.length > 0 && (
                              <Button
                                small
                                variant="ghost"
                                onClick={() => openExisting(records.at(-1)!)}
                              >
                                View plan
                              </Button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <Empty
                    title={
                      search
                        ? 'No topics match your search'
                        : 'No lessons were supplied for this module'
                    }
                    description={
                      search
                        ? 'Try another word or clear your search.'
                        : 'You can open this module on Tarbiyah or create a custom lesson for your class.'
                    }
                    action={
                      canEditClass && !search ? (
                        <Button onClick={() => newPlan()}>
                          <Plus size={15} /> Custom lesson plan
                        </Button>
                      ) : undefined
                    }
                  />
                )}
              </Panel>
            </>
          )}
        </>
      )}
      {dialog && (('planId' in dialog && selectedPlan) || !('planId' in dialog)) && (
        <Modal
          title={
            dialog.kind === 'year'
              ? 'Plan the academic year'
              : dialog.kind === 'complete'
                ? 'Record a taught lesson'
                : dialog.kind === 'reopen'
                  ? 'Reopen a lesson plan'
                  : dialog.kind === 'new'
                    ? 'New lesson plan'
                    : dialog.kind === 'edit'
                      ? 'Edit lesson plan'
                      : selectedPlan?.title || 'Lesson plan'
          }
          description={
            dialog.kind === 'year'
              ? groupLabel(p, groupId) + ' · ' + yearLabel(year)
              : selectedPlan
                ? groupLabel(p, selectedPlan.groupId)
                : 'Private teaching notes and resources for your class.'
          }
          onClose={() => setDialog(null)}
        >
          {p.actionError && (
            <div className="notice danger" role="alert">
              {p.actionError}
            </div>
          )}
          {dialog.kind === 'year' ? (
            <YearPlanner
              p={p}
              groupId={groupId}
              year={year}
              done={(count) => {
                setDialog(null);
                setTab('plan');
                setNotice(
                  String(count) +
                    ' lesson plans added. Your Sunday programmes have not been changed.',
                );
              }}
            />
          ) : dialog.kind === 'new' ? (
            <PlanEditor
              p={p}
              groupId={groupId}
              year={year}
              seed={dialog.seed}
              saved={(id) => setDialog({ kind: 'view', planId: id })}
            />
          ) : dialog.kind === 'edit' && selectedPlan?.canEdit ? (
            <PlanEditor
              key={selectedPlan.id}
              p={p}
              groupId={selectedPlan.groupId}
              year={selectedPlan.academicYear}
              plan={selectedPlan}
              saved={(id) => setDialog({ kind: 'view', planId: id })}
            />
          ) : dialog.kind === 'complete' && selectedPlan ? (
            <CompletePlan
              p={p}
              plan={selectedPlan}
              done={() => setDialog({ kind: 'view', planId: selectedPlan.id })}
            />
          ) : dialog.kind === 'reopen' && selectedPlan ? (
            <ReopenPlan
              p={p}
              plan={selectedPlan}
              done={() => setDialog({ kind: 'view', planId: selectedPlan.id })}
            />
          ) : selectedPlan ? (
            <PlanDetail
              key={selectedPlan.id}
              p={p}
              plan={selectedPlan}
              edit={() => setDialog({ kind: 'edit', planId: selectedPlan.id })}
              complete={() => setDialog({ kind: 'complete', planId: selectedPlan.id })}
              reopen={() => setDialog({ kind: 'reopen', planId: selectedPlan.id })}
              deleted={() => setDialog(null)}
            />
          ) : null}
        </Modal>
      )}
    </>
  );
}

function PlanEditor({
  p,
  groupId,
  year,
  plan,
  seed,
  saved,
}: {
  p: ViewProps;
  groupId: string;
  year: string;
  plan?: LessonPlan;
  seed?: Partial<LessonPlanInput>;
  saved: (id: string) => void;
}) {
  const initial = (): LessonPlanInput =>
    plan
      ? planInput(plan)
      : {
          id: uid(),
          groupId,
          academicYear: year,
          title: '',
          period: 1,
          objectives: '',
          activities: '',
          preparation: '',
          coverNotes: '',
          links: [],
          ...seed,
        };
  const [draft, setDraft] = useState<LessonPlanInput>(initial);
  const [baseVersion, setBaseVersion] = useState(plan?.version);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const changedElsewhere = plan && baseVersion !== plan.version;
  const editable =
    (p.data.editablePlanGroupIds || []).includes(draft.groupId) && (!plan || plan.canEdit);
  const taught = plan?.status === 'taught';
  const topics = lessonsForGroup(draft.groupId);
  const topic = lessonById(draft.curriculumLessonId || '');
  const bounds = yearBounds(draft.academicYear);
  const sessions = operationalSessions(p).filter(
    (session) =>
      session.status !== 'cancelled' && academicYearForDate(session.date) === draft.academicYear,
  );
  const activities = sessions.flatMap((session) =>
    session.items
      .filter((item) => item.groupIds.includes(draft.groupId))
      .map((item) => ({ session, item })),
  );
  const set = <K extends keyof LessonPlanInput>(key: K, value: LessonPlanInput[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  return (
    <form
      className="edit-form curriculum-editor"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!editable || changedElsewhere || working) return;
        setWorking(true);
        setError('');
        try {
          if (draft.plannedDate && new Date(draft.plannedDate + 'T12:00:00Z').getUTCDay() !== 0)
            throw new Error('Choose a Sunday for the planned lesson.');
          const clean = {
            ...draft,
            title: draft.title.trim(),
            links: draft.links.map((link) => ({
              ...link,
              title: link.title.trim(),
              url: link.url.trim(),
            })),
          };
          if (
            await p.commit(
              { type: 'plan.save', plan: clean, expectedVersion: baseVersion },
              'Lesson plan saved.',
            )
          )
            saved(draft.id);
          else setError('The plan was not saved. Review the message above and try again.');
        } catch (err) {
          setError(err instanceof Error ? err.message : 'The plan could not be saved.');
        } finally {
          setWorking(false);
        }
      }}
    >
      {changedElsewhere && (
        <div className="notice danger" role="alert">
          This plan has changed since you opened it. Reload its latest version before saving.
          <Button
            small
            onClick={() => {
              setDraft(planInput(plan));
              setBaseVersion(plan.version);
              setError('');
              p.clearActionError?.();
            }}
          >
            Reload latest plan
          </Button>
        </div>
      )}
      {taught && (
        <div className="notice">
          This lesson has been taught. You can refine its notes and resources; reopen it before
          changing its topic or timetable.
        </div>
      )}
      <div className="form-grid">
        <Field label="Planning class">
          <select
            value={draft.groupId}
            disabled={!!plan}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                groupId: event.target.value,
                curriculumLessonId: undefined,
                sessionId: undefined,
                itemId: undefined,
              }))
            }
          >
            {p.data.groups
              .filter((group) => (p.data.editablePlanGroupIds || []).includes(group.id))
              .map((group) => (
                <option value={group.id} key={group.id}>
                  {groupLabel(p, group.id)}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Academic year">
          <input value={yearLabel(draft.academicYear)} readOnly />
        </Field>
        {topics.length > 0 && (
          <Field label="Curriculum topic" full>
            <select
              value={draft.curriculumLessonId || ''}
              disabled={taught}
              onChange={(event) => {
                const lesson = lessonById(event.target.value);
                setDraft((current) => ({
                  ...current,
                  curriculumLessonId: lesson?.id,
                  title: lesson?.title || current.title,
                }));
              }}
            >
              <option value="">Custom lesson</option>
              {MODULES.map((module) => (
                <optgroup label={'Module ' + module.id + ' · ' + module.title} key={module.id}>
                  {topics
                    .filter((lesson) => lesson.moduleNumber === module.id)
                    .map((lesson) => (
                      <option key={lesson.id} value={lesson.id}>
                        {lesson.code + ' · ' + lesson.title}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </Field>
        )}
        <Field label="Lesson title" full>
          <input
            value={draft.title}
            required
            maxLength={180}
            onChange={(event) => set('title', event.target.value)}
          />
        </Field>
        <Field label="Planned Sunday" hint="Leave empty to keep this in your annual backlog.">
          <input
            type="date"
            min={bounds.start}
            max={bounds.end}
            value={draft.plannedDate || ''}
            disabled={taught}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                plannedDate: event.target.value || undefined,
                sessionId: undefined,
                itemId: undefined,
              }))
            }
          />
        </Field>
        <Field label="Teaching period" hint="Islamic Studies usually has periods 1 and 2.">
          <select
            value={draft.period}
            disabled={taught}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                period: Number(event.target.value),
                sessionId: undefined,
                itemId: undefined,
              }))
            }
          >
            {Array.from({ length: 8 }, (_, index) => index + 1).map((period) => (
              <option value={period} key={period}>
                {'Period ' + period}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Link to a Sunday activity"
          full
          hint="Optional. Future plans can use their date and period before the Sunday programme exists."
        >
          <select
            value={draft.sessionId && draft.itemId ? draft.sessionId + '::' + draft.itemId : ''}
            disabled={taught}
            onChange={(event) => {
              const match = activities.find(
                ({ session, item }) => session.id + '::' + item.id === event.target.value,
              );
              if (!match)
                setDraft((current) => ({ ...current, sessionId: undefined, itemId: undefined }));
              else {
                const ordered = match.session.items
                  .filter((item) => item.kind === 'Lesson' && item.groupIds.includes(draft.groupId))
                  .sort(
                    (a, b) =>
                      a.start.localeCompare(b.start) ||
                      a.end.localeCompare(b.end) ||
                      a.id.localeCompare(b.id),
                  );
                setDraft((current) => ({
                  ...current,
                  plannedDate: match.session.date,
                  sessionId: match.session.id,
                  itemId: match.item.id,
                  period: Math.max(1, ordered.findIndex((item) => item.id === match.item.id) + 1),
                }));
              }
            }}
          >
            <option value="">Use the planned date and period</option>
            {draft.sessionId &&
              draft.itemId &&
              !activities.some(
                ({ session, item }) => session.id === draft.sessionId && item.id === draft.itemId,
              ) && (
                <option value={draft.sessionId + '::' + draft.itemId} disabled>
                  Current activity · timetable not available
                </option>
              )}
            {activities.map(({ session, item }) => (
              <option key={session.id + '::' + item.id} value={session.id + '::' + item.id}>
                {dateText(session.date, true) +
                  ' · ' +
                  item.start +
                  ' · ' +
                  item.title +
                  (session.status === 'draft' ? ' (draft)' : '')}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Learning objectives"
          full
          hint="What should the class understand or be able to do?"
        >
          <textarea
            rows={3}
            maxLength={6000}
            value={draft.objectives}
            onChange={(event) => set('objectives', event.target.value)}
          />
        </Field>
        <Field
          label="Teaching sequence & activities"
          full
          hint="A short sequence another teacher can follow."
        >
          <textarea
            rows={6}
            maxLength={16000}
            value={draft.activities}
            onChange={(event) => set('activities', event.target.value)}
          />
        </Field>
        <Field label="Preparation & materials" full>
          <textarea
            rows={3}
            maxLength={6000}
            value={draft.preparation}
            onChange={(event) => set('preparation', event.target.value)}
          />
        </Field>
        <Field
          label="Cover teacher notes"
          full
          hint="Class context, what was covered previously and any handover details."
        >
          <textarea
            rows={4}
            maxLength={8000}
            value={draft.coverNotes}
            onChange={(event) => set('coverNotes', event.target.value)}
          />
        </Field>
      </div>
      {topic && (
        <div className="curriculum-linked-topic">
          <span className="eyebrow">{topic.code + ' · Tarbiyah'}</span>
          <TopicLinks lesson={topic} />
        </div>
      )}
      <div className="curriculum-editor-section">
        <div className="curriculum-section-heading">
          <h3>Links & additional resources</h3>
          <Button
            small
            onClick={() => set('links', [...draft.links, { id: uid(), title: '', url: '' }])}
            disabled={draft.links.length >= 20}
          >
            <Plus size={14} /> Add link
          </Button>
        </div>
        {draft.links.map((link, index) => (
          <div className="curriculum-link-editor" key={link.id}>
            <Field label={'Resource title ' + (index + 1)}>
              <input
                required
                maxLength={180}
                value={link.title}
                onChange={(event) =>
                  set(
                    'links',
                    draft.links.map((value) =>
                      value.id === link.id ? { ...value, title: event.target.value } : value,
                    ),
                  )
                }
              />
            </Field>
            <Field label={'Resource URL ' + (index + 1)}>
              <input
                type="url"
                required
                maxLength={2048}
                placeholder="https://"
                value={link.url}
                onChange={(event) =>
                  set(
                    'links',
                    draft.links.map((value) =>
                      value.id === link.id ? { ...value, url: event.target.value } : value,
                    ),
                  )
                }
              />
            </Field>
            <Button
              variant="ghost"
              aria-label={'Remove resource ' + (index + 1)}
              onClick={() =>
                set(
                  'links',
                  draft.links.filter((value) => value.id !== link.id),
                )
              }
            >
              <X size={15} />
            </Button>
          </div>
        ))}
        <p className="small muted">
          <Upload size={13} /> Save the plan to add files in its resource area. PDF, images, text
          and Office documents are supported.
        </p>
      </div>
      {error && (
        <div className="notice danger" role="alert">
          {error}
        </div>
      )}
      <div className="form-footer">
        <Button
          type="submit"
          variant="primary"
          disabled={working || !!changedElsewhere || !editable}
        >
          {working ? <LoaderCircle size={16} className="spin" /> : <CheckCircle2 size={16} />}
          {working ? 'Saving…' : 'Save lesson plan'}
        </Button>
      </div>
    </form>
  );
}

function CompletePlan({ p, plan, done }: { p: ViewProps; plan: LessonPlan; done: () => void }) {
  const bounds = yearBounds(plan.academicYear);
  const [date, setDate] = useState(
    plan.plannedDate && plan.plannedDate <= today()
      ? plan.plannedDate
      : today() > bounds.end
        ? bounds.end
        : today(),
  );
  const [notes, setNotes] = useState('');
  const [working, setWorking] = useState(false);
  return (
    <form
      className="edit-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (working || !plan.canComplete || plan.status !== 'planned') return;
        setWorking(true);
        try {
          if (
            await p.commit(
              {
                type: 'plan.complete',
                planId: plan.id,
                expectedVersion: plan.version,
                taughtDate: date,
                notes,
              },
              'Lesson recorded as taught.',
            )
          )
            done();
        } finally {
          setWorking(false);
        }
      }}
    >
      <div className="notice">
        <BookOpen size={17} />
        <span>
          <strong>{plan.title}</strong>
          <br />
          This records completion for {groupLabel(p, plan.groupId)} in{' '}
          {yearLabel(plan.academicYear)}.
        </span>
      </div>
      <Field label="Date taught">
        <input
          type="date"
          required
          min={plan.plannedDate || bounds.start}
          max={today() < bounds.end ? today() : bounds.end}
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </Field>
      <Field
        label="Teaching reflection & handover"
        hint="Record what was covered, anything to revisit and the next steps."
      >
        <textarea
          rows={5}
          maxLength={4000}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </Field>
      {today() < bounds.start && (
        <div className="notice">
          This academic year has not started yet. Record the lesson once it has been taught.
        </div>
      )}
      {plan.plannedDate && plan.plannedDate > today() && (
        <div className="notice">
          This lesson is scheduled for a future Sunday. If it was taught earlier, ask its class
          teacher to update the planned date before recording completion.
        </div>
      )}
      <div className="form-footer">
        <Button
          type="submit"
          variant="primary"
          disabled={
            working ||
            !plan.canComplete ||
            plan.status !== 'planned' ||
            today() < bounds.start ||
            !!(plan.plannedDate && date < plan.plannedDate)
          }
        >
          <CheckCircle2 size={16} /> {working ? 'Recording…' : 'Confirm lesson taught'}
        </Button>
      </div>
    </form>
  );
}
function ReopenPlan({ p, plan, done }: { p: ViewProps; plan: LessonPlan; done: () => void }) {
  const [reason, setReason] = useState('');
  const [working, setWorking] = useState(false);
  return (
    <form
      className="edit-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (working || !plan.canEdit || plan.status !== 'taught') return;
        setWorking(true);
        try {
          if (
            await p.commit(
              { type: 'plan.reopen', planId: plan.id, expectedVersion: plan.version, reason },
              'Lesson reopened. Its earlier completion remains in the history.',
            )
          )
            done();
        } finally {
          setWorking(false);
        }
      }}
    >
      <p>
        Reopening returns this plan to your planned lessons. Its earlier teaching record stays in
        the history.
      </p>
      <Field label="Reason for reopening">
        <textarea
          rows={4}
          required
          maxLength={1000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </Field>
      <div className="form-footer">
        <Button
          type="submit"
          variant="primary"
          disabled={working || !reason.trim() || !plan.canEdit}
        >
          <RotateCcw size={15} /> Reopen lesson plan
        </Button>
      </div>
    </form>
  );
}
function PlanDetail({
  p,
  plan,
  edit,
  complete,
  reopen,
  deleted,
}: {
  p: ViewProps;
  plan: LessonPlan;
  edit: () => void;
  complete: () => void;
  reopen: () => void;
  deleted: () => void;
}) {
  const [resourceBusy, setResourceBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const active = useRef(true);
  const resourceLock = useRef(false);
  const contextKey = `${p.data.actor.id}:${p.role}:${plan.id}:${plan.version}`;
  const resourceContext = useRef(contextKey);
  resourceContext.current = contextKey;
  const fileInput = useRef<HTMLInputElement>(null);
  const topic = lessonById(plan.curriculumLessonId || '');
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function resourceAction(
    operation: (client: AmfClient, current: () => boolean) => Promise<unknown>,
  ) {
    if (resourceLock.current) return;
    resourceLock.current = true;
    setResourceBusy(true);
    setError('');
    const key = contextKey;
    const current = () => active.current && resourceContext.current === key;
    try {
      const token = await p.client.token();
      if (!current()) return;
      await operation(new AmfClient(p.client.baseUrl, () => token), current);
      if (current()) await p.refresh();
    } catch (err) {
      if (current()) {
        setError(err instanceof Error ? err.message : 'The file could not be updated.');
        await p.refresh().catch(() => {});
      }
    } finally {
      resourceLock.current = false;
      if (active.current) setResourceBusy(false);
    }
  }
  async function download(fileId: string, name: string) {
    if (resourceLock.current) return;
    resourceLock.current = true;
    setResourceBusy(true);
    setError('');
    const key = contextKey;
    const current = () => active.current && resourceContext.current === key;
    try {
      const token = await p.client.token();
      if (!current()) return;
      const blob = await new AmfClient(p.client.baseUrl, () => token).downloadPlanFile(
        plan.id,
        fileId,
      );
      if (!current()) return;
      const url = URL.createObjectURL(blob),
        anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      if (current())
        setError(err instanceof Error ? err.message : 'The file could not be downloaded.');
    } finally {
      resourceLock.current = false;
      if (active.current) setResourceBusy(false);
    }
  }
  return (
    <div className="stack curriculum-detail">
      <div className="curriculum-detail-top">
        <div>
          <Badge value={plan.status === 'taught' ? 'approved' : 'planned'}>
            {plan.status === 'taught' ? 'Taught' : 'Planned'}
          </Badge>
          <p>
            {plan.plannedDate
              ? dateText(plan.plannedDate) + ' · Period ' + plan.period
              : 'In the annual plan · date to be decided'}
          </p>
          {!plan.canEdit && (
            <small>You can use the resources for your assigned cover lesson.</small>
          )}
        </div>
        <div className="inline-actions">
          {plan.canComplete && plan.status === 'planned' && (
            <Button variant="primary" disabled={resourceBusy} onClick={complete}>
              <CheckCircle2 size={15} /> Mark taught
            </Button>
          )}
          {plan.canEdit && (
            <Button disabled={resourceBusy} onClick={edit}>
              Edit plan
            </Button>
          )}
          {plan.canEdit && plan.status === 'taught' && (
            <Button variant="ghost" disabled={resourceBusy} onClick={reopen}>
              <RotateCcw size={14} /> Reopen
            </Button>
          )}
        </div>
      </div>
      {topic && (
        <div className="curriculum-linked-topic">
          <span className="eyebrow">{'Tarbiyah · Band ' + topic.band + ' · ' + topic.code}</span>
          <h3>{topic.title}</h3>
          <TopicLinks lesson={topic} />
        </div>
      )}
      {[
        ['Learning objectives', plan.objectives],
        ['Teaching sequence & activities', plan.activities],
        ['Preparation & materials', plan.preparation],
        ['Cover teacher notes', plan.coverNotes],
      ].map(([title, content]) => (
        <section className="curriculum-note" key={title}>
          <h3>{title}</h3>
          <p className={content ? 'preserve-lines' : 'muted'}>{content || 'No notes added yet.'}</p>
        </section>
      ))}
      {plan.status === 'taught' && (
        <section className="curriculum-completion">
          <span className="eyebrow">Teaching record</span>
          <h3>{'Taught ' + dateText(plan.taughtDate || today())}</h3>
          <p className="preserve-lines">
            {plan.completionNotes || 'The lesson was recorded as taught.'}
          </p>
        </section>
      )}
      <section className="curriculum-files">
        <div className="curriculum-section-heading">
          <div>
            <h3>Class resources</h3>
            <p className="small muted">Private files for authorised teaching and cover staff.</p>
          </div>
          {plan.canEdit && (
            <Button
              small
              disabled={resourceBusy || plan.files.length >= 20}
              onClick={() => fileInput.current?.click()}
            >
              <Upload size={14} /> {resourceBusy ? 'Updating…' : 'Upload file'}
            </Button>
          )}
        </div>
        {plan.canEdit && (
          <input
            ref={fileInput}
            type="file"
            className="sr-only"
            aria-label="Upload lesson file"
            accept={Object.keys(MIME_TYPES)
              .map((ext) => '.' + ext)
              .join(',')}
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              if (!file.size || file.size > FILE_LIMIT) {
                setError('Choose a non-empty file up to 8 MB. Use a link for larger resources.');
                return;
              }
              const extension = file.name.split('.').at(-1)?.toLowerCase() || '';
              const mimeType = MIME_TYPES[extension];
              if (!mimeType) {
                setError(
                  'This file format is not supported. Add it as a secure external link instead.',
                );
                return;
              }
              await resourceAction(async (client, current) => {
                const dataBase64 = await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
                  reader.onerror = () => reject(new Error('The selected file could not be read.'));
                  reader.readAsDataURL(file);
                });
                if (!current()) return;
                await client.uploadPlanFile(
                  plan.id,
                  { name: file.name, mimeType, dataBase64 },
                  plan.version,
                );
              });
            }}
          />
        )}
        {plan.files.map((file) => (
          <div className="curriculum-file-row" key={file.id}>
            <FileText size={19} />
            <div>
              <strong>{file.name}</strong>
              <small>{formatSize(file.size)}</small>
            </div>
            <Button
              small
              disabled={resourceBusy}
              onClick={() => void download(file.id, file.name)}
              aria-label={'Download ' + file.name}
            >
              <Download size={14} /> Download
            </Button>
            {plan.canEdit && (
              <Button
                small
                variant="ghost"
                disabled={resourceBusy}
                aria-label={'Remove ' + file.name}
                onClick={() =>
                  void resourceAction((client) =>
                    client.removePlanFile(plan.id, file.id, plan.version),
                  )
                }
              >
                <Trash2 size={14} />
              </Button>
            )}
          </div>
        ))}
        {plan.links.map((link) => (
          <div className="curriculum-file-row" key={link.id}>
            <Link2 size={19} />
            <div>
              <External url={link.url}>{link.title}</External>
              <small>{safeLink(link.url) ? new URL(link.url).hostname : 'Link unavailable'}</small>
            </div>
          </div>
        ))}
        {!plan.files.length && !plan.links.length && (
          <p className="small muted">
            No additional resources yet. Add worksheets, slides or links to support the lesson.
          </p>
        )}
        {plan.canEdit && (
          <p className="small muted">
            Up to 8 MB per file and 20 files per plan. PDF, images, text, CSV, Word, Excel and
            PowerPoint files are supported. Use links for larger videos.
          </p>
        )}
        {error && (
          <div className="notice danger" role="alert">
            {error}
          </div>
        )}
      </section>
      <details className="curriculum-history">
        <summary>
          <History size={15} /> Plan history
        </summary>
        {plan.history
          .slice()
          .reverse()
          .map((event) => (
            <div className="curriculum-history-row" key={event.id}>
              <strong>{event.action.replaceAll('_', ' ')}</strong>
              <small>
                {new Date(event.at).toLocaleString('en-GB', { timeZone: 'Europe/London' })}
              </small>
              {event.note && <p>{event.note}</p>}
            </div>
          ))}
      </details>
      {plan.canEdit && plan.status === 'planned' && (
        <div className="curriculum-delete">
          {confirmDelete ? (
            <>
              <p>Delete this planned lesson and its uploaded files?</p>
              <div className="inline-actions">
                <Button
                  variant="danger"
                  disabled={p.busy || resourceBusy}
                  onClick={async () => {
                    if (
                      await p.commit(
                        { type: 'plan.delete', planId: plan.id, expectedVersion: plan.version },
                        'Lesson plan deleted.',
                      )
                    )
                      deleted();
                  }}
                >
                  Delete lesson plan
                </Button>
                <Button onClick={() => setConfirmDelete(false)}>Keep plan</Button>
              </div>
            </>
          ) : (
            <Button small variant="ghost" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={14} /> Delete this plan
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function YearPlanner({
  p,
  groupId,
  year,
  done,
}: {
  p: ViewProps;
  groupId: string;
  year: string;
  done: (count: number) => void;
}) {
  const topics = lessonsForGroup(groupId);
  const [selected, setSelected] = useState<string[]>([]);
  const [moduleId, setModuleId] = useState('all');
  const [startDate, setStartDate] = useState(firstSunday(year));
  const [periods, setPeriods] = useState('1,2');
  const [excluded, setExcluded] = useState('');
  const [mode, setMode] = useState<'scheduled' | 'backlog'>('scheduled');
  const [step, setStep] = useState<'choose' | 'preview'>('choose');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<LessonPlanInput[]>([]);
  const bounds = yearBounds(year);
  const editable = (p.data.editablePlanGroupIds || []).includes(groupId);
  const existing = (p.data.lessonPlans || []).filter(
    (plan) => plan.groupId === groupId && plan.academicYear === year,
  );
  const chooseTopics = topics.filter(
    (topic) => moduleId === 'all' || topic.moduleNumber === Number(moduleId),
  );
  const choose = (id: string, checked: boolean) =>
    setSelected((current) =>
      checked
        ? [...new Set([...current, id])].slice(0, 120)
        : current.filter((value) => value !== id),
    );
  function prepare() {
    setError('');
    try {
      const chosen = topics.filter((topic) => selected.includes(topic.id));
      if (!chosen.length) throw new Error('Choose at least one lesson.');
      if (chosen.length > 120) throw new Error('Plan up to 120 lessons at a time.');
      const datesToSkip = new Set(excluded.split(/[\s,;]+/).filter(Boolean));
      for (const date of datesToSkip) {
        const parsed = new Date(date + 'T12:00:00Z');
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !Number.isFinite(parsed.getTime()) ||
          parsed.toISOString().slice(0, 10) !== date ||
          parsed.getUTCDay() !== 0 ||
          date < bounds.start ||
          date > bounds.end
        )
          throw new Error(
            'Excluded dates must be valid Sundays in this academic year, written YYYY-MM-DD.',
          );
      }
      if (
        mode === 'scheduled' &&
        (!startDate ||
          startDate < bounds.start ||
          startDate > bounds.end ||
          new Date(startDate + 'T12:00:00Z').getUTCDay() !== 0)
      )
        throw new Error('Choose a first Sunday within this academic year.');
      const teachingPeriods = periods.split(',').map(Number);
      let date = startDate,
        position = 0;
      const plans = chosen.map((topic) => {
        if (mode === 'scheduled') {
          while (datesToSkip.has(date)) date = datePlus(date, 7);
          if (date > bounds.end)
            throw new Error(
              'These lessons would run beyond the academic year. Choose fewer topics, an earlier date or two periods per Sunday.',
            );
        }
        const plan: LessonPlanInput = {
          id: uid(),
          groupId,
          academicYear: year,
          curriculumLessonId: topic.id,
          title: topic.title,
          period: teachingPeriods[position] || 1,
          plannedDate: mode === 'scheduled' ? date : undefined,
          objectives: '',
          activities: '',
          preparation: '',
          coverNotes: '',
          links: [],
        };
        position++;
        if (position >= teachingPeriods.length) {
          position = 0;
          date = datePlus(date, 7);
        }
        return plan;
      });
      setPreview(plans);
      setStep('preview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The plan could not be prepared.');
    }
  }
  const overlaps = preview.filter(
    (plan) =>
      plan.plannedDate &&
      existing.some(
        (other) => other.plannedDate === plan.plannedDate && other.period === plan.period,
      ),
  );
  const repeated = preview.filter((plan) =>
    existing.some((other) => other.curriculumLessonId === plan.curriculumLessonId),
  );
  return (
    <div className="stack curriculum-year-planner">
      {step === 'choose' ? (
        <>
          <p>
            Select topics in curriculum order, then choose how to spread them across Sundays. You
            will review the dates before anything is saved.
          </p>
          <div className="form-grid">
            <Field label="Planning approach">
              <select
                value={mode}
                onChange={(event) => setMode(event.target.value as 'scheduled' | 'backlog')}
              >
                <option value="scheduled">Give lessons Sunday dates</option>
                <option value="backlog">Create an undated year plan</option>
              </select>
            </Field>
            <Field label="Periods per Sunday">
              <select value={periods} onChange={(event) => setPeriods(event.target.value)}>
                <option value="1,2">Periods 1 and 2</option>
                <option value="1">Period 1 only</option>
                <option value="2">Period 2 only</option>
              </select>
            </Field>
            {mode === 'scheduled' && (
              <>
                <Field label="First planned Sunday">
                  <input
                    type="date"
                    min={bounds.start}
                    max={bounds.end}
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                  />
                </Field>
                <Field
                  label="Skip holidays & special Sundays"
                  hint="YYYY-MM-DD dates, separated by commas or new lines."
                >
                  <textarea
                    rows={2}
                    value={excluded}
                    placeholder="2027-04-04, 2027-04-11"
                    onChange={(event) => setExcluded(event.target.value)}
                  />
                </Field>
              </>
            )}
          </div>
          <div className="curriculum-section-heading">
            <select
              aria-label="Year planner module"
              value={moduleId}
              onChange={(event) => setModuleId(event.target.value)}
            >
              <option value="all">All modules</option>
              {MODULES.map((module) => (
                <option value={module.id} key={module.id}>
                  {'Module ' + module.id + ' · ' + module.title}
                </option>
              ))}
            </select>
            <div className="inline-actions">
              <span className="small">{selected.length} selected</span>
              <Button
                small
                onClick={() =>
                  setSelected((current) =>
                    [...new Set([...current, ...chooseTopics.map((topic) => topic.id)])].slice(
                      0,
                      120,
                    ),
                  )
                }
              >
                Select visible
              </Button>
              <Button small variant="ghost" onClick={() => setSelected([])}>
                Clear
              </Button>
            </div>
          </div>
          <div className="curriculum-year-topics">
            {chooseTopics.map((topic) => {
              const records = existing.filter((plan) => plan.curriculumLessonId === topic.id);
              return (
                <label className="curriculum-year-topic" key={topic.id}>
                  <input
                    type="checkbox"
                    aria-label={'Choose ' + topic.code + (topic.variant ? ' ' + topic.variant : '')}
                    checked={selected.includes(topic.id)}
                    onChange={(event) => choose(topic.id, event.target.checked)}
                  />
                  <span>
                    <strong>{topic.code + ' · ' + topic.title}</strong>
                    <small>
                      {records.length
                        ? 'Already in this class plan. You may select it again for revision.'
                        : 'Module ' + topic.moduleNumber}
                    </small>
                  </span>
                </label>
              );
            })}
          </div>
          {error && (
            <div className="notice danger" role="alert">
              {error}
            </div>
          )}
          <div className="form-footer">
            <Button variant="primary" disabled={!selected.length || !editable} onClick={prepare}>
              Preview year plan <ArrowRight size={15} />
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="notice">
            <CalendarDays size={20} />
            <span>
              <strong>{preview.length} lesson plans ready to add</strong>
              <br />
              {groupLabel(p, groupId) + ' · ' + yearLabel(year)}. This prepares teaching plans; it
              does not create or publish Sunday programmes.
            </span>
          </div>
          {!!overlaps.length && (
            <div className="notice">
              {overlaps.length} proposed lessons share a period with an existing plan. They will be
              added alongside it; nothing is overwritten.
            </div>
          )}
          {!!repeated.length && (
            <div className="notice">
              {repeated.length} topics already appear in this year’s class plan. Saving will add
              separate teaching records for revision.
            </div>
          )}
          <div className="curriculum-year-preview">
            <table>
              <thead>
                <tr>
                  <th>Sunday</th>
                  <th>Period</th>
                  <th>Lesson</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((plan) => (
                  <tr key={plan.id}>
                    <td>{plan.plannedDate ? dateText(plan.plannedDate, true) : 'Not scheduled'}</td>
                    <td>{plan.period}</td>
                    <td>
                      <small>{lessonById(plan.curriculumLessonId || '')?.code}</small>
                      <strong>{plan.title}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {error && (
            <div className="notice danger" role="alert">
              {error}
            </div>
          )}
          <div className="form-footer">
            <Button
              disabled={working}
              onClick={() => {
                setStep('choose');
                setError('');
              }}
            >
              Back to selection
            </Button>
            <Button
              variant="primary"
              disabled={working || !editable}
              onClick={async () => {
                if (working || !editable) return;
                setWorking(true);
                setError('');
                try {
                  if (
                    await p.commit(
                      { type: 'plan.bulkSave', plans: preview.map((plan) => ({ plan })) },
                      'Year plan saved.',
                    )
                  )
                    done(preview.length);
                  else
                    setError(
                      'The year plan was not saved. Review the message above before trying again.',
                    );
                } finally {
                  setWorking(false);
                }
              }}
            >
              {working ? <LoaderCircle size={16} className="spin" /> : <CheckCircle2 size={16} />}
              {working ? 'Saving…' : 'Save annual plan'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

export function SessionLessonPlans(p: ViewProps) {
  if (p.role === 'parent' || !p.session) return null;
  const session =
    p.data.publishedSessions?.find((published) => published.id === p.session?.id) ?? p.session;
  const plans = p.data.lessonPlans || [];
  const editable = new Set(p.data.editablePlanGroupIds || []);
  const allowed = new Set([...editable, ...plans.map((plan) => plan.groupId)]);
  const activities = session.items
    .filter(
      (item) =>
        item.groupIds.some((groupId) => allowed.has(groupId)) &&
        (item.kind === 'Lesson' || plans.some((plan) => planMatchesActivity(plan, session, item))),
    )
    .sort(
      (a, b) =>
        a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.id.localeCompare(b.id),
    );
  const open = (intent: PlanNavigation) =>
    p.openCurriculum ? p.openCurriculum(intent) : p.navigate('Curriculum');
  if (!activities.length) return null;
  return (
    <Panel
      title="Teaching plans for this Sunday"
      description={
        dateText(session.date) +
        ' · ' +
        (session.status === 'draft' ? 'Draft programme' : 'Published programme')
      }
      className="curriculum-timetable-panel"
      action={
        <Button small onClick={() => p.navigate('Curriculum')}>
          Open curriculum <ArrowRight size={14} />
        </Button>
      }
    >
      <div className="curriculum-timetable">
        {activities.map((item) => (
          <section className="curriculum-activity-plans" key={item.id}>
            <div className="curriculum-activity-heading">
              <span>{item.start + '–' + item.end}</span>
              <h3>{item.title}</h3>
              {item.location && <small>{item.location}</small>}
            </div>
            <div className="curriculum-activity-classes">
              {item.groupIds
                .filter((groupId) => allowed.has(groupId))
                .map((groupId) => {
                  const matching = plans.filter(
                    (plan) => plan.groupId === groupId && planMatchesActivity(plan, session, item),
                  );
                  const period =
                    session.items
                      .filter(
                        (activity) =>
                          activity.kind === 'Lesson' && activity.groupIds.includes(groupId),
                      )
                      .sort(
                        (a, b) =>
                          a.start.localeCompare(b.start) ||
                          a.end.localeCompare(b.end) ||
                          a.id.localeCompare(b.id),
                      )
                      .findIndex((activity) => activity.id === item.id) + 1;
                  return (
                    <div className="curriculum-timetable-class" key={groupId}>
                      <strong>{groupLabel(p, groupId)}</strong>
                      {matching.map((plan) => (
                        <button
                          key={plan.id}
                          onClick={() =>
                            open({ groupId, academicYear: plan.academicYear, planId: plan.id })
                          }
                        >
                          <span>{plan.title}</span>
                          <Badge value={plan.status === 'taught' ? 'approved' : 'planned'}>
                            {plan.status === 'taught' ? 'Taught' : 'Planned'}
                          </Badge>
                          <ChevronRight size={14} />
                        </button>
                      ))}
                      {!matching.length && <span className="small muted">No lesson plan yet</span>}
                      {editable.has(groupId) &&
                        session.status !== 'cancelled' &&
                        session.status !== 'completed' && (
                          <Button
                            small
                            variant="ghost"
                            onClick={() =>
                              open({
                                groupId,
                                academicYear: academicYearForDate(session.date),
                                plannedDate: session.date,
                                period: Math.max(1, period),
                                sessionId: session.id,
                                itemId: item.id,
                              })
                            }
                          >
                            <Plus size={12} /> Add lesson plan
                          </Button>
                        )}
                    </div>
                  );
                })}
            </div>
          </section>
        ))}
      </div>
    </Panel>
  );
}
