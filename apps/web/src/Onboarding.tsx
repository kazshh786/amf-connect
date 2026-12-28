import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Role } from '@amf/contracts';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Compass,
  GraduationCap,
  Info,
  Mail,
  Pause,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { Button, Empty, Heading, Modal } from './ui';
import {
  ROLE_TUTORIAL_INTRO,
  TUTORIAL_VERSION,
  guideForPage,
  quickStartFor,
  tutorialsFor,
  type TutorialGuide,
} from './onboarding-content';
import {
  emptyTutorialProgress,
  parseTutorialProgress,
  serializeTutorialProgress,
  tutorialStorageKey,
  type TutorialProgress,
} from './onboarding-progress';
import './onboarding.css';

export interface TutorialProviderProps {
  accountId: string;
  role: Role;
  view: string;
  onNavigate: (view: string) => void;
  availableViews: string[];
  suspended?: boolean;
  contactEmail: string;
  teachingAdmin: boolean;
  children: React.ReactNode;
}

interface ActiveGuide {
  id: string;
  index: number;
  collapsed: boolean;
}

interface TutorialContextValue extends Omit<TutorialProviderProps, 'children' | 'availableViews'> {
  guides: TutorialGuide[];
  quickStart: TutorialGuide;
  progress: TutorialProgress;
  storageAvailable: boolean;
  active: ActiveGuide | null;
  completedGuide: TutorialGuide | null;
  focusStep: number;
  focusHub: number;
  focusCompletion: number;
  start: (guideId: string, stepId?: string) => void;
  resume: () => void;
  move: (offset: number) => void;
  pause: () => void;
  finish: () => void;
  dismissWelcome: () => void;
  toggleCollapsed: () => void;
  dismissCompletion: () => void;
  openHub: () => void;
  reset: () => void;
}

const TutorialContext = createContext<TutorialContextValue | null>(null);
const roleLabel = (role: Role) =>
  role === 'admin' ? 'Administrator' : role === 'teacher' ? 'Teacher' : 'Parent';
const RoleIcon = ({ role }: { role: Role }) => {
  const Icon = role === 'admin' ? ShieldCheck : role === 'teacher' ? GraduationCap : Users;
  return <Icon size={20} aria-hidden="true" />;
};

function useTutorial() {
  const context = useContext(TutorialContext);
  if (!context) throw new Error('Tutorial components need a TutorialProvider.');
  return context;
}

function focusHelpButton() {
  // These are explicit dismiss/pause actions; allow the browser to reveal the launcher.
  document.querySelector<HTMLButtonElement>('[data-tutorial-help-button]')?.focus();
}

function useNativeDialogOpen() {
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    // Feature pages can own their forms locally, outside the app's shared modal state.
    const update = () => setOpen(document.querySelector('dialog[open]') !== null);
    const observer = new MutationObserver(update);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    update();
    return () => observer.disconnect();
  }, []);
  return open;
}

/** Key the session internally as well as at the workspace boundary: roles never share progress. */
export function TutorialProvider(props: TutorialProviderProps) {
  return (
    <TutorialSession
      key={tutorialStorageKey(props.accountId, props.role, TUTORIAL_VERSION)}
      {...props}
    />
  );
}

