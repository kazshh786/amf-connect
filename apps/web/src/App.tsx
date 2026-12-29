import Mfa from './Mfa';
import Accounts from './Accounts';
import Webmail from './Webmail';
import Curriculum, { SessionLessonPlans } from './Curriculum';
import SundayCalendar, { StaffCalendarPanel } from './SundayCalendar';
import { calendarProgrammes, sundayForDate } from './sunday-calendar-model';
import { SignInForm, PasswordSetup, SignInHelp } from './AuthForms';
import {
  TutorialProvider,
  TutorialWelcome,
  TutorialHelpButton,
  TutorialCoach,
  TutorialHub,
} from './Onboarding';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AmfClient,
  ApiError,
  type AppConfig,
  type Bootstrap,
  type Command,
  type Page,
  type Role,
} from '@amf/contracts';
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  BookOpen,
  CalendarDays,
  ChartNoAxesCombined,
  CheckCheck,
  ChevronDown,
  CircleHelp,
  ExternalLink,
  GraduationCap,
  HeartHandshake,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Mail,
  Inbox,
  Menu,
  MessageCircle,
  Settings2,
  ShieldCheck,
  Users,
  Wallet,
  X,
  RefreshCw,
  UserCog,
  PanelRight,
} from 'lucide-react';
import {
  Badge,
  Button,
  Empty,
  Heading,
  Modal,
  Panel,
  display,
  initials,
  today,
  type ViewProps,
  type PlanNavigation,
} from './ui';
import { Classes, Dashboard, Registers, Schedule, StaffView, Students } from './operations';
import {
  Communications,
  Finance,
  Hr,
  Learning,
  Messages,
  ParentHome,
  Reports,
  Settings,
  TeacherHome,
} from './modules';
const API_BASE = import.meta.env.VITE_API_BASE_URL || '';
const anonymousClient = new AmfClient(API_BASE);

