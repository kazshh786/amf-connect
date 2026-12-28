import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  MapPin,
  X,
} from 'lucide-react';
import {
  academicYearForDate,
  type Bootstrap,
  type Role,
  type ScheduleItem,
  type Session,
} from '@amf/contracts';
import { Badge, Button, dateText, type ViewProps } from './ui';
import { downloadCalendar } from './calendar';
import {
  calendarItems,
  calendarProgrammes,
  layoutCalendarItems,
  londonClock,
  matchingCalendarPlans,
  shiftSunday,
  sundayForDate,
  unscheduledCalendarPlans,
  type CalendarMode,
  type CalendarScope,
} from './sunday-calendar-model';
import './sunday-calendar.css';

const minute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const timeLabel = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const groupName = (p: ViewProps, id: string) => {
  const group = p.data.groups.find((value) => value.id === id);
  if (!group) return '';
  return `${p.data.subjects.find((value) => value.id === group.subjectId)?.name || ''} ${group.name}`.trim();
};
const initialDate = (p: ViewProps, mode: CalendarMode = 'operational') => {
  const date = londonClock().date;
  const programmes = calendarProgrammes(p.data, p.role, mode)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));
  const selected = programmes.find((value) => value.id === p.session?.id);
  if (selected) return selected.date;
  return programmes.find((value) => value.date >= date)?.date || sundayForDate(date);
};

