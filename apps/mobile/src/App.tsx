import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as SecureStore from 'expo-secure-store';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { createClient, processLock, type SupabaseClient } from '@supabase/supabase-js';
import {
  AmfClient,
  ApiError,
  planMatchesActivity,
  type Announcement,
  type AppConfig,
  type Attendance,
  type Bootstrap,
  type Command,
  type Coverage,
  type CoveragePosition,
  type Role,
  type Staff,
} from '../../../packages/contracts/src/index';
import { createSessionStorage } from './secure-storage';
import {
  coverAssignment,
  deepLinkTab,
  formatDay,
  formatMoney,
  isCalendarDate,
  isSundayDate,
  londonDate,
  nextSession,
  outstanding,
  ownStaff,
  programmeSessions,
  sameStaffingContext,
  staffingContext,
  staffingOpen,
  timetable,
  type StaffingContext,
} from './selectors';
import {
  Badge,
  Button,
  Card,
  Chips,
  Empty,
  Field,
  Sheet,
  palette,
  typography,
  styles as s,
} from './ui';
import { Curriculum, type CurriculumIntent } from './Curriculum';

type Tab = 'Home' | 'Schedule' | 'Learning' | 'Inbox' | 'More';
type SheetName =
  | 'workspaces'
  | 'leave'
  | 'absence'
  | 'register'
  | 'lesson'
  | 'thread'
  | 'newThread'
  | 'cover'
  | null;
const storage = createSessionStorage(SecureStore);
const API_URL = (process.env.EXPO_PUBLIC_AMF_API_URL ?? '').replace(/\/+$/, '');
const id = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const availabilityChoices = [
  { value: 'confirmed', label: 'I’m attending' },
  { value: 'unavailable', label: 'I can’t attend' },
  { value: 'tentative', label: 'Not sure yet' },
] as const;
const attendanceChoices = [
  { value: 'present', label: 'Present' },
  { value: 'absent', label: 'Absent' },
  { value: 'late', label: 'Late' },
  { value: 'excused', label: 'Excused' },
] as const;
const tabs: { tab: Tab; symbol: string }[] = [
  { tab: 'Home', symbol: '◈' },
  { tab: 'Schedule', symbol: '▦' },
  { tab: 'Learning', symbol: '▤' },
  { tab: 'Inbox', symbol: '✉' },
  { tab: 'More', symbol: '•••' },
];

function isValidOrigin(value: string) {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || (__DEV__ && url.protocol === 'http:')) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}
function safeError(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ConnectApp />
    </SafeAreaProvider>
  );
}