/** Only a presentation preference is stored; timetable content stays in the authenticated API. */
function useCalendarDock(accountId: string | undefined, role: Role) {
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 80rem)').matches);
  const [preference, setPreference] = useState<{ key: string; collapsed: boolean } | null>(null);
  const [drawer, setDrawer] = useState<{ key: string; open: boolean } | null>(null);
  const key = `amf:sunday-calendar:collapsed:${accountId || ''}:${role}`;
  let savedCollapsed = false;
  try {
    savedCollapsed = localStorage.getItem(key) === 'true';
  } catch {
    // The calendar still works when browser storage is unavailable.
  }
  const collapsed = preference?.key === key ? preference.collapsed : savedCollapsed;
  useEffect(() => {
    const query = window.matchMedia('(min-width: 80rem)');
    const update = () => {
      setWide(query.matches);
      setDrawer(null);
    };
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const expanded =
    !!accountId && role !== 'parent' && (wide ? !collapsed : drawer?.key === key && drawer.open);
  const setExpanded = (open: boolean) => {
    if (wide) {
      setPreference({ key, collapsed: !open });
      try {
        localStorage.setItem(key, String(!open));
      } catch {
        // Keep the preference for this visit even if storage is blocked.
      }
    } else setDrawer({ key, open });
  };
  return { wide, expanded: !!expanded, setExpanded };
}

function TimetablePage(p: ViewProps) {
  const programmes = calendarProgrammes(p.data, p.role);
  const [date, setDate] = useState(() => p.session?.date || sundayForDate(today()));
  useEffect(() => {
    if (p.session?.date) setDate(p.session.date);
  }, [p.session?.id, p.session?.date]);
  const session = programmes.find((programme) => programme.date === date) || null;
  const calendarProps = { ...p, session };
  const changeDate = (next: string) => {
    setDate(next);
    const selected = programmes.find((programme) => programme.date === next);
    if (selected) p.setSessionId(selected.id);
  };
  return (
    <>
      <Heading
        title={p.role === 'teacher' ? 'Your Sunday timetable' : 'The family calendar'}
        description="Your Sunday at a glance. Browse another week or open an activity for the details."
      />
      <SundayCalendar p={calendarProps} date={date} onDateChange={changeDate} />
      <SessionLessonPlans {...calendarProps} />
    </>
  );
}
function Mark({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand-mark ${small ? 'small' : ''}`} aria-hidden="true">
      <GraduationCap size={small ? 21 : 26} strokeWidth={1.5} />
    </span>
  );
}
function Brand({ dark = false }: { dark?: boolean }) {
  return (
    <a className={`brand ${dark ? 'dark' : ''}`} href="/">
      <Mark />
      <span>
        <b>
          AMF <em>Connect</em>
        </b>
        <small>Al Mahdi Foundation</small>
      </span>
    </a>
  );
}
function Loading({ message = 'Getting your Madrassa ready…' }: { message?: string }) {
  return (
    <div className="loading-screen">
      <Mark />
      <LoaderCircle size={25} className="spin" />
      <p>{message}</p>
    </div>
  );
}
export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [configError, setConfigError] = useState('');
  useEffect(() => {
    anonymousClient
      .config()
      .then(setConfig)
      .catch((e) => setConfigError(e.message));
  }, []);
  const appRoute = location.pathname === '/app' || location.pathname.startsWith('/app/');
  if (!appRoute) return <PublicSite config={config} />;
  if (configError)
    return (
      <div className="loading-screen">
        <Mark />
        <h1>We couldn’t connect just yet</h1>
        <p>{configError}</p>
        <Button onClick={() => location.reload()}>Try again</Button>
        <a href="/">Return to the public site</a>
      </div>
    );
  if (!config) return <Loading />;
  return <AuthenticatedApp config={config} />;
}
function AuthenticatedApp({ config }: { config: AppConfig }) {
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);
  const [providerLoading, setProviderLoading] = useState(!config.demo);
  const [token, setToken] = useState('');
  const [authReady, setAuthReady] = useState(config.demo);
  const [demoId, setDemoId] = useState(
    () =>
      sessionStorage.getItem('amf-demo-identity') ||
      config.demoAccounts.find((a) => a.roles.includes('admin'))?.id ||
      config.demoAccounts[0]?.id ||
      '',
  );
  const [loginError, setLoginError] = useState('');
  const [passwordMode, setPasswordMode] = useState<'invite' | 'reset' | null>(() => {
    const query = new URLSearchParams(location.search);
    return query.get('invite') === '1' ? 'invite' : query.get('reset') === '1' ? 'reset' : null;
  });
  const [data, setData] = useState<Bootstrap | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState<Role>('admin');
  const [view, setView] = useState('Overview');
  const [curriculumIntent, setCurriculumIntent] = useState<{
    key: number;
    value: PlanNavigation;
  } | null>(null);
  const [sessionId, setSessionId] = useState('');
  const [toast, setToast] = useState('');
  const [modal, setModal] = useState<{
    key: number;
    title: string;
    body: React.ReactNode;
    description?: string;
    isCurrent?: (data: Bootstrap, role: Role) => boolean;
  } | null>(null);
  const [menu, setMenu] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const calendarDock = useCalendarDock(data?.actor.id, role);
  useEffect(() => {
    if (data && modal?.isCurrent && !modal.isCurrent(data, role)) {
      setModal((current) => (current === modal ? null : current));
      setToast(
        'The timetable or lesson plan changed. Open the activity again to see the latest details.',
      );
    }
  }, [data, role, modal]);
  const latestRefresh = useRef(0);
  const tokenRef = useRef('');
  const generation = useRef(0);
  const authUserId = useRef('');
  tokenRef.current = config.demo ? `demo:${demoId}` : token;
  const clearWorkspace = () => {
    setData(null);
    setModal(null);
    setView('Overview');
    setCurriculumIntent(null);
    setSessionId('');
    setError('');
    setToast('');
    setMenu(false);
    setBusy(false);
    setLiveError('');
    setLastUpdated(null);
    setRefreshing(false);
  };
  const useCredential = (credential: string, userId: string) => {
    if (tokenRef.current !== credential) {
      generation.current += 1;
      tokenRef.current = credential;
    }
    if (authUserId.current !== userId) {
      authUserId.current = userId;
      clearWorkspace();
    }
    setToken(credential);
  };
  const switchDemo = (id: string) => {
    if (id === demoId) return;
    generation.current += 1;
    tokenRef.current = `demo:${id}`;
    clearWorkspace();
    setDemoId(id);
  };
  const client = useMemo(() => new AmfClient(API_BASE, () => tokenRef.current), []);
  useEffect(() => {
    if (config.demo) {
      setProviderLoading(false);
      return;
    }
    let active = true;
    if (config.supabaseUrl && config.supabasePublishableKey)
      import('@supabase/supabase-js')
        .then(({ createClient }) => {
          if (active)
            setSupabase(createClient(config.supabaseUrl!, config.supabasePublishableKey!));
        })
        .catch(() => {
          if (active) setLoginError('Secure sign-in could not be loaded. Please try again.');
        })
        .finally(() => {
          if (active) setProviderLoading(false);
        });
    else setProviderLoading(false);
    return () => {
      active = false;
    };
  }, [config]);
  useEffect(() => {
    if (config.demo) {
      sessionStorage.setItem('amf-demo-identity', demoId);
      return;
    }
    if (!supabase) {
      if (!providerLoading) setAuthReady(true);
      return;
    }
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) {
        useCredential(data.session?.access_token || '', data.session?.user.id || '');
        setAuthReady(true);
      }
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setPasswordMode('reset');
      useCredential(s?.access_token || '', s?.user.id || '');
      setAuthReady(true);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [config.demo, demoId, supabase, providerLoading]);
  const refresh = useCallback(async () => {
    const credential = tokenRef.current,
      epoch = generation.current,
      request = ++latestRefresh.current;
    try {
      const result = await new AmfClient(API_BASE, () => credential).bootstrap();
      if (
        credential !== tokenRef.current ||
        epoch !== generation.current ||
        request !== latestRefresh.current
      )
        return;
      setData(result);
      setLiveError('');
      setLastUpdated(new Date());
      setRole((current) =>
        result.actor.roles.includes(current) ? current : result.actor.roles[0],
      );
      setSessionId((current) =>
        result.sessions.some((s) => s.id === current)
          ? current
          : (
              [...result.sessions]
                .sort((a, b) => a.date.localeCompare(b.date))
                .find((s) => s.date >= today()) || result.sessions.at(-1)
            )?.id || '',
      );
    } catch (e) {
      if (
        credential !== tokenRef.current ||
        epoch !== generation.current ||
        request !== latestRefresh.current
      )
        return;
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        setData(null);
        setModal(null);
        setError(e.message);
      }
      throw e;
    }
  }, []);
  useEffect(() => {
    const credential = tokenRef.current,
      epoch = generation.current;
    setError('');
    if (config.demo ? !!demoId : !!token)
      refresh().catch((e) => {
        if (credential === tokenRef.current && epoch === generation.current) setError(e.message);
      });
  }, [demoId, token, config.demo, refresh]);
  const backgroundRefresh = useCallback(async () => {
    const credential = tokenRef.current,
      epoch = generation.current;
    const current = () => credential === tokenRef.current && epoch === generation.current;
    if (!credential || document.visibilityState === 'hidden') return;
    if (!navigator.onLine) {
      setLiveError('Offline — showing the last saved information.');
      return;
    }
    setRefreshing(true);
    try {
      await refresh();
    } catch (e) {
      if (current())
        setLiveError('Updates paused. Check your connection; the last saved information is shown.');
    } finally {
      if (current()) setRefreshing(false);
    }
  }, [refresh]);
  useEffect(() => {
    if (!data) return;
    let running = false;
    const update = () => {
      if (running) return;
      running = true;
      void backgroundRefresh().finally(() => {
        running = false;
      });
    };
    const offline = () => setLiveError('Offline — showing the last saved information.');
    const timer = setInterval(update, 25000);
    window.addEventListener('focus', update);
    window.addEventListener('online', update);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', update);
      window.removeEventListener('online', update);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', update);
    };
  }, [!!data, demoId, token, backgroundRefresh]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(''), 5500);
    return () => clearTimeout(id);
  }, [toast]);
  const commit = useCallback(
    async (command: Command, success = 'Saved.') => {
      const credential = tokenRef.current,
        epoch = generation.current;
      const current = () => credential === tokenRef.current && epoch === generation.current;
      setBusy(true);
      setError('');
      try {
        await new AmfClient(API_BASE, () => credential).command(command);
        if (!current()) return false;
        await refresh();
        if (!current()) return false;
        setToast(success);
        return true;
      } catch (e) {
        if (!current()) return false;
        const message = e instanceof Error ? e.message : 'Unable to save your changes.';
        if (e instanceof ApiError && e.status === 409) {
          await refresh();
          if (current())
            setError(`${message} Close and reopen the form to work with the latest version.`);
        } else setError(message);
        return false;
      } finally {
        if (current()) setBusy(false);
      }
    },
    [refresh],
  );
  if (!authReady) return <Loading message="Checking your account…" />;
  if (!config.demo && !token)
    return (
      <div className="login-page">
        <div className="login-story">
          <Brand />
          <div>
            <span className="eyebrow">One community. A more connected Sunday.</span>
            <h1>Good learning starts with a well-supported community.</h1>
            <p>Teaching, family updates and Madrassa life, all in one place.</p>
            <div className="login-points">
              <span>
                <CheckCheck size={17} />
                Know what’s happening on Sunday
              </span>
              <span>
                <BookOpen size={17} />
                Follow every child’s learning
              </span>
              <span>
                <HeartHandshake size={17} />
                Keep parents and staff connected
              </span>
            </div>
          </div>
          <small>Al Mahdi Foundation · Madrassa community</small>
        </div>
        <div className="login-form">
          <Mark />
          <span className="eyebrow">Welcome to AMF Connect</span>
          <h2>Assalamu Alaikum</h2>
          <p>Sign in to your Madrassa account.</p>
          {!supabase ? (
            <div className="notice danger">
              Secure sign-in is not configured for this environment. Please contact administration.
            </div>
          ) : (
            <SignInForm supabase={supabase} providerError={loginError} />
          )}
          <p className="small muted">
            Your account is provided by the Madrassa. Contact the administration team if you need
            access.
          </p>
          <SignInHelp />
          <a className="text-link" href="/">
            Return to the website
          </a>
        </div>
      </div>
    );
  if (!config.demo && token && supabase && passwordMode)
    return (
      <PasswordSetup
        supabase={supabase}
        invite={passwordMode === 'invite'}
        onComplete={async () => {
          const url = new URL(location.href);
          url.searchParams.delete('invite');
          url.searchParams.delete('reset');
          history.replaceState({}, '', url.pathname + url.search);
          setPasswordMode(null);
          setToast('Your password is saved.');
          await refresh();
        }}
        onSignOut={async () => {
          await supabase.auth.signOut();
          setPasswordMode(null);
        }}
      />
    );
  if (!data && error === 'MFA_REQUIRED' && supabase)
    return (
      <Mfa
        supabase={supabase}
        onComplete={async (accessToken) => {
          generation.current += 1;
          tokenRef.current = accessToken;
          setToken(accessToken);
          setError('');
          await refresh();
        }}
      />
    );
  if (!data)
    return error ? (
      <div className="loading-screen">
        <Mark />
        <h1>We couldn’t open your workspace</h1>
        <p role="alert">{error}</p>
        <Button onClick={() => refresh().catch((e) => setError(e.message))}>Try again</Button>
        {!config.demo && supabase && (
          <Button
            variant="ghost"
            onClick={async () => {
              const { error } = await supabase.auth.signOut({ scope: 'local' });
              if (error) setError('We couldn’t sign you out. Please try again.');
            }}
          >
            Sign out
          </Button>
        )}
        {config.demo && (
          <select
            aria-label="Demo account"
            value={demoId}
            onChange={(e) => switchDemo(e.target.value)}
          >
            {config.demoAccounts.map((a) => (
              <option value={a.id} key={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        )}
      </div>
    ) : (
      <Loading />
    );
  const nav: { label: string; icon: React.ElementType }[] =
    role === 'admin'
      ? [
          { label: 'Overview', icon: LayoutDashboard },
          { label: 'Schedule', icon: CalendarDays },
          { label: 'Staff & cover', icon: Users },
          { label: 'Classes', icon: BookOpen },
          { label: 'Students', icon: GraduationCap },
          { label: 'Registers', icon: CheckCheck },
          { label: 'Curriculum', icon: GraduationCap },
          { label: 'HR & leave', icon: HeartHandshake },
          { label: 'Finance', icon: Wallet },
          { label: 'Communications', icon: Mail },
          { label: 'Learning', icon: BookOpen },
          { label: 'Messages', icon: MessageCircle },
          { label: 'Email', icon: Inbox },
          { label: 'Reports', icon: ChartNoAxesCombined },
          { label: 'Accounts', icon: UserCog },
          { label: 'Settings', icon: Settings2 },
        ]
      : role === 'teacher'
        ? [
            { label: 'Overview', icon: LayoutDashboard },
            { label: 'My timetable', icon: CalendarDays },
            { label: 'Classes', icon: BookOpen },
            { label: 'Registers', icon: CheckCheck },
            { label: 'Curriculum', icon: BookOpen },
            { label: 'Learning', icon: GraduationCap },
            { label: 'Availability & leave', icon: HeartHandshake },
            { label: 'Announcements', icon: Bell },
            { label: 'Messages', icon: MessageCircle },
            { label: 'Email', icon: Inbox },
          ]
        : [
            { label: 'Overview', icon: LayoutDashboard },
            { label: 'My children', icon: Users },
            { label: 'Calendar', icon: CalendarDays },
            { label: 'Learning', icon: BookOpen },
            { label: 'Fees & payments', icon: Wallet },
            { label: 'Announcements', icon: Bell },
            { label: 'Messages', icon: MessageCircle },
          ];
  nav.push({ label: 'Help & tutorials', icon: CircleHelp });
  const navigate = (next: string) => {
    if (nav.some((n) => n.label === next)) {
      if (!calendarDock.wide) calendarDock.setExpanded(false);
      if (next === 'Curriculum') setCurriculumIntent(null);
      setView(next);
      setMenu(false);
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  };
  const visibleSessions =
    role !== 'admin' && data.actor.roles.includes('admin')
      ? data.publishedSessions || data.sessions.filter((s) => s.status !== 'draft')
      : data.sessions;
  const selectedSession =
    visibleSessions.find((s) => s.id === sessionId) ||
    (role !== 'admin'
      ? [...visibleSessions]
          .sort((a, b) => a.date.localeCompare(b.date))
          .find((s) => s.date >= today()) || visibleSessions.at(-1)
      : null);
  const props: ViewProps = {
    data: visibleSessions === data.sessions ? data : { ...data, sessions: visibleSessions },
    config,
    role,
    client,
    session: selectedSession || null,
    setSessionId,
    refresh,
    commit,
    busy,
    actionError: error,
    clearActionError: () => setError(''),
    open: (title, body, description, isCurrent) => {
      if (!calendarDock.wide) calendarDock.setExpanded(false);
      setError('');
      setModal({ key: Date.now(), title, body, description, isCurrent });
    },
    close: () => setModal(null),
    navigate,
    openCurriculum: (intent) => {
      if (role === 'parent') return;
      if (!calendarDock.wide) calendarDock.setExpanded(false);
      setCurriculumIntent({ key: Date.now(), value: intent });
      setView('Curriculum');
      setMenu(false);
      window.scrollTo({ top: 0, behavior: 'instant' });
    },
  };
  let content: React.ReactNode;
  if (view === 'Overview')
    content =
      role === 'admin' ? (
        <Dashboard {...props} />
      ) : role === 'teacher' ? (
        <TeacherHome {...props} />
      ) : (
        <ParentHome {...props} />
      );
  else if (view === 'Schedule')
    content = (
      <>
        <Schedule {...props} />
        <SessionLessonPlans {...props} />
      </>
    );
  else if (view === 'Curriculum' && role !== 'parent')
    content = <Curriculum key={data.actor.id + ':' + role} {...props} intent={curriculumIntent} />;
  else if (view === 'Staff & cover') content = <StaffView {...props} />;
  else if (view === 'Classes') content = <Classes {...props} />;
  else if (view === 'Students' || view === 'My children') content = <Students {...props} />;
  else if (view === 'Registers') content = <Registers {...props} />;
  else if (view === 'Finance' || view === 'Fees & payments') content = <Finance {...props} />;
  else if (view === 'Communications' || view === 'Announcements')
    content = <Communications {...props} />;
  else if (view === 'Learning') content = <Learning {...props} />;
  else if (view === 'HR & leave' || view === 'Availability & leave') content = <Hr {...props} />;
  else if (view === 'Messages') content = <Messages {...props} />;
  else if (view === 'Email' && role !== 'parent')
    content = <Webmail key={data.actor.id + ':' + role} {...props} />;
  else if (view === 'Reports') content = <Reports {...props} />;
  else if (view === 'Settings') content = <Settings {...props} />;
  else if (view === 'Accounts') content = <Accounts {...props} />;
  else if (view === 'Help & tutorials') content = <TutorialHub />;
  else if (view === 'Calendar' || view === 'My timetable')
    content = <TimetablePage key={data.actor.id + ':' + role} {...props} />;
  const noticeCount = data.announcements.filter(
    (a) =>
      a.status === 'published' &&
      a.requiresAcknowledgement &&
      !a.acknowledgedBy.includes(data.actor.id),
  ).length;
  return (
    <TutorialProvider
      key={data.actor.id + ':' + role}
      accountId={data.actor.id}
      role={role}
      view={view}
      onNavigate={navigate}
      availableViews={nav.map((item) => item.label)}
      suspended={!!modal || menu || (!calendarDock.wide && calendarDock.expanded)}
      contactEmail={data.settings.contactEmail}
      teachingAdmin={
        data.actor.allClasses &&
        data.actor.roles.includes('admin') &&
        data.actor.roles.includes('teacher')
      }
    >
      <div
        className={`app-shell ${role !== 'parent' ? `has-calendar ${calendarDock.expanded ? 'calendar-expanded' : 'calendar-collapsed'}` : ''}`}
      >
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>
        {menu && (
          <button
            className="mobile-backdrop"
            aria-label="Close navigation"
            onClick={() => setMenu(false)}
          />
        )}
        <aside className={`sidebar ${menu ? 'open' : ''}`}>
          <div className="sidebar-brand">
            <Brand />
            <Button
              variant="ghost"
              className="close-menu"
              aria-label="Close menu"
              onClick={() => setMenu(false)}
            >
              <X size={20} />
            </Button>
          </div>
          <div className="workspace-switch" data-tutorial-anchor="workspace">
            <span className="eyebrow">Your workspace</span>
            <label>
              <span className="workspace-icon">
                {role === 'admin' ? (
                  <ShieldCheck size={18} />
                ) : role === 'teacher' ? (
                  <GraduationCap size={18} />
                ) : (
                  <Users size={18} />
                )}
              </span>
              <select
                aria-label="Workspace"
                value={role}
                onChange={(e) => {
                  setRole(e.target.value as Role);
                  setCurriculumIntent(null);
                  setView('Overview');
                  setMenu(false);
                }}
              >
                {data.actor.roles.map((r) => (
                  <option value={r} key={r}>
                    {display(r)} workspace
                  </option>
                ))}
              </select>
              <ChevronDown size={14} />
            </label>
          </div>
          <nav aria-label="Workspace navigation" data-tutorial-anchor="navigation">
            <span className="nav-label">MADRASSA</span>
            {nav.map(({ label, icon: Icon }) => (
              <button
                key={label}
                className={view === label ? 'active' : ''}
                aria-current={view === label ? 'page' : undefined}
                onClick={() => navigate(label)}
              >
                <Icon size={18} strokeWidth={1.7} />
                <span>{label}</span>
                {label === 'Overview' && <span className="nav-dot" />}
              </button>
            ))}
          </nav>
          <div className="sidebar-foot" data-tutorial-anchor="profile">
            <span className="avatar">{initials(data.actor.name)}</span>
            <div>
              <b>{data.actor.name}</b>
              <small>
                {data.actor.allClasses ? 'All-class access' : `${display(role)} account`}
              </small>
            </div>
            <button
              aria-label="Sign out"
              onClick={async () => {
                if (supabase) await supabase.auth.signOut();
                else location.href = '/';
              }}
            >
              <LogOut size={17} />
            </button>
          </div>
        </aside>
        <div className="workspace-main">
          <header className="app-topbar">
            <div className="inline-actions">
              <Button
                className="menu-toggle"
                variant="ghost"
                aria-label="Open navigation"
                onClick={() => {
                  if (!calendarDock.wide) calendarDock.setExpanded(false);
                  setMenu(true);
                }}
              >
                <Menu size={22} />
              </Button>
              <span className="breadcrumb">
                Madrassa <span>/</span> {view}
              </span>
            </div>
            <div className="topbar-right">
              <div className="tutorial-help-slot" data-tutorial-anchor="help">
                <TutorialHelpButton />
              </div>
              {role !== 'parent' && (
                <Button
                  small
                  className="calendar-toggle"
                  aria-label={
                    calendarDock.expanded ? 'Close Sunday calendar' : 'Open Sunday calendar'
                  }
                  aria-expanded={calendarDock.expanded}
                  aria-controls="sunday-calendar-panel"
                  onClick={() => {
                    setMenu(false);
                    calendarDock.setExpanded(!calendarDock.expanded);
                  }}
                >
                  <PanelRight size={17} /> <span>Sunday calendar</span>
                </Button>
              )}
              <div className={`live-sync ${liveError ? 'stale' : ''}`}>
                <span
                  title={
                    lastUpdated
                      ? `Last updated ${lastUpdated.toLocaleTimeString('en-GB', { timeZone: 'Europe/London' })}`
                      : 'Loading updates'
                  }
                >
                  <i />
                  {liveError
                    ? 'Updates paused'
                    : lastUpdated
                      ? `Updated ${lastUpdated.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })}`
                      : 'Connecting'}
                </span>
                <Button
                  variant="ghost"
                  small
                  aria-label="Refresh workspace"
                  data-tutorial-anchor="refresh"
                  disabled={refreshing}
                  onClick={backgroundRefresh}
                >
                  <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
                </Button>
              </div>
              <span className="topbar-date">
                {new Date().toLocaleDateString('en-GB', {
                  weekday: 'short',
                  day: 'numeric',
                  month: 'short',
                  timeZone: 'Europe/London',
                })}
              </span>
              <button
                className="notification-button"
                aria-label={`Announcements${noticeCount ? `, ${noticeCount} awaiting acknowledgement` : ''}`}
                onClick={() => navigate(role === 'admin' ? 'Communications' : 'Announcements')}
              >
                <Bell size={19} />
                {noticeCount > 0 && <i>{noticeCount}</i>}
              </button>
              <span className="avatar small">{initials(data.actor.name)}</span>
            </div>
          </header>
          {config.demo && (
            <div className="demo-banner">
              <span>
                <strong>Demonstration workspace</strong> · Fictional records, saved to this demo
                environment.
              </span>
              <label>
                View as{' '}
                <select
                  aria-label="Demo identity"
                  value={demoId}
                  onChange={(e) => switchDemo(e.target.value)}
                >
                  {config.demoAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {a.roles.map(display).join(' + ')}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <main
            id="main-content"
            className="page-content"
            tabIndex={-1}
            data-tutorial-anchor="page"
          >
            <TutorialWelcome />
            <TutorialCoach />
            {liveError && (
              <div className="notice" role="status">
                {liveError}
              </div>
            )}
            {error && (
              <div className="notice danger global-error" role="alert">
                <span>{error}</span>
                <Button
                  variant="ghost"
                  small
                  aria-label="Dismiss error"
                  onClick={() => setError('')}
                >
                  <X size={16} />
                </Button>
              </div>
            )}
            {content}
          </main>
          <footer className="app-footer">
            <span>Al Mahdi Foundation</span>
            <span>With care, for our community.</span>
          </footer>
        </div>
        {role !== 'parent' && (
          <StaffCalendarPanel
            key={data.actor.id + ':' + role}
            p={props}
            expanded={calendarDock.expanded}
            onExpandedChange={calendarDock.setExpanded}
          />
        )}
        {modal && (
          <Modal
            key={modal.key}
            title={modal.title}
            description={modal.description}
            onClose={() => setModal(null)}
          >
            {error && (
              <div className="notice danger modal-error" role="alert">
                {error}
              </div>
            )}
            {modal.body}
          </Modal>
        )}
        {toast && (
          <div className="toast" role="status">
            <CheckCheck size={18} />
            {toast}
            <button aria-label="Dismiss notification" onClick={() => setToast('')}>
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    </TutorialProvider>
  );
}
function PublicSite({ config }: { config: AppConfig | null }) {
  const [data, setData] = useState<{
    settings: { name: string; contactEmail: string };
    pages: Page[];
  } | null>(null);
  const [error, setError] = useState('');
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    anonymousClient
      .request<{ settings: { name: string; contactEmail: string }; pages: Page[] }>('/v1/public')
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);
  const slug = location.pathname.replace(/^\//, '').replace(/\/$/, '');
  const page = data?.pages.find((p) => p.slug === slug);
  return (
    <div className="public-site">
      <header className="public-header">
        <Brand dark />
        <button className="menu-toggle" aria-label="Toggle menu" onClick={() => setMenu(!menu)}>
          <Menu size={22} />
        </button>
        <nav className={menu ? 'open' : ''}>
          <a href="/#madrassa">Our Madrassa</a>
          <a href="/#learning">Our subjects</a>
          <a href="/#community">Our community</a>
          {data?.pages.slice(0, 2).map((p) => (
            <a href={`/${p.slug}`} key={p.id}>
              {p.title}
            </a>
          ))}
          <a className="button primary" href="/app">
            AMF Connect <ArrowUpRight size={16} />
          </a>
        </nav>
      </header>
      {config?.demo && (
        <div className="public-preview">
          Development preview · Madrassa website replacement in progress
        </div>
      )}
      {page ? (
        <main className="public-page">
          <span className="eyebrow">Al Mahdi Foundation</span>
          <h1>{page.title}</h1>
          <article className="preserve-lines">{page.body}</article>
          <a className="text-link" href="/">
            Return to the homepage <ArrowRight size={15} />
          </a>
        </main>
      ) : slug ? (
        <main className="public-page">
          <h1>Page not found</h1>
          <p>This page may not have been published yet.</p>
          <a className="button primary" href="/">
            Return home
          </a>
        </main>
      ) : (
        <>
          <section className="public-hero" id="madrassa">
            <div className="hero-copy">
              <span className="eyebrow">Welcome to Al Mahdi Foundation</span>
              <h1>
                Rooted in faith.
                <br />
                Growing <em>together.</em>
              </h1>
              <p>
                A Madrassa community where children learn, families stay connected and teachers have
                the support to make every Sunday count.
              </p>
              <div className="hero-actions">
                <a className="button primary" href="/app">
                  Enter AMF Connect <ArrowRight size={18} />
                </a>
                <a className="text-link" href="#learning">
                  Explore our Madrassa <ArrowRight size={16} />
                </a>
              </div>
              <div className="hero-trust">
                <span>
                  <BookOpen size={16} />
                  Three subjects
                </span>
                <span>
                  <Users size={16} />
                  One community
                </span>
                <span>
                  <CalendarDays size={16} />
                  Every Sunday
                </span>
              </div>
            </div>
            <div className="hero-visual" aria-label="A connected Madrassa community">
              <div className="arch-outline" />
              <div className="hero-orbit" />
              <div className="floating-note top">
                <span className="note-icon">
                  <CheckCheck size={22} />
                </span>
                <div>
                  <b>A more connected Sunday</b>
                  <small>Families, learning and community</small>
                </div>
              </div>
              <div className="hero-school-card">
                <div className="hero-school-icon">
                  <GraduationCap size={52} strokeWidth={1.2} />
                </div>
                <span className="eyebrow">AL MAHDI FOUNDATION</span>
                <h2>
                  Learning with purpose.
                  <br />
                  Belonging with heart.
                </h2>
                <div className="hero-school-subjects">
                  <span>Urdu</span>
                  <span>Arabic</span>
                  <span>Islamic Studies</span>
                </div>
                <div className="arch-pattern" aria-hidden="true">
                  ✧
                </div>
              </div>
              <div className="floating-note bottom">
                <span className="note-icon gold">
                  <HeartHandshake size={22} />
                </span>
                <div>
                  <b>Supported at every step</b>
                  <small>For children, parents and teachers</small>
                </div>
              </div>
            </div>
          </section>
          <section className="public-section" id="learning">
            <div className="section-intro">
              <span className="eyebrow">A foundation for life</span>
              <h2>
                Three subjects.
                <br />
                Room for every child to grow.
              </h2>
              <p>
                Children learn in groups suited to each subject, with their progress brought
                together in one connected experience.
              </p>
            </div>
            <div className="public-subjects">
              {[
                {
                  name: 'Urdu',
                  tag: 'Language & connection',
                  description:
                    'Four teaching groups, supporting children as they develop their Urdu language skills.',
                  n: '01',
                },
                {
                  name: 'Arabic',
                  tag: 'Understanding & confidence',
                  description:
                    'Four teaching groups with a focus on steady, supported progress in Arabic.',
                  n: '02',
                },
                {
                  name: 'Islamic Studies',
                  tag: 'Knowledge & character',
                  description:
                    'Tarbiyah bands A1 to E2, bringing Islamic learning into a structured journey.',
                  n: '03',
                },
              ].map((s) => (
                <article key={s.name}>
                  <span>{s.n}</span>
                  <BookOpen size={30} strokeWidth={1.4} />
                  <small className="eyebrow">{s.tag}</small>
                  <h3>{s.name}</h3>
                  <p>{s.description}</p>
                </article>
              ))}
            </div>
          </section>
          <section className="community-section" id="community">
            <div>
              <span className="eyebrow">AMF Connect</span>
              <h2>
                The whole Madrassa.
                <br />A little closer together.
              </h2>
              <p>
                See Sunday’s programme, keep up with learning, receive important updates and stay in
                touch with the people supporting your child.
              </p>
              <a className="button primary" href="/app">
                Open your workspace <ArrowRight size={17} />
              </a>
            </div>
            <div className="community-features">
              {[
                {
                  icon: CalendarDays,
                  title: 'Know what’s coming',
                  text: 'Flexible programmes for lessons, Jashans and the occasions that bring us together.',
                },
                {
                  icon: Mail,
                  title: 'Updates that reach home',
                  text: 'Important information and acknowledgements in one place.',
                },
                {
                  icon: HeartHandshake,
                  title: 'A supported teaching team',
                  text: 'Clear duties, early confirmations and help arranging cover.',
                },
              ].map(({ icon: Icon, title, text }) => (
                <div key={title}>
                  <Icon size={25} strokeWidth={1.5} />
                  <div>
                    <h3>{title}</h3>
                    <p>{text}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>
          {data?.pages.length ? (
            <section className="public-section">
              <div className="section-intro">
                <span className="eyebrow">From the Foundation</span>
                <h2>Helpful information.</h2>
              </div>
              <div className="public-pages">
                {data.pages.map((p) => (
                  <a href={`/${p.slug}`} key={p.id}>
                    <h3>{p.title}</h3>
                    <p>
                      {p.body.slice(0, 150)}
                      {p.body.length > 150 ? '…' : ''}
                    </p>
                    <span>
                      Read more <ArrowRight size={15} />
                    </span>
                  </a>
                ))}
              </div>
            </section>
          ) : null}
          {error && (
            <section className="public-section">
              <div className="notice">
                Published website content is temporarily unavailable. Please try again later.
              </div>
            </section>
          )}
        </>
      )}
      <footer className="public-footer">
        <div>
          <Brand />
          <p>A Madrassa community, growing together.</p>
        </div>
        <div>
          <h3>Get in touch</h3>
          {data?.settings.contactEmail ? (
            <a href={`mailto:${data.settings.contactEmail}`}>{data.settings.contactEmail}</a>
          ) : (
            <a href="https://almahdifoundation.org.uk/" rel="noreferrer">
              Visit Al Mahdi Foundation <ExternalLink size={13} />
            </a>
          )}
          <a href="/app">Parents & staff portal</a>
        </div>
        <small>
          © {new Date().getFullYear()} {data?.settings.name || 'Al Mahdi Foundation'}
        </small>
      </footer>
    </div>
  );
}