function ActivityDetail({
  p,
  session,
  item,
  onEdit,
  onRemove,
}: {
  p: ViewProps;
  session: Session;
  item: ScheduleItem;
  onEdit?: (item: ScheduleItem) => void;
  onRemove?: (item: ScheduleItem) => void;
}) {
  const plans = matchingCalendarPlans(p.data, p.role, session, item);
  const groups = item.groupIds.filter((id) => groupName(p, id));
  const editable = new Set(p.role === 'parent' ? [] : p.data.editablePlanGroupIds);
  const staff = item.slots
    .map((slot) => p.data.staff.find((person) => person.id === slot.staffId)?.name)
    .filter((name): name is string => !!name);
  const openPlan = (intent: Parameters<NonNullable<ViewProps['openCurriculum']>>[0]) => {
    p.close();
    if (p.openCurriculum) p.openCurriculum(intent);
    else p.navigate('Curriculum');
  };
  return (
    <div className="sunday-activity-detail">
      <div className="sunday-detail-meta">
        <Badge value={session.status} />
        <span>{item.kind}</span>
      </div>
      <p className="sunday-detail-time">
        <Clock3 size={18} aria-hidden="true" /> {item.start}–{item.end}
      </p>
      <p className="sunday-detail-location">
        <MapPin size={18} aria-hidden="true" /> {item.location || 'Location to be confirmed'}
      </p>
      {!!groups.length && (
        <section>
          <h3>Classes</h3>
          <p>{groups.map((id) => groupName(p, id)).join(' · ')}</p>
        </section>
      )}
      {p.role !== 'parent' && !!staff.length && (
        <section>
          <h3>Assigned staff</h3>
          <p>{[...new Set(staff)].join(', ')}</p>
        </section>
      )}
      {item.instructions && (
        <section>
          <h3>Activity notes</h3>
          <p className="sunday-detail-notes">{item.instructions}</p>
        </section>
      )}
      {p.role !== 'parent' && (plans.length > 0 || item.kind === 'Lesson') && (
        <section className="sunday-detail-plans">
          <h3>Lesson plans & resources</h3>
          {plans.map((plan) => (
            <button
              type="button"
              key={plan.id}
              aria-label={`Open lesson plan: ${plan.title}`}
              className="sunday-plan-link"
              onClick={() =>
                openPlan({
                  groupId: plan.groupId,
                  academicYear: plan.academicYear,
                  planId: plan.id,
                })
              }
            >
              <BookOpen size={18} aria-hidden="true" />
              <span>
                <strong>{plan.title}</strong>
                <small>
                  {groupName(p, plan.groupId)} · {plan.status === 'taught' ? 'Taught' : 'Planned'}
                  {plan.files.length ? ` · ${plan.files.length} files` : ''}
                </small>
              </span>
              <ArrowUpRight size={17} aria-hidden="true" />
            </button>
          ))}
          {!plans.length && <p>No lesson plan has been added for this activity yet.</p>}
          {session.status !== 'cancelled' &&
            session.status !== 'completed' &&
            groups
              .filter((id) => editable.has(id) && !plans.some((plan) => plan.groupId === id))
              .map((groupId) => {
                const context = item.lessonPeriodContext;
                const period =
                  context?.sessionId === session.id &&
                  context.sessionVersion === session.version &&
                  context.date === session.date
                    ? context.periods[groupId]
                    : session.items
                        .filter(
                          (value) => value.kind === 'Lesson' && value.groupIds.includes(groupId),
                        )
                        .slice()
                        .sort(
                          (a, b) =>
                            a.start.localeCompare(b.start) ||
                            a.end.localeCompare(b.end) ||
                            a.id.localeCompare(b.id),
                        )
                        .findIndex((value) => value.id === item.id) + 1;
                return (
                  <Button
                    key={groupId}
                    onClick={() =>
                      openPlan({
                        groupId,
                        academicYear: academicYearForDate(session.date),
                        plannedDate: session.date,
                        period: Math.max(1, period || 1),
                        sessionId: session.id,
                        itemId: item.id,
                      })
                    }
                  >
                    Plan {groupName(p, groupId)} <ArrowUpRight size={15} aria-hidden="true" />
                  </Button>
                );
              })}
        </section>
      )}
      {(onEdit || onRemove) && (
        <div className="sunday-detail-actions">
          {onEdit && <Button onClick={() => onEdit(item)}>Edit activity</Button>}
          {onRemove && (
            <Button variant="danger" onClick={() => onRemove(item)}>
              Remove activity
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export interface SundayCalendarProps {
  p: ViewProps;
  date?: string;
  onDateChange?: (date: string) => void;
  compact?: boolean;
  mode?: CalendarMode;
  onEdit?: (item: ScheduleItem) => void;
  onRemove?: (item: ScheduleItem) => void;
}

/** A date-only Sunday view. Browsing the rail never changes the working programme. */
export function SundayCalendar({
  p,
  date,
  onDateChange,
  compact = false,
  mode = 'operational',
  onEdit,
  onRemove,
}: SundayCalendarProps) {
  const [localDate, setLocalDate] = useState(() => initialDate(p, mode));
  const [scope, setScope] = useState<CalendarScope>(() => (p.role === 'admin' ? 'all' : 'mine'));
  const [presentation, setPresentation] = useState<'day' | 'agenda'>('day');
  const [dateError, setDateError] = useState('');
  const [clock, setClock] = useState(() => londonClock());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(londonClock()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const selectedDate = date || localDate;
  const programmes = calendarProgrammes(p.data, p.role, mode);
  const session =
    programmes.find((value) => value.id === p.session?.id && value.date === selectedDate) ||
    programmes.find((value) => value.date === selectedDate) ||
    null;
  const canSeeAll = p.role !== 'parent' && (p.role === 'admin' || p.data.actor.allClasses);
  const effectiveScope = mode === 'working' ? 'all' : canSeeAll ? scope : 'mine';
  const items = session ? calendarItems(p.data, p.role, session, effectiveScope) : [];
  const awaitingPlans =
    mode === 'working'
      ? []
      : unscheduledCalendarPlans(p.data, p.role, selectedDate, effectiveScope);
  const layout = useMemo(() => layoutCalendarItems(items), [items]);
  const maxColumns = Math.max(1, ...layout.events.map((event) => event.columns));
  const ownIds = new Set(
    p.data.staff
      .filter((person) => person.active && person.userId === p.data.actor.id)
      .map((person) => person.id),
  );
  const duties = (session?.items || [])
    .filter((item) => item.slots.some((slot) => !!slot.staffId && ownIds.has(slot.staffId)))
    .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  const isToday = selectedDate === clock.date;
  const isPast = selectedDate < clock.date;
  const nextDuty = isPast
    ? undefined
    : duties.find((item) => !isToday || minute(item.end) > clock.minutes);
  const dutyNow = !!nextDuty && isToday && minute(nextDuty.start) <= clock.minutes;
  const closed = session?.status === 'cancelled' || session?.status === 'completed';
  const changeDate = (value: string) => {
    let validSunday = false;
    try {
      validSunday = sundayForDate(value) === value;
    } catch {
      // Date inputs can be temporarily empty or contain an incomplete date.
    }
    if (!validSunday) {
      setDateError('Choose a Sunday to view its timetable.');
      return;
    }
    setDateError('');
    setLocalDate(value);
    onDateChange?.(value);
  };
  const showActivity = (item: ScheduleItem) => {
    if (!session) return;
    const actorId = p.data.actor.id;
    const activityFingerprint = (data: Bootstrap, currentRole: Role): string | null => {
      if (data.actor.id !== actorId || currentRole !== p.role) return null;
      const programme = calendarProgrammes(data, currentRole, mode).find(
        (value) => value.id === session.id && value.date === selectedDate,
      );
      if (!programme) return null;
      const activity = calendarItems(data, currentRole, programme, effectiveScope).find(
        (value) => value.id === item.id,
      );
      if (!activity) return null;
      return JSON.stringify({
        actorId,
        role: currentRole,
        mode,
        scope: effectiveScope,
        programme: [programme.id, programme.date, programme.version, programme.status],
        activity,
        plans: matchingCalendarPlans(data, currentRole, programme, activity).map((plan) => [
          plan.id,
          plan.version,
          plan.canEdit,
          plan.canComplete,
        ]),
        editableGroups: [...data.editablePlanGroupIds].sort(),
        labels: data.groups.filter((group) => activity.groupIds.includes(group.id)),
        staff: data.staff
          .filter((person) => activity.slots.some((slot) => slot.staffId === person.id))
          .map((person) => [person.id, person.name, person.active]),
      });
    };
    const openedFingerprint = activityFingerprint(p.data, p.role);
    if (openedFingerprint === null) return;
    p.open(
      item.title,
      <ActivityDetail
        p={p}
        session={session}
        item={item}
        onEdit={mode === 'working' && !closed ? onEdit : undefined}
        onRemove={mode === 'working' && !closed ? onRemove : undefined}
      />,
      dateText(session.date),
      (data, currentRole) => activityFingerprint(data, currentRole) === openedFingerprint,
    );
  };
  const kindClass = (item: ScheduleItem) => {
    if (item.kind === 'Lesson') {
      if (item.groupIds.some((id) => id.startsWith('islamic-studies/'))) return 'islamic';
      if (item.groupIds.some((id) => id.startsWith('arabic/'))) return 'arabic';
      if (item.groupIds.some((id) => id.startsWith('urdu/'))) return 'urdu';
      return 'lesson';
    }
    return item.kind === 'Break' ? 'break' : item.kind === 'Salah' ? 'salah' : 'activity';
  };
  return (
    <section
      className={`sunday-calendar ${compact ? 'compact' : ''}`}
      aria-label={compact ? 'Sunday calendar preview' : 'Sunday timetable'}
    >
      <div className="sunday-calendar-controls">
        {mode !== 'working' && (
          <>
            <div className="sunday-week-navigation">
              <Button
                variant="ghost"
                aria-label="Previous Sunday"
                onClick={() => changeDate(shiftSunday(selectedDate, -1))}
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </Button>
              <span className="sunday-date-title" aria-live="polite">
                {dateText(selectedDate, true)}
              </span>
              <Button
                variant="ghost"
                aria-label="Next Sunday"
                onClick={() => changeDate(shiftSunday(selectedDate, 1))}
              >
                <ChevronRight size={20} aria-hidden="true" />
              </Button>
            </div>
            <div className="sunday-date-tools">
              <label className="sunday-date-picker">
                <CalendarDays size={16} aria-hidden="true" />
                <span className="sr-only">Calendar Sunday</span>
                <input
                  type="date"
                  aria-label="Calendar Sunday"
                  min="1970-01-04"
                  step={7}
                  value={selectedDate}
                  onChange={(event) => changeDate(event.target.value)}
                  aria-invalid={!!dateError}
                />
              </label>
              <Button small onClick={() => changeDate(sundayForDate(clock.date))}>
                This Sunday
              </Button>
            </div>
            {dateError && (
              <p className="sunday-date-error" role="alert">
                {dateError}
              </p>
            )}
          </>
        )}
        <div className="sunday-view-options">
          {canSeeAll && mode !== 'working' ? (
            <div className="sunday-segmented" aria-label="Timetable scope">
              <button
                type="button"
                aria-pressed={scope === 'mine'}
                onClick={() => setScope('mine')}
              >
                My timetable
              </button>
              <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
                All classes
              </button>
            </div>
          ) : (
            <span className="sunday-scope-label">
              {mode === 'working'
                ? 'Programme preview'
                : p.role === 'parent'
                  ? 'Family programme'
                  : 'My timetable'}
            </span>
          )}
          <div className="sunday-segmented sunday-presentation" aria-label="Calendar view">
            <button
              type="button"
              aria-pressed={presentation === 'day'}
              onClick={() => setPresentation('day')}
            >
              Day
            </button>
            <button
              type="button"
              aria-pressed={presentation === 'agenda'}
              onClick={() => setPresentation('agenda')}
            >
              Agenda
            </button>
          </div>
          {!compact && mode !== 'working' && session && (
            <Button small disabled={!items.length} onClick={() => downloadCalendar(session, items)}>
              <Download size={15} aria-hidden="true" /> Export calendar
            </Button>
          )}
        </div>
      </div>
      <div className="sunday-calendar-content">
        {session ? (
          <>
            <div className="sunday-programme-heading">
              <div>
                <strong>{session.title}</strong>
                <span>{dateText(selectedDate)} · London time</span>
              </div>
              <Badge value={session.status} />
            </div>
            {session.status === 'cancelled' && (
              <p className="sunday-status-note">
                This Sunday has been cancelled. These activities are shown for reference.
              </p>
            )}
            {session.status === 'draft' && (
              <p className="sunday-status-note">
                Draft programme · Staff will see it after publication.
              </p>
            )}
            {p.role !== 'parent' && mode !== 'working' && !closed && (
              <div className={`sunday-up-next ${dutyNow ? 'now' : ''}`}>
                <Clock3 size={18} aria-hidden="true" />
                <div>
                  <span>
                    {isPast
                      ? 'Past Sunday'
                      : isToday && !nextDuty && duties.length
                        ? 'No more duties today'
                        : dutyNow
                          ? 'On duty now'
                          : 'Your next duty'}
                  </span>
                  {nextDuty ? (
                    <>
                      <strong>{nextDuty.title}</strong>
                      <small>
                        {nextDuty.start}–{nextDuty.end}
                        {nextDuty.location ? ` · ${nextDuty.location}` : ''}
                      </small>
                    </>
                  ) : (
                    <strong>
                      {duties.length
                        ? 'All scheduled duties have ended'
                        : 'No duties assigned this Sunday'}
                    </strong>
                  )}
                </div>
              </div>
            )}
            {!items.length ? (
              <div className="sunday-calendar-empty">
                <CalendarDays size={27} aria-hidden="true" />
                <h3>No activities in this view</h3>
                <p>
                  {canSeeAll && effectiveScope === 'mine'
                    ? 'Switch to All classes to see the full programme.'
                    : 'Your activities will appear here when they are assigned and published.'}
                </p>
              </div>
            ) : presentation === 'agenda' ? (
              <ol className="sunday-accessible-agenda">
                {layout.events.map(({ item }) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`sunday-agenda-event ${kindClass(item)}`}
                      aria-label={`${item.title}, ${item.start} to ${item.end}`}
                      onClick={() => showActivity(item)}
                    >
                      <span>
                        {item.start}–{item.end}
                      </span>
                      <strong>{item.title}</strong>
                      {item.location && <small>{item.location}</small>}
                      <ArrowUpRight size={15} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <div
                className="sunday-grid-scroll"
                role="region"
                aria-label="Sunday time grid"
                tabIndex={0}
              >
                <div
                  className="sunday-time-grid"
                  style={{
                    height: `${(layout.end - layout.start) * 0.14}rem`,
                    minWidth:
                      maxColumns > 1 ? `${4 + maxColumns * (compact ? 9 : 12)}rem` : undefined,
                  }}
                >
                  {layout.ticks.map((tick) => (
                    <div
                      key={tick}
                      className={`sunday-time-tick ${tick % 60 === 0 ? 'hour' : ''}`}
                      style={{ top: `${(tick - layout.start) * 0.14}rem` }}
                    >
                      <span>{timeLabel(tick)}</span>
                      <i aria-hidden="true" />
                    </div>
                  ))}
                  <div className="sunday-events-layer">
                    {layout.events.map(({ item, start, end, column, columns }) => {
                      const plans = matchingCalendarPlans(p.data, p.role, session, item);
                      return (
                        <button
                          type="button"
                          key={item.id}
                          className={`sunday-calendar-event ${kindClass(item)} ${end - start < 25 ? 'short' : ''} ${closed ? 'closed' : ''}`}
                          aria-label={`${item.title}, ${item.start} to ${item.end}`}
                          title={`${item.start}–${item.end} · ${item.title}${item.location ? ` · ${item.location}` : ''}. Open for full details.`}
                          style={{
                            top: `${(start - layout.start) * 0.14}rem`,
                            height: `calc(${(end - start) * 0.14}rem - 3px)`,
                            left: `${(column * 100) / columns}%`,
                            width: `calc(${100 / columns}% - 5px)`,
                          }}
                          onClick={() => showActivity(item)}
                        >
                          <span className="sunday-event-time">
                            {item.start}–{item.end}
                          </span>
                          <strong className="sunday-event-title">{item.title}</strong>
                          <span className="sunday-event-location">
                            {item.location || item.kind}
                          </span>
                          {!!plans.length && (
                            <span className="sunday-event-plan">
                              <BookOpen size={12} aria-hidden="true" />{' '}
                              {plans.length === 1 ? plans[0].title : `${plans.length} lesson plans`}
                            </span>
                          )}
                        </button>
                      );
                    })}
                    {isToday &&
                      !closed &&
                      clock.minutes >= layout.start &&
                      clock.minutes < layout.end && (
                        <div
                          className="sunday-now-line"
                          style={{ top: `${(clock.minutes - layout.start) * 0.14}rem` }}
                        >
                          <span>Now {timeLabel(clock.minutes)}</span>
                        </div>
                      )}
                  </div>
                </div>
              </div>
            )}
            {!!items.length && (
              <p className="sunday-calendar-hint">
                Select an activity for its details{p.role !== 'parent' ? ' and lesson plans' : ''}.
                {maxColumns > 1 && presentation === 'day'
                  ? ' Scroll across to see parallel activities.'
                  : ''}
              </p>
            )}
          </>
        ) : (
          <div className="sunday-calendar-empty">
            <CalendarDays size={29} aria-hidden="true" />
            <h3>
              {p.role === 'admin'
                ? 'No programme for this Sunday'
                : 'No published programme for this Sunday'}
            </h3>
            <p>{dateText(selectedDate)}</p>
            <p>Browse another Sunday using the arrows or choose a date.</p>
          </div>
        )}
        {!!awaitingPlans.length && (
          <section className="sunday-awaiting-plans">
            <h3>Lesson plans awaiting a timetable</h3>
            <p>
              These plans are dated for this Sunday. Times will appear when the matching programme
              is published.
            </p>
            {awaitingPlans.map((plan) => (
              <button
                key={plan.id}
                type="button"
                className="sunday-plan-link"
                aria-label={`Open lesson plan: ${plan.title}`}
                onClick={() => {
                  p.close();
                  if (p.openCurriculum)
                    p.openCurriculum({
                      groupId: plan.groupId,
                      academicYear: plan.academicYear,
                      planId: plan.id,
                    });
                  else p.navigate('Curriculum');
                }}
              >
                <BookOpen size={17} aria-hidden="true" />
                <span>
                  <strong>{plan.title}</strong>
                  <small>
                    {groupName(p, plan.groupId)} · Period {plan.period} ·{' '}
                    {plan.status === 'taught' ? 'Taught' : 'Planned'}
                  </small>
                </span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            ))}
          </section>
        )}
      </div>
    </section>
  );
}

export default SundayCalendar;

export function StaffCalendarPanel({
  p,
  expanded,
  onExpandedChange,
}: {
  p: ViewProps;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const [date, setDate] = useState(() => initialDate(p));
  const [desktop, setDesktop] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 80rem)').matches,
  );
  const drawer = useRef<HTMLDialogElement>(null);
  const rail = useRef<HTMLElement>(null);
  const railToggleRequested = useRef(false);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 80rem)');
    const changed = () => setDesktop(media.matches);
    changed();
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);
  useEffect(() => {
    const dialog = drawer.current;
    if (!desktop && expanded && dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, [desktop, expanded]);
  useEffect(() => {
    if (!railToggleRequested.current) return;
    railToggleRequested.current = false;
    if (desktop)
      rail.current?.querySelector<HTMLButtonElement>('[data-calendar-rail-toggle]')?.focus();
  }, [desktop, expanded]);
  const toggleFromRail = (next: boolean) => {
    railToggleRequested.current = true;
    onExpandedChange(next);
  };
  const dismissDrawer = () => {
    // Close while the dialog is still connected so the browser can restore its launcher focus.
    drawer.current?.close();
    onExpandedChange(false);
  };
  const contextual: ViewProps = {
    ...p,
    open: (...args) => {
      if (!desktop) dismissDrawer();
      p.open(...args);
    },
    openCurriculum: (intent) => {
      if (!desktop) dismissDrawer();
      if (p.openCurriculum) p.openCurriculum(intent);
      else p.navigate('Curriculum');
    },
  };
  const calendar = <SundayCalendar p={contextual} date={date} onDateChange={setDate} compact />;
  if (!desktop)
    return expanded ? (
      <dialog
        ref={drawer}
        id="sunday-calendar-panel"
        data-tutorial-anchor="calendar"
        className="sunday-calendar-drawer"
        aria-labelledby="sunday-calendar-drawer-title"
        onCancel={(event) => {
          event.preventDefault();
          dismissDrawer();
        }}
      >
        <header className="sunday-rail-heading">
          <div>
            <CalendarDays size={21} aria-hidden="true" />
            <h2 id="sunday-calendar-drawer-title">Sunday calendar</h2>
          </div>
          <Button variant="ghost" aria-label="Close calendar panel" onClick={dismissDrawer}>
            <X size={20} aria-hidden="true" />
          </Button>
        </header>
        {calendar}
      </dialog>
    ) : null;
  return (
    <aside
      ref={rail}
      id="sunday-calendar-panel"
      data-tutorial-anchor="calendar"
      className={`sunday-calendar-rail ${expanded ? 'expanded' : 'collapsed'}`}
      aria-label="Sunday calendar panel"
    >
      {expanded ? (
        <>
          <header className="sunday-rail-heading">
            <div>
              <CalendarDays size={20} aria-hidden="true" />
              <h2>Sunday calendar</h2>
            </div>
            <Button
              data-calendar-rail-toggle
              variant="ghost"
              aria-label="Collapse calendar panel"
              onClick={() => toggleFromRail(false)}
            >
              <ChevronRight size={19} aria-hidden="true" />
            </Button>
          </header>
          {calendar}
        </>
      ) : (
        <button
          type="button"
          data-calendar-rail-toggle
          className="sunday-rail-expand"
          aria-label="Expand calendar panel"
          aria-expanded={false}
          onClick={() => toggleFromRail(true)}
        >
          <CalendarDays size={21} aria-hidden="true" />
          <span>Sunday calendar</span>
          <ChevronLeft size={17} aria-hidden="true" />
        </button>
      )}
    </aside>
  );
}