function ConnectApp() {
  const { fontScale, width } = useWindowDimensions();
  // Larger system text gives each tab more room and lets the row reflow.
  const tabMinimumWidth = Math.min(Math.max(56, 56 * fontScale), Math.max(56, width - 16));
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [data, setData] = useState<Bootstrap | null>(null);
  const [tab, setTab] = useState<Tab>('Home');
  const [learningView, setLearningView] = useState<'classwork' | 'curriculum'>('classwork');
  const [curriculumIntent, setCurriculumIntent] = useState<CurriculumIntent | null>(null);
  const [role, setRole] = useState<Role>('admin');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaFactor, setMfaFactor] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [selectedSession, setSelectedSession] = useState('');
  const [coverageResult, setCoverageResult] = useState<{
    context: StaffingContext;
    value: Coverage | null;
    error: string;
  } | null>(null);
  const [mode, setMode] = useState<'planned' | 'live'>('planned');
  const [sheet, setSheet] = useState<SheetName>(null);
  const [eta, setEta] = useState('');
  const [reason, setReason] = useState('');
  const [absenceChild, setAbsenceChild] = useState('');
  const [leaveDates, setLeaveDates] = useState('');
  const [selectedGroup, setSelectedGroup] = useState('');
  const [register, setRegister] = useState<Record<string, Attendance['status']>>({});
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonContent, setLessonContent] = useState('');
  const [homework, setHomework] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [threadId, setThreadId] = useState('');
  const [threadTitle, setThreadTitle] = useState('');
  const [threadParticipants, setThreadParticipants] = useState<string[]>([]);
  const [reply, setReply] = useState('');
  const [coverRequest, setCoverRequest] = useState<{
    context: StaffingContext;
    position: CoveragePosition;
    requestId: number;
    candidates: Staff[] | null;
    error: string;
  } | null>(null);
  const coverRequestId = useRef(0);
  const currentStaffingContext = useRef<StaffingContext | null>(null);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [privacyShield, setPrivacyShield] = useState(false);
  const auth = useRef<SupabaseClient | null>(null);
  const demoToken = useRef('');
  const authUnsubscribe = useRef<(() => void) | null>(null);
  const currentAccount = useRef('');
  const requestGeneration = useRef(0);
  const client = useMemo(
    () =>
      new AmfClient(API_URL, async () => {
        if (__DEV__ && demoToken.current) return demoToken.current;
        const result = await auth.current?.auth.getSession();
        return result?.data.session?.access_token ?? '';
      }),
    [],
  );

  const refresh = useCallback(
    async (showSpinner = false) => {
      const generation = requestGeneration.current;
      if (showSpinner) setRefreshing(true);
      try {
        if (auth.current && !demoToken.current) {
          const assurance = await auth.current.auth.mfa.getAuthenticatorAssuranceLevel();
          if (assurance.error) throw assurance.error;
          if (assurance.data.currentLevel !== 'aal2' && assurance.data.nextLevel === 'aal2') {
            const factors = await auth.current.auth.mfa.listFactors();
            if (factors.error) throw factors.error;
            const factor = factors.data.totp.find((value) => value.status === 'verified');
            if (!factor)
              throw new Error('Complete your second-factor sign-in in the management portal.');
            setMfaFactor(factor.id);
            setData(null);
            setError('');
            return;
          }
        }
        const result = await client.bootstrap();
        if (generation !== requestGeneration.current) return;
        setData(result);
        currentAccount.current = result.actor.id;
        setRole((previous) =>
          result.actor.roles.includes(previous) ? previous : (result.actor.roles[0] ?? 'parent'),
        );
        setError('');
      } catch (err) {
        if (generation !== requestGeneration.current) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) setData(null);
        setError(
          safeError(err) === 'MFA_REQUIRED'
            ? 'Administrator accounts need two-step verification. Set it up in the AMF web portal, then sign in here again.'
            : safeError(err),
        );
      } finally {
        if (generation === requestGeneration.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [client],
  );

  const connect = useCallback(async () => {
    setLoading(true);
    setError('');
    if (!isValidOrigin(API_URL)) {
      setError(
        __DEV__
          ? 'Set EXPO_PUBLIC_AMF_API_URL to the API address reachable from this device.'
          : 'AMF Connect is not configured yet. Please contact the Madrassa.',
      );
      setLoading(false);
      return;
    }
    try {
      const result = await client.config();
      const allowedDemo = __DEV__ && result.demo;
      setConfig({
        ...result,
        demo: allowedDemo,
        demoAccounts: allowedDemo ? result.demoAccounts : [],
      });
      if (allowedDemo) {
        setLoading(false);
        return;
      }
      if (!result.supabaseUrl?.startsWith('https://') || !result.supabasePublishableKey)
        throw new Error('Sign-in is not available yet. Please contact the Madrassa.');
      authUnsubscribe.current?.();
      const supabase = createClient(result.supabaseUrl, result.supabasePublishableKey, {
        auth: {
          storage,
          storageKey: 'amf-auth-session',
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
          lock: processLock,
        },
      });
      auth.current = supabase;
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT') {
          requestGeneration.current++;
          setData(null);
          currentAccount.current = '';
        } else if (event === 'SIGNED_IN' && session?.user.id !== currentAccount.current)
          setTimeout(() => void refresh(), 0);
      });
      authUnsubscribe.current = () => subscription.subscription.unsubscribe();
      if (sessionData.session) await refresh();
      else setLoading(false);
    } catch (err) {
      setError(safeError(err));
      setLoading(false);
    }
  }, [client, refresh]);

  useEffect(() => {
    void connect();
    return () => authUnsubscribe.current?.();
  }, [connect]);
  useEffect(() => {
    const handleUrl = (url: string | null | undefined) => {
      if (!url) return;
      const destination = deepLinkTab(url);
      if (destination) setTab(destination);
    };
    void Linking.getInitialURL().then(handleUrl);
    const linking = Linking.addEventListener('url', ({ url }) => handleUrl(url));
    const notifications = Notifications.addNotificationResponseReceivedListener((response) => {
      const url = response.notification.request.content.data?.url;
      handleUrl(typeof url === 'string' ? url : 'amfconnect://announcements');
      if (currentAccount.current) void refresh();
    });
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response)
        handleUrl(
          typeof response.notification.request.content.data?.url === 'string'
            ? response.notification.request.content.data.url
            : 'amfconnect://announcements',
        );
    });
    const appState = AppState.addEventListener('change', (state) => {
      setPrivacyShield(state !== 'active');
      if (state === 'active') {
        auth.current?.auth.startAutoRefresh();
        if (currentAccount.current) void refresh();
      } else auth.current?.auth.stopAutoRefresh();
    });
    return () => {
      linking.remove();
      notifications.remove();
      appState.remove();
    };
  }, [refresh]);
  const visibleSessions = useMemo(() => (data ? programmeSessions(data, role) : []), [data, role]);
  const session =
    visibleSessions.find((x) => x.id === selectedSession) ?? nextSession(visibleSessions);
  const workingSession = data?.sessions.find((x) => x.id === session?.id);
  const context = useMemo(
    () => staffingContext(data, session, role, mode),
    [data, session, role, mode],
  );
  currentStaffingContext.current = context;
  const coverage = sameStaffingContext(coverageResult?.context, context)
    ? coverageResult!.value
    : null;
  const coverageError = sameStaffingContext(coverageResult?.context, context)
    ? coverageResult!.error
    : '';
  const activeCover = sameStaffingContext(coverRequest?.context, context) ? coverRequest : null;
  const pendingDraft = context?.target === 'published' && workingSession?.status === 'draft';
  useEffect(() => {
    const next = session?.id ?? '';
    if (selectedSession !== next) setSelectedSession(next);
  }, [session, selectedSession]);
  useEffect(() => {
    coverRequestId.current++;
    setCoverRequest(null);
    setSheet((current) => (current === 'cover' ? null : current));
    return () => {
      coverRequestId.current++;
    };
  }, [context]);
  useEffect(() => {
    if (!context || context.role !== 'admin' || !staffingOpen(context.session)) {
      setCoverageResult(null);
      return;
    }
    let active = true;
    const generation = requestGeneration.current;
    const current = () =>
      active &&
      generation === requestGeneration.current &&
      sameStaffingContext(context, currentStaffingContext.current);
    client
      .coverage(context.session.id, context.mode, context.target)
      .then((result) => {
        if (current()) setCoverageResult({ context, value: result, error: '' });
      })
      .catch((err) => {
        if (current()) {
          setCoverageResult({ context, value: null, error: safeError(err) });
        }
      });
    return () => {
      active = false;
    };
  }, [context, client]);

  async function mutate(command: Command, message = 'Saved') {
    if (busyRef.current) return false;
    const generation = requestGeneration.current;
    const accountId = currentAccount.current;
    const current = () =>
      generation === requestGeneration.current && accountId === currentAccount.current;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const token = await client.token();
      if (!current()) return false;
      await new AmfClient(client.baseUrl, () => token).command(command);
      if (!current()) return false;
      await refresh();
      if (!current()) return false;
      setNotice(message);
      return true;
    } catch (err) {
      if (!current()) return false;
      if (err instanceof ApiError && err.status === 409) await refresh();
      if (current()) setError(safeError(err));
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function signIn() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await auth.current?.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (!result) throw new Error('Sign-in is not configured.');
      if (result.error) throw result.error;
      setPassword('');
      await refresh();
    } catch (err) {
      setError(safeError(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function chooseDemo(accountId: string) {
    if (!config?.demo || !__DEV__) return;
    requestGeneration.current++;
    currentAccount.current = '';
    setData(null);
    setCoverageResult(null);
    setSheet(null);
    setSelectedSession('');
    setLoading(true);
    demoToken.current = `demo:${accountId}`;
    await refresh();
  }
  async function verifySecondFactor() {
    if (!auth.current || !mfaFactor || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await auth.current.auth.mfa.challengeAndVerify({
        factorId: mfaFactor,
        code: mfaCode,
      });
      if (result.error) throw result.error;
      setMfaCode('');
      setMfaFactor('');
      await refresh();
    } catch (err) {
      setError(safeError(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function signOut() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    requestGeneration.current++;
    currentAccount.current = '';
    try {
      const token = await SecureStore.getItemAsync('amf-push-token');
      if (token && data && !data.demo) {
        try {
          await client.command({ type: 'device.unregister', token });
        } catch {
          Alert.alert(
            'Notification settings',
            'This device could not be removed from notifications. If you share it, turn off AMF Connect notifications in your phone settings.',
          );
        }
      }
      await SecureStore.deleteItemAsync('amf-push-token');
      if (auth.current) {
        const result = await auth.current.auth.signOut({ scope: 'local' });
        if (result.error) throw result.error;
      }
    } catch (err) {
      Alert.alert('Sign-out issue', safeError(err));
    } finally {
      auth.current?.auth.stopAutoRefresh();
      try {
        await storage.removeItem('amf-auth-session');
      } catch {
        Alert.alert(
          'Device storage issue',
          'Your sign-in could not be removed from secure storage. Please close the app and contact the Madrassa before sharing this phone.',
        );
      }
      demoToken.current = '';
      requestGeneration.current++;
      currentAccount.current = '';
      setData(null);
      setCoverageResult(null);
      setPassword('');
      setMfaCode('');
      setMfaFactor('');
      setSheet(null);
      setPushEnabled(false);
      setTab('Home');
      setNotice('');
      setError('');
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function enableNotifications() {
    if (data?.demo) {
      setNotice(
        'Push enrollment is available with a connected AMF account in a development or release build.',
      );
      return;
    }
    const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
    if (!projectId) {
      setError('Notifications will be available when the mobile release is configured.');
      return;
    }
    setBusy(true);
    try {
      if (Platform.OS === 'android')
        await Notifications.setNotificationChannelAsync('madrassa-updates', {
          name: 'Madrassa updates',
          importance: Notifications.AndroidImportance.DEFAULT,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
        });
      const existing = await Notifications.getPermissionsAsync();
      const permission = existing.granted
        ? existing
        : await Notifications.requestPermissionsAsync();
      if (!permission.granted) {
        setNotice('Notifications are off. You can enable them later in your phone settings.');
        return;
      }
      if (Platform.OS !== 'ios' && Platform.OS !== 'android')
        throw new Error('Use the iOS or Android application to enable push notifications.');
      const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
      await client.command({
        type: 'device.register',
        token,
        platform: Platform.OS,
      });
      await SecureStore.setItemAsync('amf-push-token', token);
      setPushEnabled(true);
      setNotice('This device is registered for AMF updates.');
    } catch (err) {
      setError(safeError(err));
    } finally {
      setBusy(false);
    }
  }

  const own = data ? ownStaff(data) : undefined;
  const children = data?.students.filter((child) => data.actor.childIds.includes(child.id)) ?? [];
  const teachingGroups =
    data?.groups.filter(
      (group) => data.actor.allClasses || data.actor.groupIds.includes(group.id),
    ) ?? [];
  const thread = data?.threads.find((t) => t.id === threadId);
  const visibleAnnouncements =
    data?.announcements.filter((a) => {
      if (a.status !== 'published') return false;
      if (role === 'admin') return true;
      if (role === 'parent')
        return (
          a.audience.type !== 'staff' &&
          (a.audience.type !== 'groups' ||
            a.audience.groupIds.some((groupId) =>
              children.some((child) => child.groupIds.includes(groupId)),
            ))
        );
      return (
        a.audience.type !== 'parents' &&
        (a.audience.type !== 'groups' ||
          data.actor.allClasses ||
          a.audience.groupIds.some((groupId) => data.actor.groupIds.includes(groupId)))
      );
    }) ?? [];
  const unread = visibleAnnouncements.filter(
    (a) => a.requiresAcknowledgement && !a.acknowledgedBy.includes(data?.actor.id ?? ''),
  ).length;
  const personalInvoices =
    data?.invoices.filter(
      (invoice) => role !== 'parent' || data.actor.childIds.includes(invoice.studentId),
    ) ?? [];
  const absenceSessions = visibleSessions
    .filter((value) => value.status === 'published' && value.date >= londonDate())
    .sort((a, b) => a.date.localeCompare(b.date));

  function groupsText(ids: string[]) {
    return ids
      .map((groupId) => {
        const group = data?.groups.find((g) => g.id === groupId);
        const subject = data?.subjects.find((x) => x.id === group?.subjectId);
        return group ? `${subject?.name ?? ''} · ${group.name}` : groupId;
      })
      .join('  /  ');
  }
  function SessionPicker(options = visibleSessions) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
      >
        {[...options]
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((value) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: value.id === session?.id }}
              key={value.id}
              onPress={() => setSelectedSession(value.id)}
              style={[s.chip, value.id === session?.id && s.chipActive]}
            >
              <Text style={[s.chipText, value.id === session?.id && s.white]}>
                {formatDay(value.date)}
                {value.status === 'cancelled' ? ' · Cancelled' : ''}
                {value.status === 'completed' ? ' · Completed' : ''}
                {value.status === 'draft' ? ' · Draft' : ''}
              </Text>
            </Pressable>
          ))}
      </ScrollView>
    );
  }
  function ProgrammeStatus() {
    if (!session || role !== 'admin') return null;
    const closed = !staffingOpen(session);
    return (
      <Card>
        <Badge
          text={closed || context?.target === 'published' ? session.status : 'draft'}
          warning={closed || context?.target !== 'published'}
        />
        <Text style={s.muted}>
          {closed
            ? 'Availability, arrival and cover changes are closed for this Sunday.'
            : context?.target === 'published'
              ? 'Staffing and cover use the published programme.'
              : 'Draft programme: staffing and cover stay in planning until you publish.'}
        </Text>
        {pendingDraft && (
          <Text style={s.muted}>
            Separate draft changes are waiting in Schedule in the management portal.
          </Text>
        )}
      </Card>
    );
  }
  function AvailabilityCard() {
    if (!session || !own || !data?.actor.roles.includes('teacher')) return null;
    if (!staffingOpen(session))
      return (
        <Card>
          <Text style={s.h2}>
            {session.status === 'cancelled' ? 'Sunday cancelled' : 'Sunday completed'}
          </Text>
          <Text style={s.muted}>Availability and arrival updates are closed for this session.</Text>
        </Card>
      );
    const response = session.responses[own.id] ?? {
      availability: 'pending' as const,
      arrival: 'not_arrived' as const,
    };
    return (
      <Card>
        <Text style={s.eyebrow}>Your Sunday</Text>
        <Text style={s.h2}>Are you attending?</Text>
        <Text style={s.muted}>{formatDay(session.date)}</Text>
        <Badge text={response.availability} warning={response.availability !== 'confirmed'} />
        <View style={s.stack}>
          {availabilityChoices.map((choice) => (
            <Button
              key={choice.value}
              label={choice.label}
              disabled={busy}
              secondary={choice.value !== response.availability}
              onPress={() =>
                void mutate(
                  {
                    type: 'response.save',
                    sessionId: session.id,
                    staffId: own.id,
                    response: { ...response, availability: choice.value },
                  },
                  'Availability updated',
                )
              }
            />
          ))}
        </View>
        <View style={s.separator} />
        <Text style={s.h3}>On the day</Text>
        <Badge text={response.arrival} />
        <Field
          label="Expected arrival, if running late (HH:MM)"
          placeholder="10:15"
          value={eta}
          onChangeText={setEta}
          autoCapitalize="none"
          keyboardType="numbers-and-punctuation"
          maxLength={5}
        />
        <View style={s.row}>
          <View style={s.grow}>
            <Button
              label="Running late"
              secondary
              disabled={busy || !/^([01]\d|2[0-3]):[0-5]\d$/.test(eta)}
              onPress={() =>
                void mutate(
                  {
                    type: 'response.save',
                    sessionId: session.id,
                    staffId: own.id,
                    response: { ...response, arrival: 'late', eta },
                  },
                  'Your arrival estimate is updated',
                )
              }
            />
          </View>
          <View style={s.grow}>
            <Button
              label="I’ve arrived"
              disabled={busy}
              onPress={() =>
                void mutate(
                  {
                    type: 'response.save',
                    sessionId: session.id,
                    staffId: own.id,
                    response: { ...response, arrival: 'checked_in' },
                  },
                  'Arrival recorded',
                )
              }
            />
          </View>
        </View>
      </Card>
    );
  }
  function AnnouncementCard({ announcement }: { announcement: Announcement }) {
    const acknowledged = announcement.acknowledgedBy.includes(data?.actor.id ?? '');
    return (
      <Card>
        <View style={s.between}>
          <Badge text="Madrassa update" />
          <Text style={s.muted}>
            {announcement.publishedAt
              ? new Date(announcement.publishedAt).toLocaleDateString('en-GB')
              : ''}
          </Text>
        </View>
        <Text style={s.h2}>{announcement.title}</Text>
        <Text style={s.body}>{announcement.body}</Text>
        {announcement.requiresAcknowledgement &&
          (acknowledged ? (
            <Badge text="Acknowledged" />
          ) : (
            <Button
              label="I have read this"
              busy={busy}
              onPress={() =>
                void mutate(
                  {
                    type: 'announcement.acknowledge',
                    announcementId: announcement.id,
                  },
                  'Thank you. Your acknowledgement is recorded.',
                )
              }
            />
          ))}
      </Card>
    );
  }

  async function openCover(position: CoveragePosition) {
    if (
      !context ||
      context.role !== 'admin' ||
      !staffingOpen(context.session) ||
      !sameStaffingContext(context, currentStaffingContext.current)
    )
      return;
    const requested = context;
    const requestId = ++coverRequestId.current;
    const generation = requestGeneration.current;
    const current = () =>
      requestId === coverRequestId.current &&
      generation === requestGeneration.current &&
      sameStaffingContext(requested, currentStaffingContext.current);
    setError('');
    setCoverRequest({ context: requested, position, requestId, candidates: null, error: '' });
    setSheet('cover');
    try {
      const result = await client.candidates(
        requested.session.id,
        position.itemId,
        position.slotId,
        requested.target,
      );
      if (current())
        setCoverRequest((previous) =>
          previous?.requestId === requestId ? { ...previous, candidates: result.staff } : previous,
        );
    } catch (err) {
      if (current())
        setCoverRequest((previous) =>
          previous?.requestId === requestId
            ? { ...previous, candidates: [], error: safeError(err) }
            : previous,
        );
    }
  }
  async function assignCover(staffId: string) {
    const requested = activeCover;
    if (
      !requested ||
      requested.requestId !== coverRequestId.current ||
      !requested.candidates?.some((staff) => staff.id === staffId)
    )
      return;
    const command = coverAssignment(
      requested.context,
      currentStaffingContext.current,
      requested.position.itemId,
      requested.position.slotId,
      staffId,
    );
    if (!command) return;
    if (
      await mutate(
        command,
        command.target === 'published'
          ? 'Cover assigned to the published programme. Check the updated confirmation status.'
          : 'Cover saved to the draft. Publish the programme in the management portal when it is ready.',
      )
    )
      setSheet((current) =>
        current === 'cover' && requested.requestId === coverRequestId.current ? null : current,
      );
  }
  function openRegister(groupId: string) {
    if (!data || !session || session.status === 'cancelled') return;
    setSelectedGroup(groupId);
    setRegister(
      Object.fromEntries(
        data.attendance
          .filter((r) => r.sessionId === session.id && r.groupId === groupId)
          .map((r) => [r.studentId, r.status]),
      ),
    );
    setSheet('register');
  }
  async function saveRegister() {
    if (!data || !session || session.status === 'cancelled') return;
    const records: Attendance[] = Object.entries(register).map(([studentId, status]) => {
      const previous = data.attendance.find(
        (r) =>
          r.studentId === studentId && r.groupId === selectedGroup && r.sessionId === session.id,
      );
      return {
        id: previous?.id ?? id(),
        sessionId: session.id,
        groupId: selectedGroup,
        studentId,
        status,
        note: previous?.note ?? '',
        recordedBy: data.actor.id,
      };
    });
    if (await mutate({ type: 'attendance.save', records }, 'Register saved')) setSheet(null);
  }
  async function saveLeave() {
    if (!own) return;
    const dates = [...new Set(leaveDates.split(/[\s,]+/).filter(Boolean))];
    if (!dates.length || dates.some((value) => !isSundayDate(value))) {
      setError('Enter valid Sunday dates in YYYY-MM-DD format.');
      return;
    }
    if (
      await mutate(
        {
          type: 'leave.save',
          request: {
            id: id(),
            staffId: own.id,
            dates,
            reason: reason.trim(),
            status: 'pending',
          },
        },
        'Your leave request is waiting for review',
      )
    ) {
      setSheet(null);
      setReason('');
      setLeaveDates('');
    }
  }
  async function reportAbsence() {
    if (!data || !session || !absenceSessions.some((value) => value.id === session.id)) {
      setError('Choose an upcoming published Sunday to report an absence.');
      return;
    }
    const child = children.find((value) => value.id === absenceChild && value.active);
    if (!child) return;
    if (
      await mutate(
        {
          type: 'absence.report',
          studentId: child.id,
          sessionId: session.id,
          note: reason.trim(),
        },
        'Your child’s absence has been reported',
      )
    ) {
      setSheet(null);
      setReason('');
    }
  }

  async function createThread() {
    if (!data || !threadTitle.trim() || !threadParticipants.length) return;
    const createdId = id();
    if (
      await mutate(
        {
          type: 'thread.create',
          thread: {
            id: createdId,
            title: threadTitle.trim(),
            participantIds: [data.actor.id, ...threadParticipants],
            messages: [],
          },
        },
        'Conversation created',
      )
    ) {
      setThreadId(createdId);
      setReply('');
      setSheet('thread');
    }
  }

  function Home() {
    if (!data) return null;
    // Preparation tasks belong to the working programme; task.toggle mirrors
    // completion only for matching published task IDs, never draft definitions.
    const tasks = workingSession?.tasks ?? [];
    return (
      <>
        <View style={s.hero}>
          <Text style={[s.eyebrow, { color: palette.brass }]}>
            {role === 'admin'
              ? 'Sunday operations'
              : role === 'teacher'
                ? 'Your teaching day'
                : 'Your Madrassa community'}
          </Text>
          <Text style={[s.h1, s.white]}>
            Assalamu Alaikum,{`\n`}
            {data.actor.name.split(' ')[0]}.
          </Text>
          <Text style={s.heroMuted}>
            {session
              ? `${formatDay(session.date)} · ${session.title}`
              : 'Your next Sunday will appear here when it is scheduled.'}
          </Text>
          {session && (
            <Button label="View Sunday programme" secondary onPress={() => setTab('Schedule')} />
          )}
        </View>
        {session && !staffingOpen(session) && (
          <Empty
            title={
              session.status === 'cancelled'
                ? 'This Sunday has been cancelled'
                : 'This Sunday is completed'
            }
            detail={
              session.status === 'cancelled'
                ? 'Read the latest announcements for any further arrangements.'
                : 'The programme remains available to review. Staffing updates are closed.'
            }
          />
        )}
        {role === 'admin' && session && SessionPicker()}
        {ProgrammeStatus()}
        {role === 'admin' && session && staffingOpen(session) && (
          <>
            <Chips
              values={[
                { value: 'planned', label: 'Staff confirmations' },
                { value: 'live', label: 'Actual arrivals' },
              ]}
              value={mode}
              onChange={setMode}
            />
            <View style={s.row}>
              <View style={s.grow}>
                <Card>
                  <Text style={s.eyebrow}>Covered</Text>
                  <Text style={s.smallNumber}>
                    {coverage?.covered ?? '—'} / {coverage?.required ?? '—'}
                  </Text>
                  <Text style={s.muted}>Staffing positions</Text>
                </Card>
              </View>
              <View style={s.grow}>
                <Card>
                  <Text style={s.eyebrow}>Needs attention</Text>
                  <Text style={[s.smallNumber, coverage?.gaps.length ? s.danger : null]}>
                    {coverage?.gaps.length ?? '—'}
                  </Text>
                  <Text style={s.muted}>Open staffing gaps</Text>
                </Card>
              </View>
            </View>
            {coverageError ? (
              <Card>
                <Text accessibilityRole="alert" style={[s.body, s.danger]}>
                  {coverageError}
                </Text>
              </Card>
            ) : coverage?.gaps.length ? (
              <Card>
                <Text style={s.h2}>Resolve cover</Text>
                {coverage.gaps.map((gap) => (
                  <View key={gap.slotId} style={a.listItem}>
                    <View style={s.grow}>
                      <Text style={s.h3}>
                        {session.items.find((item) => item.id === gap.itemId)?.title}
                      </Text>
                      <Text style={s.muted}>
                        {gap.groupId ? groupsText([gap.groupId]) : 'Activity supervision'}
                      </Text>
                      <Badge text={gap.status} warning />
                    </View>
                    <Button
                      label="Cover"
                      secondary
                      disabled={busy || !staffingOpen(session)}
                      onPress={() => void openCover(gap)}
                    />
                  </View>
                ))}
              </Card>
            ) : coverage ? (
              <Card>
                <Text style={s.h3}>
                  {coverage.required
                    ? 'Every staffing position is covered'
                    : 'No staffing requirements set'}
                </Text>
                <Text style={s.muted}>
                  {coverage.required
                    ? 'Keep availability and arrivals up to date as Sunday approaches.'
                    : 'Add the programme and staffing requirements in the management portal.'}
                </Text>
              </Card>
            ) : (
              <ActivityIndicator color={palette.green} />
            )}
            <Card>
              <Text style={s.h2}>Sunday checklist</Text>
              {tasks.length ? (
                tasks.map((task) => (
                  <Pressable
                    key={task.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: task.done, disabled: busy }}
                    disabled={busy}
                    onPress={() =>
                      void mutate(
                        {
                          type: 'task.toggle',
                          sessionId: session.id,
                          taskId: task.id,
                          done: !task.done,
                        },
                        'Checklist updated',
                      )
                    }
                    style={a.listItem}
                  >
                    <View style={[a.checkbox, task.done && a.checkboxDone]}>
                      <Text accessible={false} allowFontScaling={false} style={[s.body, s.white]}>
                        {task.done ? '✓' : ''}
                      </Text>
                    </View>
                    <View style={s.grow}>
                      <Text style={s.body}>{task.title}</Text>
                      {task.critical && <Text style={s.muted}>Required before opening</Text>}
                    </View>
                  </Pressable>
                ))
              ) : (
                <Text style={s.muted}>No checklist items assigned.</Text>
              )}
            </Card>
          </>
        )}
        {role === 'teacher' && AvailabilityCard()}
        {role === 'parent' && (
          <>
            <Text style={s.h2}>Your children</Text>
            {children.length ? (
              children.map((child) => (
                <Card key={child.id}>
                  <Text style={s.h2}>{child.name}</Text>
                  <Text style={s.muted}>{groupsText(child.groupIds)}</Text>
                  <View style={s.between}>
                    <Text style={s.body}>
                      {formatMoney(
                        personalInvoices
                          .filter((invoice) => invoice.studentId === child.id)
                          .reduce((sum, invoice) => sum + outstanding(invoice), 0),
                      )}{' '}
                      outstanding
                    </Text>
                    <Button label="View learning" secondary onPress={() => setTab('Learning')} />
                  </View>
                  <Button
                    label="Report absence"
                    secondary
                    disabled={!child.active || !absenceSessions.length}
                    onPress={() => {
                      setAbsenceChild(child.id);
                      setSelectedSession(absenceSessions[0].id);
                      setReason('');
                      setSheet('absence');
                    }}
                  />
                </Card>
              ))
            ) : (
              <Empty
                title="No children linked yet"
                detail="Please ask the Madrassa office to link your parent account."
              />
            )}
          </>
        )}
        <Text style={s.h2}>Latest updates</Text>
        {visibleAnnouncements.length ? (
          visibleAnnouncements
            .slice(0, 3)
            .map((announcement) => (
              <AnnouncementCard key={announcement.id} announcement={announcement} />
            ))
        ) : (
          <Empty title="You’re up to date" detail="Published Madrassa updates will appear here." />
        )}
      </>
    );
  }
  function Schedule() {
    if (!data) return null;
    const items = session
      ? timetable(data, session, role).sort((x, y) => x.start.localeCompare(y.start))
      : [];
    return (
      <>
        <Text style={s.h1}>Sunday programme</Text>
        <Text style={s.muted}>
          Lessons, special programmes and the details you need for the day.
        </Text>
        {SessionPicker()}
        {ProgrammeStatus()}
        {session ? (
          <>
            <Card>
              <View style={s.between}>
                <View style={s.grow}>
                  <Text style={s.h2}>{session.title}</Text>
                  <Text style={s.muted}>{formatDay(session.date)}</Text>
                </View>
                <Badge
                  text={session.status}
                  warning={session.status === 'draft' || session.status === 'cancelled'}
                />
              </View>
            </Card>
            {session.status === 'cancelled' ? (
              <Empty
                title="This Sunday has been cancelled"
                detail="There are no activities to attend. Check announcements for the latest arrangements."
              />
            ) : items.length ? (
              items.map((item) => (
                <Card key={item.id}>
                  <View style={s.row}>
                    <View style={a.timeBlock}>
                      <Text style={s.h3}>{item.start}</Text>
                      <Text style={s.muted}>{item.end}</Text>
                    </View>
                    <View style={s.grow}>
                      <Badge text={item.kind} />
                      <Text style={s.h2}>{item.title}</Text>
                      <Text style={s.muted}>{item.location || 'Location to be confirmed'}</Text>
                    </View>
                  </View>
                  {!!item.groupIds.length && (
                    <Text style={s.muted}>{groupsText(item.groupIds)}</Text>
                  )}
                  {!!item.instructions && <Text style={s.body}>{item.instructions}</Text>}
                  {role !== 'parent' && !!item.slots.length && (
                    <Text style={s.muted}>
                      {item.slots
                        .map(
                          (slot) =>
                            data.staff.find((staff) => staff.id === slot.staffId)?.name ??
                            'Cover required',
                        )
                        .join(' · ')}
                    </Text>
                  )}
                  {role !== 'parent' &&
                    data.lessonPlans
                      .filter((plan) => planMatchesActivity(plan, session, item))
                      .map((plan) => (
                        <View key={plan.id} style={a.divided}>
                          <View style={s.between}>
                            <Text style={[s.h3, s.grow]}>
                              {groupsText([plan.groupId])} · {plan.title}
                            </Text>
                            <Badge text={plan.status} />
                          </View>
                          <Button
                            label="Open lesson plan"
                            secondary
                            onPress={() => {
                              setCurriculumIntent({
                                planId: plan.id,
                                groupId: plan.groupId,
                                date: session.date,
                                nonce: Date.now(),
                              });
                              setLearningView('curriculum');
                              setTab('Learning');
                            }}
                          />
                        </View>
                      ))}
                </Card>
              ))
            ) : (
              <Empty
                title="Programme not available yet"
                detail="The Madrassa will publish the programme when it is ready."
              />
            )}
          </>
        ) : (
          <Empty title="No Sundays scheduled" detail="Your upcoming programme will appear here." />
        )}
        {role === 'teacher' && AvailabilityCard()}
      </>
    );
  }
  function Learning() {
    if (!data) return null;
    if (role !== 'parent' && learningView === 'curriculum')
      return (
        <>
          <Chips
            values={[
              { value: 'classwork', label: 'Classwork & registers' },
              { value: 'curriculum', label: 'Curriculum' },
            ]}
            value={learningView}
            onChange={setLearningView}
          />
          <Curriculum
            key={`${data.actor.id}:${role}`}
            data={data}
            client={client}
            role={role}
            busy={busy}
            privacyShield={privacyShield}
            intent={curriculumIntent}
            consumeIntent={() => setCurriculumIntent(null)}
            mutate={mutate}
            refresh={refresh}
            error={error}
            clearError={() => setError('')}
          />
        </>
      );
    const pupilGroups = new Set(children.flatMap((child) => child.groupIds));
    const lessonList = data.lessons.filter((lesson) =>
      role === 'parent'
        ? lesson.published && pupilGroups.has(lesson.groupId)
        : data.actor.allClasses || data.actor.groupIds.includes(lesson.groupId),
    );
    return (
      <>
        <Text style={s.h1}>
          {role === 'parent' ? 'Their learning journey' : 'Classes & learning'}
        </Text>
        {role !== 'parent' && (
          <>
            <Chips
              values={[
                { value: 'classwork', label: 'Classwork & registers' },
                { value: 'curriculum', label: 'Curriculum' },
              ]}
              value={learningView}
              onChange={setLearningView}
            />
            {SessionPicker()}
            <Text style={s.h2}>Teaching groups</Text>
            {teachingGroups.map((group) => (
              <Card key={group.id}>
                <View style={s.between}>
                  <View style={s.grow}>
                    <Text style={s.h3}>
                      {data.subjects.find((subject) => subject.id === group.subjectId)?.name}
                    </Text>
                    <Text style={s.h2}>{group.name}</Text>
                  </View>
                  <Badge
                    text={`${data.students.filter((student) => student.groupIds.includes(group.id)).length} pupils`}
                  />
                </View>
                <View style={s.row}>
                  <View style={s.grow}>
                    <Button
                      label="Take register"
                      secondary
                      disabled={!session || session.status === 'cancelled'}
                      onPress={() => openRegister(group.id)}
                    />
                  </View>
                  <View style={s.grow}>
                    <Button
                      label="Add lesson"
                      onPress={() => {
                        setSelectedGroup(group.id);
                        setLessonTitle('');
                        setLessonContent('');
                        setHomework('');
                        setDueDate('');
                        setSheet('lesson');
                      }}
                    />
                  </View>
                </View>
              </Card>
            ))}
          </>
        )}
        {role === 'parent' &&
          children.map((child) => (
            <Card key={child.id}>
              <Text style={s.h2}>{child.name}</Text>
              <Text style={s.muted}>{groupsText(child.groupIds)}</Text>
              <Text style={s.h3}>Recent progress</Text>
              {data.assessments
                .filter((assessment) => assessment.studentId === child.id)
                .slice(-5)
                .map((assessment) => (
                  <View style={a.divided} key={assessment.id}>
                    <View style={s.between}>
                      <Text style={[s.h3, s.grow]}>{assessment.title}</Text>
                      <Badge text={`${assessment.score}/${assessment.maximum}`} />
                    </View>
                    <Text style={s.muted}>{groupsText([assessment.groupId])}</Text>
                    <Text style={s.body}>{assessment.feedback}</Text>
                  </View>
                ))}
              {!data.assessments.some((assessment) => assessment.studentId === child.id) && (
                <Text style={s.muted}>Teacher assessments will appear here.</Text>
              )}
              <Text style={s.h3}>Attendance</Text>
              {data.attendance
                .filter((record) => record.studentId === child.id)
                .slice(-5)
                .map((record) => (
                  <View key={record.id} style={s.between}>
                    <Text style={[s.muted, s.grow]}>{groupsText([record.groupId])}</Text>
                    <Badge text={record.status} warning={record.status === 'absent'} />
                  </View>
                ))}
            </Card>
          ))}
        <Text style={s.h2}>Lessons & homework</Text>
        {lessonList.length ? (
          lessonList.map((lesson) => (
            <Card key={lesson.id}>
              <Badge text={lesson.published ? 'Published lesson' : 'Draft lesson'} />
              <Text style={s.h2}>{lesson.title}</Text>
              <Text style={s.muted}>{groupsText([lesson.groupId])}</Text>
              <Text style={s.body}>{lesson.content}</Text>
              {!!lesson.homework && (
                <>
                  <View style={s.separator} />
                  <Text style={s.h3}>At home</Text>
                  <Text style={s.body}>{lesson.homework}</Text>
                  {lesson.dueDate && <Text style={s.muted}>Due {formatDay(lesson.dueDate)}</Text>}
                </>
              )}
            </Card>
          ))
        ) : (
          <Empty
            title="No lessons published yet"
            detail="Your class lessons and homework will appear here."
          />
        )}
      </>
    );
  }
  function Inbox() {
    return (
      <>
        <Text style={s.h1}>Your inbox</Text>
        <Text style={s.muted}>
          {unread
            ? `${unread} update${unread === 1 ? '' : 's'} awaiting acknowledgement.`
            : 'Stay connected with your Madrassa.'}
        </Text>
        <Button
          label="New conversation"
          secondary
          disabled={!data?.accounts?.some((account) => account.id !== data.actor.id)}
          onPress={() => {
            setThreadTitle('');
            setThreadParticipants([]);
            setSheet('newThread');
          }}
        />
        <Text style={s.h2}>Conversations</Text>
        {data?.threads.length ? (
          data.threads.map((value) => (
            <Pressable
              accessibilityRole="button"
              key={value.id}
              onPress={() => {
                setThreadId(value.id);
                setReply('');
                setSheet('thread');
              }}
            >
              <Card>
                <View style={s.between}>
                  <Text style={[s.h3, s.grow]}>{value.title}</Text>
                  <Text style={s.muted}>Open →</Text>
                </View>
                <Text style={s.muted} numberOfLines={2}>
                  {value.messages.at(-1)?.body ?? 'No messages yet.'}
                </Text>
              </Card>
            </Pressable>
          ))
        ) : (
          <Empty
            title="No conversations yet"
            detail="Start a conversation with an authorised Madrassa contact."
          />
        )}
        <Text style={s.h2}>Announcements</Text>
        {visibleAnnouncements.length ? (
          visibleAnnouncements.map((value) => (
            <AnnouncementCard key={value.id} announcement={value} />
          ))
        ) : (
          <Empty
            title="No new announcements"
            detail="Pull down to refresh whenever you need an update."
          />
        )}
      </>
    );
  }
  function More() {
    if (!data) return null;
    const leave = data.leaveRequests.filter(
      (request) => role === 'admin' || request.staffId === own?.id,
    );
    return (
      <>
        <Text style={s.h1}>Account & more</Text>
        <Card>
          <Text style={s.h2}>{data.actor.name}</Text>
          <Text style={s.body}>{data.actor.email}</Text>
          <Badge text={`${role} workspace`} />
          <Text style={s.muted}>
            {data.actor.allClasses
              ? 'Your account has access to all classes.'
              : 'Your account shows your assigned information.'}
          </Text>
          <Button label="Switch workspace" secondary onPress={() => setSheet('workspaces')} />
        </Card>
        {role !== 'parent' && own && (
          <Card>
            <Text style={s.h2}>Leave & availability</Text>
            <Text style={s.muted}>
              Request planned time away so the Madrassa can arrange cover.
            </Text>
            <Button
              label="Request leave"
              onPress={() => {
                setLeaveDates(session?.date ?? '');
                setReason('');
                setSheet('leave');
              }}
            />
            {leave.map((request) => (
              <View style={a.divided} key={request.id}>
                <View style={s.between}>
                  <Text style={[s.h3, s.grow]}>
                    {data.staff.find((staff) => staff.id === request.staffId)?.name ??
                      'Staff member'}
                  </Text>
                  <Badge text={request.status} warning={request.status === 'pending'} />
                </View>
                <Text style={s.muted}>{request.dates.map(formatDay).join('\n')}</Text>
                <Text style={s.body}>{request.reason}</Text>
                {role === 'admin' && request.status === 'pending' && (
                  <View style={s.row}>
                    <View style={s.grow}>
                      <Button
                        label="Approve"
                        disabled={busy}
                        onPress={() =>
                          void mutate(
                            {
                              type: 'leave.review',
                              requestId: request.id,
                              decision: 'approved',
                            },
                            'Leave approved',
                          )
                        }
                      />
                    </View>
                    <View style={s.grow}>
                      <Button
                        label="Decline"
                        secondary
                        disabled={busy}
                        onPress={() =>
                          void mutate(
                            {
                              type: 'leave.review',
                              requestId: request.id,
                              decision: 'declined',
                            },
                            'Leave request reviewed',
                          )
                        }
                      />
                    </View>
                  </View>
                )}
              </View>
            ))}
          </Card>
        )}
        {(role === 'parent' || role === 'admin') && (
          <>
            <Text style={s.h2}>Fees & payments</Text>
            {personalInvoices.length ? (
              personalInvoices.map((invoice) => (
                <Card key={invoice.id}>
                  <View style={s.between}>
                    <Text style={[s.h3, s.grow]}>{invoice.description}</Text>
                    <Badge
                      text={outstanding(invoice) ? 'Balance due' : 'Paid'}
                      warning={outstanding(invoice) > 0}
                    />
                  </View>
                  <Text style={s.muted}>
                    {data.students.find((child) => child.id === invoice.studentId)?.name} · due{' '}
                    {formatDay(invoice.dueDate)}
                  </Text>
                  <Text style={s.smallNumber}>{formatMoney(outstanding(invoice))}</Text>
                  <Text style={s.muted}>Remaining of {formatMoney(invoice.amountPence)}</Text>
                  {invoice.payments.map((payment) => (
                    <View style={s.between} key={payment.id}>
                      <Text style={[s.muted, s.grow]}>
                        {payment.method} · {payment.date}
                      </Text>
                      <Text style={s.body}>{formatMoney(payment.amountPence)}</Text>
                    </View>
                  ))}
                  {outstanding(invoice) > 0 && (
                    <Text style={s.muted}>
                      Please use the payment arrangement agreed with the Madrassa. Online checkout
                      is not enabled in this release.
                    </Text>
                  )}
                </Card>
              ))
            ) : (
              <Empty
                title="No fee records"
                detail="Your fee statements and recorded payments will appear here."
              />
            )}
          </>
        )}
        <Card>
          <Text style={s.h2}>Notifications</Text>
          <Text style={s.muted}>
            Receive programme changes and important Madrassa updates on this phone.
          </Text>
          <Button
            label={pushEnabled ? 'Notifications registered' : 'Enable notifications'}
            disabled={
              busy ||
              pushEnabled ||
              (!Constants.easConfig?.projectId && !Constants.expoConfig?.extra?.eas?.projectId)
            }
            onPress={() => void enableNotifications()}
          />
          {!Constants.easConfig?.projectId && !Constants.expoConfig?.extra?.eas?.projectId && (
            <Text style={s.muted}>Available when the mobile release is configured.</Text>
          )}
        </Card>
        <Card>
          <Text style={s.h2}>AMF Connect</Text>
          <Text style={s.muted}>Al Mahdi Foundation · Version 0.2.0</Text>
          <Text style={s.muted}>
            Your Madrassa records are refreshed from the server. Student records are not stored
            offline on this device.
          </Text>
          <Button
            label="Refresh information"
            secondary
            busy={refreshing}
            onPress={() => void refresh(true)}
          />
          <Button
            label="Sign out"
            secondary
            disabled={busy}
            onPress={() =>
              Alert.alert(
                'Sign out?',
                'Your saved sign-in session will be removed from this phone.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Sign out',
                    style: 'destructive',
                    onPress: () => void signOut(),
                  },
                ],
              )
            }
          />
        </Card>
      </>
    );
  }

  if (!data)
    return (
      <SafeAreaView style={s.safe}>
        <StatusBar style="dark" />
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            contentContainerStyle={[s.content, { paddingTop: 42, flexGrow: 1 }]}
            keyboardShouldPersistTaps="handled"
          >
            <View style={a.loginMark}>
              <Text style={a.markText}>AMF</Text>
            </View>
            <Text style={s.eyebrow}>Al Mahdi Foundation</Text>
            <Text style={s.h1}>A calmer Sunday.{`\n`}A connected Madrassa.</Text>
            <Text style={s.muted}>Your classes, programme and community in one place.</Text>
            {loading ? (
              <ActivityIndicator size="large" color={palette.green} />
            ) : config?.demo ? (
              <Card>
                <Badge text="Development · fictional data" warning />
                <Text style={s.h2}>Explore AMF Connect</Text>
                {config.demoAccounts.map((account) => (
                  <Button
                    key={account.id}
                    label={`${account.name} · ${account.roles.join(' / ')}`}
                    secondary
                    onPress={() => void chooseDemo(account.id)}
                  />
                ))}
              </Card>
            ) : mfaFactor ? (
              <Card>
                <Text style={s.h2}>Two-step verification</Text>
                <Text style={s.muted}>Enter the six-digit code from your authenticator app.</Text>
                <Field
                  label="Verification code"
                  value={mfaCode}
                  onChangeText={setMfaCode}
                  keyboardType="number-pad"
                  autoComplete="one-time-code"
                  textContentType="oneTimeCode"
                  maxLength={6}
                />
                <Button
                  label="Verify and continue"
                  busy={busy}
                  disabled={!/^\d{6}$/.test(mfaCode)}
                  onPress={() => void verifySecondFactor()}
                />
                <Button label="Cancel sign-in" secondary onPress={() => void signOut()} />
              </Card>
            ) : auth.current ? (
              <Card>
                <Text style={s.h2}>Sign in</Text>
                <Field
                  label="Email address"
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  textContentType="username"
                />
                <Field
                  label="Password"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoCapitalize="none"
                  autoComplete="current-password"
                  textContentType="password"
                />
                <Button
                  label="Sign in"
                  busy={busy}
                  disabled={!email.trim() || !password}
                  onPress={() => void signIn()}
                />
                <Text style={s.muted}>
                  Use the account provided by the Madrassa. For account access, contact the office.
                </Text>
              </Card>
            ) : null}
            {!!error && (
              <View accessibilityRole="alert" style={s.notice}>
                <Text style={[s.body, s.danger]}>{error}</Text>
                <Button label="Try connection again" secondary onPress={() => void connect()} />
              </View>
            )}
            <View style={{ flex: 1 }} />
            <Text style={s.muted}>AMF Connect · Madrassa, together.</Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      <StatusBar style="dark" />
      <View style={a.header}>
        <View style={a.brandBlock}>
          <Text style={a.brand}>AMF Connect</Text>
          <Text style={s.eyebrow}>Al Mahdi Foundation</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Current workspace ${role}. Switch workspace`}
          onPress={() => setSheet('workspaces')}
          style={a.workspace}
        >
          <Text style={a.workspaceText}>{role}⌄</Text>
        </Pressable>
      </View>
      {data.demo && (
        <View style={a.demo}>
          <Text style={a.demoText}>Development preview · Fictional data</Text>
        </View>
      )}
      <ScrollView
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh(true)}
            tintColor={palette.green}
          />
        }
      >
        {!!error && (
          <Pressable accessibilityRole="alert" onPress={() => setError('')} style={s.notice}>
            <Text style={[s.body, s.danger]}>{error}</Text>
            <Text style={s.muted}>Tap to dismiss.</Text>
          </Pressable>
        )}
        {!!notice && (
          <Pressable
            accessibilityRole="alert"
            onPress={() => setNotice('')}
            style={[s.notice, { backgroundColor: '#e5efdf' }]}
          >
            <Text style={s.body}>{notice}</Text>
          </Pressable>
        )}
        {tab === 'Home'
          ? Home()
          : tab === 'Schedule'
            ? Schedule()
            : tab === 'Learning'
              ? Learning()
              : tab === 'Inbox'
                ? Inbox()
                : More()}
      </ScrollView>
      <SafeAreaView edges={['bottom']} style={a.tabBar}>
        <View style={a.tabRow}>
          {tabs.map(({ tab: value, symbol }) => (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === value }}
              accessibilityLabel={
                value === 'Inbox' && unread
                  ? `Inbox. ${unread} updates need acknowledgement`
                  : value
              }
              key={value}
              onPress={() => setTab(value)}
              style={[a.tab, { minWidth: tabMinimumWidth }]}
            >
              <Text
                accessible={false}
                allowFontScaling={false}
                style={[a.tabIcon, tab === value && { color: palette.green }]}
              >
                {symbol}
              </Text>
              <Text
                style={[a.tabLabel, tab === value && { color: palette.green, fontWeight: '700' }]}
              >
                {value}
              </Text>
              {value === 'Inbox' && unread > 0 && <View style={a.dot} />}
            </Pressable>
          ))}
        </View>
      </SafeAreaView>
      <Sheet
        visible={sheet !== null && !privacyShield && (sheet !== 'cover' || activeCover !== null)}
        title={
          sheet === 'workspaces'
            ? 'Your workspace'
            : sheet === 'leave'
              ? 'Request leave'
              : sheet === 'absence'
                ? 'Report child absence'
                : sheet === 'register'
                  ? 'Class register'
                  : sheet === 'lesson'
                    ? 'New lesson'
                    : sheet === 'cover'
                      ? 'Arrange cover'
                      : sheet === 'newThread'
                        ? 'New conversation'
                        : (thread?.title ?? 'Conversation')
        }
        close={() => {
          if (!busy) {
            if (sheet === 'cover') {
              coverRequestId.current++;
              setCoverRequest(null);
            }
            setSheet(null);
          }
        }}
      >
        {!!error && (
          <View accessibilityRole="alert" style={s.notice}>
            <Text style={[s.body, s.danger]}>{error}</Text>
          </View>
        )}
        {sheet === 'workspaces' && (
          <>
            <Text style={s.muted}>One account, with the views you need.</Text>
            {data.actor.roles.map((value) => (
              <Button
                key={value}
                label={`${value[0].toUpperCase()}${value.slice(1)} workspace`}
                secondary={role !== value}
                onPress={() => {
                  setRole(value);
                  setTab('Home');
                  setSheet(null);
                }}
              />
            ))}
            {data.demo && config?.demo && (
              <>
                <View style={s.separator} />
                <Text style={s.h3}>Preview a different account</Text>
                <Text style={s.muted}>
                  This changes the signed-in development identity, so the server applies that
                  person’s permissions.
                </Text>
                {config.demoAccounts.map((account) => (
                  <Button
                    key={account.id}
                    label={account.name}
                    secondary
                    onPress={() => void chooseDemo(account.id)}
                  />
                ))}
              </>
            )}
          </>
        )}
        {sheet === 'leave' && (
          <>
            <Field
              label="Sunday dates, separated by commas"
              placeholder="2027-01-10, 2027-01-17"
              value={leaveDates}
              onChangeText={setLeaveDates}
              autoCapitalize="none"
            />
            <Field
              label="Reason"
              value={reason}
              onChangeText={setReason}
              multiline
              maxLength={1000}
            />
            <Button
              label="Submit leave request"
              busy={busy}
              disabled={!leaveDates.trim() || !reason.trim()}
              onPress={() => void saveLeave()}
            />
          </>
        )}
        {sheet === 'absence' && (
          <>
            <Text style={s.h3}>{children.find((child) => child.id === absenceChild)?.name}</Text>
            {SessionPicker(absenceSessions)}
            <Text style={s.muted}>
              Let the Madrassa know your child will be away for this Sunday.
            </Text>
            <Field
              label="Reason for absence (optional)"
              value={reason}
              onChangeText={setReason}
              multiline
              maxLength={1000}
            />
            <Button
              label="Report absence"
              busy={busy}
              disabled={!session || !absenceSessions.some((value) => value.id === session.id)}
              onPress={() => void reportAbsence()}
            />
          </>
        )}
        {sheet === 'register' && (
          <>
            <Text style={s.muted}>
              {session ? formatDay(session.date) : ''} · {groupsText([selectedGroup])}
            </Text>
            {data.students
              .filter((child) => child.active && child.groupIds.includes(selectedGroup))
              .map((child) => (
                <Card key={child.id}>
                  <Text style={s.h3}>{child.name}</Text>
                  <Chips
                    values={[...attendanceChoices]}
                    value={register[child.id] ?? ''}
                    onChange={(status) =>
                      setRegister((old) => ({
                        ...old,
                        [child.id]: status as Attendance['status'],
                      }))
                    }
                  />
                </Card>
              ))}
            <Text style={s.muted}>
              Only marked pupils are saved. Unmarked pupils remain unrecorded.
            </Text>
            <Button
              label="Save register"
              busy={busy}
              disabled={!Object.keys(register).length || session?.status === 'cancelled'}
              onPress={() => void saveRegister()}
            />
          </>
        )}
        {sheet === 'lesson' && (
          <>
            <Text style={s.muted}>{groupsText([selectedGroup])}</Text>
            <Field
              label="Lesson title"
              value={lessonTitle}
              onChangeText={setLessonTitle}
              maxLength={200}
            />
            <Field
              label="Lesson notes"
              value={lessonContent}
              onChangeText={setLessonContent}
              multiline
              maxLength={10000}
            />
            <Field
              label="Homework"
              value={homework}
              onChangeText={setHomework}
              multiline
              maxLength={5000}
            />
            <Field
              label="Homework due date (YYYY-MM-DD), optional"
              value={dueDate}
              onChangeText={setDueDate}
              autoCapitalize="none"
              maxLength={10}
            />
            <Button
              label="Publish lesson"
              busy={busy}
              disabled={!lessonTitle.trim()}
              onPress={async () => {
                if (dueDate && !isCalendarDate(dueDate)) {
                  setError('Use YYYY-MM-DD for the due date.');
                  return;
                }
                if (
                  await mutate(
                    {
                      type: 'lesson.save',
                      lesson: {
                        id: id(),
                        groupId: selectedGroup,
                        title: lessonTitle.trim(),
                        content: lessonContent,
                        homework,
                        ...(dueDate ? { dueDate } : {}),
                        published: true,
                      },
                    },
                    'Lesson published',
                  )
                )
                  setSheet(null);
              }}
            />
          </>
        )}
        {sheet === 'newThread' && (
          <>
            <Field
              label="Conversation title"
              value={threadTitle}
              onChangeText={setThreadTitle}
              maxLength={180}
              placeholder="A question about Sunday"
            />
            <Text style={s.h3}>Who would you like to contact?</Text>
            {(data.accounts ?? [])
              .filter((account) => account.id !== data.actor.id)
              .map((account) => (
                <Pressable
                  key={account.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{
                    checked: threadParticipants.includes(account.id),
                  }}
                  onPress={() =>
                    setThreadParticipants((previous) =>
                      previous.includes(account.id)
                        ? previous.filter((value) => value !== account.id)
                        : [...previous, account.id],
                    )
                  }
                  style={a.listItem}
                >
                  <View
                    style={[a.checkbox, threadParticipants.includes(account.id) && a.checkboxDone]}
                  >
                    <Text accessible={false} allowFontScaling={false} style={[s.body, s.white]}>
                      {threadParticipants.includes(account.id) ? '✓' : ''}
                    </Text>
                  </View>
                  <View style={s.grow}>
                    <Text style={s.h3}>{account.name}</Text>
                    <Text style={s.muted}>{account.roles.join(' · ')}</Text>
                  </View>
                </Pressable>
              ))}
            <Button
              label="Create conversation"
              busy={busy}
              disabled={!threadTitle.trim() || !threadParticipants.length}
              onPress={() => void createThread()}
            />
          </>
        )}
        {sheet === 'thread' && thread && (
          <>
            {thread.messages.map((message) => (
              <View
                key={message.id}
                style={[a.message, message.authorId === data.actor.id && a.ownMessage]}
              >
                <Text style={s.eyebrow}>
                  {message.authorId === data.actor.id
                    ? 'You'
                    : (data.staff.find((staff) => staff.userId === message.authorId)?.name ??
                      'Madrassa contact')}
                </Text>
                <Text style={s.body}>{message.body}</Text>
                <Text style={s.muted}>
                  {new Date(message.createdAt).toLocaleString('en-GB', {
                    timeZone: 'Europe/London',
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </Text>
              </View>
            ))}
            <Field
              label="Your message"
              value={reply}
              onChangeText={setReply}
              multiline
              maxLength={5000}
            />
            <Button
              label="Send message"
              busy={busy}
              disabled={!reply.trim()}
              onPress={async () => {
                if (
                  await mutate(
                    {
                      type: 'message.send',
                      threadId: thread.id,
                      body: reply.trim(),
                    },
                    'Message sent',
                  )
                )
                  setReply('');
              }}
            />
          </>
        )}
        {sheet === 'cover' && activeCover && (
          <>
            <Badge
              text={
                activeCover.context.target === 'published'
                  ? 'Published programme'
                  : 'Draft programme'
              }
            />
            <Text style={s.muted}>{formatDay(activeCover.context.session.date)}</Text>
            <Text style={s.muted}>
              Only available staff approved for this role and group are listed.{' '}
              {activeCover.context.target === 'published'
                ? 'This updates cover on the published programme.'
                : 'This saves cover to the draft. Publish the programme to share it with staff.'}
            </Text>
            {activeCover.error ? (
              <Text accessibilityRole="alert" style={[s.body, s.danger]}>
                {activeCover.error}
              </Text>
            ) : activeCover.candidates === null ? (
              <ActivityIndicator color={palette.green} />
            ) : !activeCover.candidates.length ? (
              <Empty
                title="No suitable cover available"
                detail="Contact management to resolve the staffing gap."
              />
            ) : (
              activeCover.candidates.map((staff) => (
                <Card key={staff.id}>
                  <Text style={s.h3}>{staff.name}</Text>
                  <Button
                    label={
                      activeCover.context.target === 'published'
                        ? 'Assign cover'
                        : 'Save draft cover'
                    }
                    disabled={busy || !staffingOpen(activeCover.context.session)}
                    onPress={() => void assignCover(staff.id)}
                  />
                </Card>
              ))
            )}
          </>
        )}
      </Sheet>
      {privacyShield && (
        <View style={a.privacyShield}>
          <Text style={[s.h1, s.white]}>AMF Connect</Text>
          <Text style={s.heroMuted}>Your Madrassa community</Text>
        </View>
      )}
    </SafeAreaView>
  );
}

const a = StyleSheet.create({
  header: {
    paddingHorizontal: 20,
    paddingVertical: 15,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: palette.white,
    borderBottomWidth: 1,
    borderBottomColor: palette.line,
  },
  brandBlock: { flexBasis: 180, flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 },
  brand: {
    ...typography.titleLarge,
    color: palette.green,
    flexShrink: 1,
  },
  workspace: {
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 24,
    backgroundColor: '#edf2eb',
    justifyContent: 'center',
    maxWidth: '100%',
    flexShrink: 1,
  },
  workspaceText: {
    ...typography.labelLarge,
    textTransform: 'capitalize',
    color: palette.green,
    flexShrink: 1,
  },
  demo: {
    paddingVertical: 6,
    paddingHorizontal: 20,
    backgroundColor: '#f3e8d0',
    alignItems: 'center',
  },
  demoText: {
    ...typography.labelMedium,
    color: '#74521d',
    textAlign: 'center',
    flexShrink: 1,
  },
  loginMark: {
    minWidth: 70,
    minHeight: 70,
    padding: 16,
    alignSelf: 'flex-start',
    borderRadius: 20,
    backgroundColor: palette.green,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  markText: {
    ...typography.titleLarge,
    color: palette.brass,
  },
  listItem: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: palette.line,
  },
  checkbox: {
    width: 28,
    height: 28,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#aebfaf',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxDone: { backgroundColor: palette.green, borderColor: palette.green },
  timeBlock: {
    minWidth: 72,
    paddingRight: 12,
    paddingVertical: 10,
    borderRightWidth: 3,
    borderRightColor: palette.brass,
  },
  divided: {
    gap: 7,
    borderTopWidth: 1,
    borderTopColor: palette.line,
    paddingTop: 13,
  },
  tabBar: {
    backgroundColor: palette.white,
    borderTopWidth: 1,
    borderTopColor: palette.line,
    paddingHorizontal: 8,
  },
  tabRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch' },
  tab: {
    flexGrow: 1,
    flexBasis: 0,
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 4,
    minHeight: 60,
    gap: 4,
  },
  tabIcon: {
    fontSize: 22,
    lineHeight: 28,
    color: palette.muted,
    fontWeight: '500',
  },
  tabLabel: {
    ...typography.labelMedium,
    color: palette.muted,
    textAlign: 'center',
    flexShrink: 1,
    maxWidth: '100%',
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: palette.red,
    position: 'absolute',
    top: 7,
    right: 16,
  },
  message: {
    backgroundColor: palette.white,
    borderWidth: 1,
    borderColor: palette.line,
    padding: 14,
    borderRadius: 15,
    gap: 5,
    marginRight: 24,
  },
  ownMessage: { backgroundColor: '#e7efdf', marginRight: 0, marginLeft: 24 },
  privacyShield: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 100,
    backgroundColor: palette.green,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
});