function TutorialSession(props: TutorialProviderProps) {
  const { accountId, role, view, onNavigate, availableViews } = props;
  const nativeDialogOpen = useNativeDialogOpen();
  const allowedKey = availableViews.join('\u0000');
  const guides = useMemo(
    () =>
      tutorialsFor(role).filter((guide) =>
        guide.steps.every((step) => availableViews.includes(step.view)),
      ),
    [role, allowedKey],
  );
  const quickStart = quickStartFor(role);
  const storageKey = tutorialStorageKey(accountId, role, TUTORIAL_VERSION);
  const [initial] = useState(() => {
    try {
      return {
        progress: parseTutorialProgress(localStorage.getItem(storageKey), guides, TUTORIAL_VERSION),
        available: true,
      };
    } catch {
      return { progress: emptyTutorialProgress(TUTORIAL_VERSION), available: false };
    }
  });
  const [progress, setProgress] = useState(initial.progress);
  const [storageAvailable, setStorageAvailable] = useState(initial.available);
  const [active, setActive] = useState<ActiveGuide | null>(null);
  const [completedGuide, setCompletedGuide] = useState<TutorialGuide | null>(null);
  const [focusStep, setFocusStep] = useState(0);
  const [focusHub, setFocusHub] = useState(0);
  const [focusCompletion, setFocusCompletion] = useState(0);
  useEffect(() => {
    try {
      localStorage.setItem(
        storageKey,
        serializeTutorialProgress(progress, guides, TUTORIAL_VERSION),
      );
      setStorageAvailable(true);
    } catch {
      setStorageAvailable(false);
    }
  }, [storageKey, progress, guides]);

  const start = (guideId: string, stepId?: string) => {
    const guide = guides.find((candidate) => candidate.id === guideId);
    if (!guide?.steps.length) return;
    const requested = stepId ? guide.steps.findIndex((step) => step.id === stepId) : 0;
    const index = Math.max(0, requested);
    const step = guide.steps[index];
    if (!availableViews.includes(step.view)) return;
    setActive({ id: guide.id, index, collapsed: false });
    setCompletedGuide(null);
    setProgress((previous) => ({
      ...previous,
      welcomeDismissed: true,
      resume: { guideId: guide.id, stepId: step.id },
    }));
    if (view !== step.view) onNavigate(step.view);
    setFocusStep((previous) => previous + 1);
  };
  const resume = () => {
    if (progress.resume) start(progress.resume.guideId, progress.resume.stepId);
  };
  const move = (offset: number) => {
    const guide = guides.find((candidate) => candidate.id === active?.id);
    if (!guide || !active) return;
    const index = Math.max(0, Math.min(guide.steps.length - 1, active.index + offset));
    const step = guide.steps[index];
    if (!availableViews.includes(step.view)) return;
    setActive({ ...active, index, collapsed: false });
    setProgress((previous) => ({ ...previous, resume: { guideId: guide.id, stepId: step.id } }));
    if (view !== step.view) onNavigate(step.view);
    setFocusStep((previous) => previous + 1);
  };
  const pause = () => {
    setActive(null);
    focusHelpButton();
  };
  const finish = () => {
    const guide = guides.find((candidate) => candidate.id === active?.id);
    if (!guide || !active || active.index !== guide.steps.length - 1) return;
    setProgress((previous) => ({
      ...previous,
      welcomeDismissed: true,
      completed: [...new Set([...previous.completed, guide.id])],
      resume: null,
    }));
    setActive(null);
    setCompletedGuide(guide);
    setFocusCompletion((previous) => previous + 1);
  };
  const openHub = () => {
    // Browsing the library pauses the current guide but retains its position.
    setActive(null);
    setCompletedGuide(null);
    if (availableViews.includes('Help & tutorials')) onNavigate('Help & tutorials');
    setFocusHub((previous) => previous + 1);
  };
  const context: TutorialContextValue = {
    ...props,
    suspended: !!props.suspended || nativeDialogOpen,
    guides,
    quickStart,
    progress,
    storageAvailable,
    active,
    completedGuide,
    focusStep,
    focusHub,
    focusCompletion,
    start,
    resume,
    move,
    pause,
    finish,
    openHub,
    dismissWelcome: () => {
      setProgress((previous) => ({ ...previous, welcomeDismissed: true }));
      focusHelpButton();
    },
    toggleCollapsed: () => {
      setActive((previous) => (previous ? { ...previous, collapsed: !previous.collapsed } : null));
    },
    dismissCompletion: () => {
      setCompletedGuide(null);
      focusHelpButton();
    },
    reset: () => {
      setActive(null);
      setCompletedGuide(null);
      setProgress(emptyTutorialProgress(TUTORIAL_VERSION));
    },
  };
  return <TutorialContext.Provider value={context}>{props.children}</TutorialContext.Provider>;
}

export function TutorialWelcome() {
  const tutorial = useTutorial();
  if (
    tutorial.view !== 'Overview' ||
    tutorial.active ||
    tutorial.completedGuide ||
    tutorial.progress.welcomeDismissed ||
    tutorial.suspended
  )
    return null;
  const intro = ROLE_TUTORIAL_INTRO[tutorial.role];
  return (
    <section className="tutorial-welcome" aria-label="Welcome tutorial">
      <span className="tutorial-welcome-icon">
        <Compass size={25} aria-hidden="true" />
      </span>
      <div className="tutorial-welcome-copy">
        <span className="tutorial-eyebrow">A little guidance, whenever you need it</span>
        <h2>{intro.title}</h2>
        <p>{intro.description}</p>
        <div className="tutorial-actions">
          <Button variant="primary" onClick={() => tutorial.start(tutorial.quickStart.id)}>
            <Play size={17} aria-hidden="true" /> Start my tutorial
          </Button>
          <Button variant="ghost" onClick={tutorial.dismissWelcome}>
            Maybe later
          </Button>
        </div>
      </div>
    </section>
  );
}

export function TutorialHelpButton() {
  const tutorial = useTutorial();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const contextual = guideForPage(tutorial.role, tutorial.view);
  const pageGuide = tutorial.guides.find((guide) => guide.id === contextual?.id);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        focusHelpButton();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (open) first.current?.focus();
  }, [open]);
  return (
    <div className="tutorial-help-wrap" ref={wrap}>
      <Button
        small
        data-tutorial-help-button
        className="tutorial-help-button"
        aria-label="Help & tutorials"
        aria-expanded={open}
        aria-controls="tutorial-help-options"
        onClick={() => setOpen((previous) => !previous)}
      >
        <CircleHelp size={18} aria-hidden="true" />
        <span>Help</span>
      </Button>
      {open && (
        <div
          id="tutorial-help-options"
          className="tutorial-help-options"
          role="region"
          aria-label="Tutorial help options"
        >
          <span className="tutorial-eyebrow">{roleLabel(tutorial.role)} guidance</span>
          <button
            ref={first}
            type="button"
            onClick={() => {
              setOpen(false);
              tutorial.openHub();
            }}
          >
            <BookOpen size={18} aria-hidden="true" /> Browse all tutorials
          </button>
          {pageGuide && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                tutorial.start(pageGuide.id);
              }}
            >
              <Compass size={18} aria-hidden="true" /> Help with this page
            </button>
          )}
          {tutorial.progress.resume && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                tutorial.resume();
              }}
            >
              <Play size={18} aria-hidden="true" /> Resume tutorial
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function TutorialCoach() {
  const tutorial = useTutorial();
  const heading = useRef<HTMLHeadingElement>(null);
  const completionHeading = useRef<HTMLHeadingElement>(null);
  const lastFocus = useRef(0);
  const lastCompletionFocus = useRef(0);
  const guide = tutorial.guides.find((candidate) => candidate.id === tutorial.active?.id);
  const step = guide && tutorial.active ? guide.steps[tutorial.active.index] : null;
  useLayoutEffect(() => {
    if (tutorial.suspended || !step || !tutorial.active || tutorial.active.collapsed) return;
    if (tutorial.focusStep > lastFocus.current) {
      lastFocus.current = tutorial.focusStep;
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }, [tutorial.focusStep, tutorial.suspended, tutorial.active, step]);
  useLayoutEffect(() => {
    if (tutorial.suspended || !tutorial.completedGuide) return;
    if (tutorial.focusCompletion > lastCompletionFocus.current) {
      lastCompletionFocus.current = tutorial.focusCompletion;
      completionHeading.current?.focus({ preventScroll: true });
      completionHeading.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }, [tutorial.focusCompletion, tutorial.completedGuide, tutorial.suspended]);
  useEffect(() => {
    if (!step || tutorial.suspended || tutorial.active?.collapsed || tutorial.view !== step.view)
      return;
    const visible = (element: HTMLElement | null) => {
      if (!element || getComputedStyle(element).visibility === 'hidden') return false;
      const rect = element.getBoundingClientRect();
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.right > 0 &&
        rect.bottom > 0 &&
        rect.left < window.innerWidth &&
        rect.top < window.innerHeight
      );
    };
    const requested = document.querySelector<HTMLElement>(
      `[data-tutorial-anchor="${step.target || 'page'}"]`,
    );
    const target = visible(requested)
      ? requested
      : document.querySelector<HTMLElement>('[data-tutorial-anchor="page"]');
    target?.setAttribute('data-tutorial-highlight', 'true');
    return () => target?.removeAttribute('data-tutorial-highlight');
  }, [step, tutorial.view, tutorial.active?.collapsed, tutorial.suspended]);
  if (tutorial.suspended) return null;
  if (tutorial.completedGuide) {
    return (
      <section className="tutorial-complete" aria-label="Tutorial completed">
        <CheckCircle2 size={30} aria-hidden="true" />
        <div>
          <span className="tutorial-eyebrow">Guide completed</span>
          <h2 ref={completionHeading} tabIndex={-1}>
            You’ve finished {tutorial.completedGuide.title}
          </h2>
          <p>
            You can return to this guide whenever you need it. Your Madrassa records only change
            when you use the app’s own save or submit actions.
          </p>
          <div className="tutorial-actions">
            <Button variant="primary" onClick={tutorial.openHub}>
              Browse all tutorials <ArrowRight size={17} aria-hidden="true" />
            </Button>
            <Button variant="ghost" onClick={tutorial.dismissCompletion}>
              Continue with my work
            </Button>
          </div>
        </div>
      </section>
    );
  }
  if (!guide || !step || !tutorial.active) return null;
  const active = tutorial.active;
  const last = active.index === guide.steps.length - 1;
  return (
    <section
      className={`tutorial-coach ${active.collapsed ? 'collapsed' : ''}`}
      role="region"
      aria-label="Tutorial guide coach"
    >
      <header className="tutorial-coach-header">
        <div>
          <span className="tutorial-eyebrow">
            {roleLabel(tutorial.role)} tutorial · Step {active.index + 1} of {guide.steps.length}
          </span>
          <p>{guide.title}</p>
        </div>
        <button
          className="tutorial-icon-button"
          type="button"
          aria-label={active.collapsed ? 'Expand tutorial' : 'Collapse tutorial'}
          aria-expanded={!active.collapsed}
          aria-controls="tutorial-coach-body"
          onClick={tutorial.toggleCollapsed}
        >
          {active.collapsed ? (
            <ChevronDown size={21} aria-hidden="true" />
          ) : (
            <ChevronUp size={21} aria-hidden="true" />
          )}
        </button>
      </header>
      <progress
        value={active.index + 1}
        max={guide.steps.length}
        aria-label="Tutorial step progress"
      />
      {!active.collapsed && (
        <div id="tutorial-coach-body" className="tutorial-coach-body">
          <h2 ref={heading} tabIndex={-1}>
            {step.title}
          </h2>
          <p>{step.body}</p>
          {step.checklist?.length ? (
            <ol>
              {step.checklist.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ol>
          ) : null}
          {step.tip && (
            <p className="tutorial-tip">
              <Info size={17} aria-hidden="true" />
              <span>{step.tip}</span>
            </p>
          )}
          {tutorial.view !== step.view && (
            <div className="tutorial-location-note">
              <p>
                This step belongs in <strong>{step.view}</strong>. You can keep working here or
                return to the guide’s page.
              </p>
              <Button onClick={() => tutorial.start(guide.id, step.id)}>
                Return to {step.view}
              </Button>
            </div>
          )}
          <div className="tutorial-coach-footer">
            <Button variant="ghost" onClick={tutorial.pause}>
              <Pause size={16} aria-hidden="true" /> Pause tutorial
            </Button>
            <div className="tutorial-actions">
              <Button disabled={active.index === 0} onClick={() => tutorial.move(-1)}>
                <ArrowLeft size={16} aria-hidden="true" /> Previous step
              </Button>
              <Button variant="primary" onClick={last ? tutorial.finish : () => tutorial.move(1)}>
                {last ? (
                  <>
                    Finish guide <Check size={17} aria-hidden="true" />
                  </>
                ) : (
                  <>
                    Next step <ArrowRight size={17} aria-hidden="true" />
                  </>
                )}
              </Button>
            </div>
          </div>
          <p className="tutorial-reading-note">
            Follow along at your own pace. Next step only moves the guide; it does not save, send or
            publish anything.
          </p>
        </div>
      )}
      {active.collapsed && (
        <div className="tutorial-collapsed-actions">
          <span>{step.title}</span>
          <Button variant="ghost" small onClick={tutorial.pause}>
            Pause tutorial
          </Button>
        </div>
      )}
    </section>
  );
}

function TutorialCard({ guide }: { guide: TutorialGuide }) {
  const tutorial = useTutorial();
  const completed = tutorial.progress.completed.includes(guide.id);
  const saved = tutorial.progress.resume?.guideId === guide.id;
  return (
    <article
      className={`tutorial-card ${completed ? 'completed' : ''}`}
      data-tutorial-guide={guide.id}
      aria-labelledby={`tutorial-card-${guide.id}`}
    >
      <div className="tutorial-card-meta">
        <span>{guide.category}</span>
        <span>{guide.minutes} min</span>
      </div>
      <h3 id={`tutorial-card-${guide.id}`}>{guide.title}</h3>
      <p>{guide.description}</p>
      <div className="tutorial-card-status">
        {completed ? (
          <span>
            <CheckCircle2 size={16} aria-hidden="true" /> Guide completed
          </span>
        ) : saved ? (
          <span>
            <Pause size={15} aria-hidden="true" /> In progress
          </span>
        ) : (
          <span>{guide.steps.length} guided steps</span>
        )}
      </div>
      <Button
        aria-label={`${completed ? 'Review' : 'Start'} guide: ${guide.title}`}
        onClick={() => tutorial.start(guide.id)}
      >
        {completed ? 'Review guide' : 'Start guide'} <ArrowRight size={17} aria-hidden="true" />
      </Button>
    </article>
  );
}

export function TutorialHub() {
  const tutorial = useTutorial();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All topics');
  const [resetOpen, setResetOpen] = useState(false);
  const headingWrap = useRef<HTMLDivElement>(null);
  const lastFocus = useRef(0);
  const categories = [...new Set(tutorial.guides.map((guide) => guide.category))];
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const filtered = tutorial.guides.filter((guide) => {
    if (category !== 'All topics' && guide.category !== category) return false;
    const searchable = [
      guide.title,
      guide.description,
      guide.category,
      ...guide.keywords,
      ...guide.steps.flatMap((step) => [
        step.title,
        step.body,
        ...(step.checklist || []),
        step.tip || '',
      ]),
    ]
      .join(' ')
      .toLocaleLowerCase();
    return terms.every((term) => searchable.includes(term));
  });
  const resumeGuide = tutorial.guides.find(
    (guide) => guide.id === tutorial.progress.resume?.guideId,
  );
  const resumeStep =
    resumeGuide?.steps.findIndex((step) => step.id === tutorial.progress.resume?.stepId) ?? -1;
  useLayoutEffect(() => {
    if (tutorial.focusHub > lastFocus.current) {
      lastFocus.current = tutorial.focusHub;
      if (tutorial.active || tutorial.completedGuide) return;
      const title = headingWrap.current?.querySelector<HTMLHeadingElement>('h1');
      title?.setAttribute('tabindex', '-1');
      title?.focus({ preventScroll: true });
    }
  }, [tutorial.focusHub, tutorial.active, tutorial.completedGuide]);
  return (
    <div className="tutorial-hub">
      <div ref={headingWrap}>
        <Heading
          eyebrow="A confident start, and help for every Sunday"
          title="Help & tutorials"
          description={`Step-by-step guidance for your ${roleLabel(tutorial.role).toLowerCase()} workspace.`}
        />
      </div>
      <section
        className="tutorial-hub-hero"
        aria-label={`${roleLabel(tutorial.role)} learning path`}
      >
        <div>
          <span className="tutorial-role-pill">
            <RoleIcon role={tutorial.role} /> {roleLabel(tutorial.role)} workspace
          </span>
          <h2>{ROLE_TUTORIAL_INTRO[tutorial.role].title}</h2>
          <p>{ROLE_TUTORIAL_INTRO[tutorial.role].description}</p>
          {tutorial.teachingAdmin && (
            <p className="tutorial-admin-note">
              Your account can administer and teach. Use the workspace selector to follow the guide
              for the role you are using; your guide progress is kept separately for each workspace.
            </p>
          )}
          <div className="tutorial-actions">
            <Button variant="primary" onClick={() => tutorial.start(tutorial.quickStart.id)}>
              <Play size={17} aria-hidden="true" />{' '}
              {tutorial.progress.completed.includes(tutorial.quickStart.id)
                ? 'Restart my tutorial'
                : 'Start my tutorial'}
            </Button>
          </div>
        </div>
        <div className="tutorial-path-progress">
          <span className="tutorial-progress-number">
            {tutorial.progress.completed.length}
            <small> / {tutorial.guides.length}</small>
          </span>
          <strong>Guides completed</strong>
          <progress
            value={tutorial.progress.completed.length}
            max={Math.max(1, tutorial.guides.length)}
            aria-label="Guides completed"
          />
          <p>
            {tutorial.storageAvailable
              ? 'Progress is saved in this browser for this account and workspace.'
              : 'Browser storage is unavailable. Your progress lasts for this visit.'}
          </p>
        </div>
      </section>
      {resumeGuide && (
        <section className="tutorial-resume-note" aria-label="Saved tutorial position">
          <Pause size={19} aria-hidden="true" />
          <p>
            <strong>Pick up where you paused:</strong> {resumeGuide.title} · Step {resumeStep + 1}{' '}
            of {resumeGuide.steps.length}
          </p>
          <Button small onClick={tutorial.resume}>
            Resume tutorial
          </Button>
        </section>
      )}
      <section className="tutorial-library" aria-label="Tutorial library">
        <div className="tutorial-library-heading">
          <div>
            <h2>Find the help you need</h2>
            <p>Choose a task to see its instructions alongside the actual page.</p>
          </div>
          <span className="tutorial-library-count" role="status">
            {filtered.length} {filtered.length === 1 ? 'guide' : 'guides'}
          </span>
        </div>
        <div className="tutorial-filters">
          <label className="tutorial-search">
            <Search size={18} aria-hidden="true" />
            <span className="sr-only">Search tutorials</span>
            <input
              aria-label="Search tutorials"
              type="search"
              placeholder={
                tutorial.role === 'parent'
                  ? 'Try absence, homework or fees'
                  : 'Try cover, lesson plans or registers'
              }
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label className="tutorial-category">
            <span>Topic</span>
            <select
              aria-label="Tutorial category"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option>All topics</option>
              {categories.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
        </div>
        {filtered.length ? (
          <div className="tutorial-card-grid">
            {filtered.map((guide) => (
              <TutorialCard guide={guide} key={guide.id} />
            ))}
          </div>
        ) : (
          <Empty
            title="No matching tutorials"
            description="Try a shorter search or choose All topics."
            action={
              <Button
                onClick={() => {
                  setQuery('');
                  setCategory('All topics');
                }}
              >
                Clear filters
              </Button>
            }
          />
        )}
      </section>
      <section className="tutorial-support" aria-label="More help">
        <div>
          <h2>Need a hand?</h2>
          <p>
            Use Messages for a conversation already available to your account, or contact the
            Madrassa for help with access, missing classes or a task you cannot complete.
          </p>
          {tutorial.contactEmail && (
            <a href={`mailto:${tutorial.contactEmail}`}>
              <Mail size={17} aria-hidden="true" />
              {tutorial.contactEmail}
            </a>
          )}
        </div>
        <div>
          <h3>Your tutorial progress</h3>
          <p>
            Completion records the guides you have read. It does not mark attendance, complete
            lessons or change any Madrassa record.
          </p>
          <Button variant="ghost" onClick={() => setResetOpen(true)}>
            <RotateCcw size={16} aria-hidden="true" />
            Reset tutorial progress
          </Button>
        </div>
      </section>
      {resetOpen && (
        <Modal
          title="Reset tutorial progress"
          description="This clears only your guide progress for this account and workspace in this browser."
          onClose={() => setResetOpen(false)}
        >
          <div className="tutorial-reset">
            <p>
              You can start the welcome tutorial again. Your lesson plans, attendance, messages and
              other Madrassa records will stay as they are.
            </p>
            <div className="tutorial-actions">
              <Button
                variant="primary"
                onClick={() => {
                  tutorial.reset();
                  setResetOpen(false);
                }}
              >
                Reset my tutorial progress
              </Button>
              <Button onClick={() => setResetOpen(false)}>Keep my progress</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
