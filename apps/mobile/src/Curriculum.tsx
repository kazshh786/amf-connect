import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Linking, Text, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {
  academicYearForDate,
  AmfClient,
  type Bootstrap,
  type Command,
  type LessonPlan,
  type LessonPlanInput,
  type PlanFile,
  type Role,
} from '../../../packages/contracts/src/index';
import {
  BAND_COURSES,
  CATALOGUE_GAPS,
  MODULES,
  bandForGroup,
  lessonById,
  lessonsForGroup,
  type CurriculumLesson,
} from '../../../packages/curriculum/index';
import { Badge, Button, Card, Chips, Empty, Field, Sheet, styles as s } from './ui';
import { formatDay, londonDate, programmeSessions } from './selectors';
import {
  completedTopics,
  completionDateForPlan,
  MAX_RESOURCE_BYTES,
  planInput,
  resourceMimeType,
  safeResourceName,
  sameResourceContext,
  yearPreview,
  type ResourceContext,
} from './curriculum-helpers';

export interface CurriculumIntent {
  groupId?: string;
  planId?: string;
  date?: string;
  nonce: number;
}
interface Props {
  data: Bootstrap;
  client: AmfClient;
  role: Role;
  busy: boolean;
  privacyShield: boolean;
  intent: CurriculumIntent | null;
  consumeIntent: () => void;
  error: string;
  clearError: () => void;
  mutate: (command: Command, message?: string) => Promise<boolean>;
  refresh: () => Promise<void>;
}
const uid = () => `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'Please try again.';
const bytesLabel = (value: number) =>
  value >= 1024 * 1024
    ? `${(value / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.ceil(value / 1024))} KB`;
function firstSunday(year: string) {
  const today = londonDate();
  const start = academicYearForDate(today) === year ? today : `${year.slice(0, 4)}-09-01`;
  const date = new Date(`${start}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + ((7 - date.getUTCDay()) % 7));
  return date.toISOString().slice(0, 10);
}
function emptyPlan(
  groupId: string,
  year: string,
  lesson?: CurriculumLesson,
  date?: string,
): LessonPlanInput {
  return {
    id: uid(),
    groupId,
    academicYear: year,
    title: lesson?.title ?? '',
    ...(lesson ? { curriculumLessonId: lesson.id } : {}),
    ...(date ? { plannedDate: date } : {}),
    period: 1,
    objectives: '',
    activities: '',
    preparation: '',
    coverNotes: '',
    links: [],
  };
}

export function Curriculum({
  data,
  client,
  role,
  busy,
  privacyShield,
  intent,
  consumeIntent,
  mutate,
  refresh,
  error,
  clearError,
}: Props) {
  const available = useMemo(
    () => new Set([...data.editablePlanGroupIds, ...data.lessonPlans.map((plan) => plan.groupId)]),
    [data],
  );
  const groups = data.groups.filter((group) => available.has(group.id));
  const [groupId, setGroupId] = useState(
    intent?.groupId ?? groups.find((group) => bandForGroup(group.id))?.id ?? groups[0]?.id ?? '',
  );
  const [year, setYear] = useState(academicYearForDate(intent?.date ?? londonDate()));
  const [view, setView] = useState<'plans' | 'catalogue'>('plans');
  const [moduleId, setModuleId] = useState('1');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'planned' | 'taught'>('all');
  const [activeId, setActiveId] = useState('');
  const [editor, setEditor] = useState<{ plan: LessonPlanInput; version?: number } | null>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const [taughtDate, setTaughtDate] = useState(londonDate());
  const [completionNotes, setCompletionNotes] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [builder, setBuilder] = useState(false);
  const [selectedTopics, setSelectedTopics] = useState<string[]>([]);
  const [startDate, setStartDate] = useState(firstSunday(year));
  const [pattern, setPattern] = useState<'1' | '2' | 'both'>('both');
  const [holidays, setHolidays] = useState('');
  const [preview, setPreview] = useState<
    (ReturnType<typeof yearPreview>[number] & { planId: string })[] | null
  >(null);
  const operation = useRef(false);
  const resourceContext = useRef<ResourceContext | null>(null);
  const downloadController = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const cache = useMemo(() => new Directory(Paths.cache, 'amf-lesson-resources'), []);
  const active = data.lessonPlans.find((plan) => plan.id === activeId);
  const canEdit = data.editablePlanGroupIds.includes(groupId);
  const catalogue = lessonsForGroup(groupId);
  const band = bandForGroup(groupId);
  const plans = data.lessonPlans.filter(
    (plan) => plan.groupId === groupId && plan.academicYear === year,
  );
  const completed = completedTopics(data.lessonPlans, groupId, year);
  const plannedTopics = new Set(plans.map((plan) => plan.curriculumLessonId).filter(Boolean));
  const activeTopic = active?.curriculumLessonId
    ? lessonById(active.curriculumLessonId)
    : undefined;
  const currentModule = MODULES.find((module) => module.id === Number(moduleId));
  const latestEditor = editor
    ? data.lessonPlans.find((plan) => plan.id === editor.plan.id)
    : undefined;
  const staleEditor = !!editor?.version && latestEditor?.version !== editor.version;
  const locked = busy || fileBusy;
  resourceContext.current =
    active && role !== 'parent'
      ? { accountId: data.actor.id, role, planId: active.id, version: active.version }
      : null;

  useEffect(() => {
    mounted.current = true;
    try {
      if (cache.exists) cache.delete();
    } catch {
      /* best effort for OS-managed cache */
    }
    return () => {
      mounted.current = false;
      resourceContext.current = null;
      downloadController.current?.abort();
      try {
        if (cache.exists) cache.delete();
      } catch {
        /* OS also evicts cache */
      }
    };
  }, [cache]);
  useEffect(() => {
    if (!intent) return;
    if (intent.groupId && available.has(intent.groupId)) setGroupId(intent.groupId);
    const plan = intent.planId
      ? data.lessonPlans.find((value) => value.id === intent.planId)
      : undefined;
    if (plan) {
      setGroupId(plan.groupId);
      setYear(plan.academicYear);
      setStartDate(firstSunday(plan.academicYear));
      setActiveId(plan.id);
    } else if (intent.date) setYear(academicYearForDate(intent.date));
    setView('plans');
    consumeIntent();
    // A fresh intent is explicit navigation; routine refreshes must not reopen sheets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent?.nonce]);
  useEffect(() => {
    if (available.has(groupId)) return;
    setGroupId(groups[0]?.id ?? '');
    setActiveId('');
    setEditor(null);
    setBuilder(false);
  }, [available, groupId]);
  useEffect(() => {
    setCompletionNotes('');
    setReopenReason('');
    setTaughtDate(active ? completionDateForPlan(active, londonDate()) : '');
  }, [activeId, active?.plannedDate, active?.academicYear]);

  function clearFeedback() {
    setFailure('');
    setMessage('');
    clearError();
  }
  function chooseGroup(value: string) {
    setGroupId(value);
    setActiveId('');
    setEditor(null);
    setSelectedTopics([]);
    setQuery('');
    setModuleId('1');
    clearFeedback();
  }
  function chooseYear(value: string) {
    setYear(value);
    setStartDate(firstSunday(value));
    setActiveId('');
    setSelectedTopics([]);
    setPreview(null);
    setHolidays('');
    clearFeedback();
  }
  async function openLink(url?: string) {
    if (!url) return;
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password)
        throw new Error('This link cannot be opened.');
      await Linking.openURL(url);
    } catch (error) {
      setFailure(errorText(error));
    }
  }
  function openEditor(plan?: LessonPlan, topic?: CurriculumLesson) {
    clearFeedback();
    setActiveId('');
    setEditor(
      plan
        ? { plan: planInput(plan), version: plan.version }
        : { plan: emptyPlan(groupId, year, topic) },
    );
  }
  function edit(patch: Partial<LessonPlanInput>) {
    setEditor((value) => (value ? { ...value, plan: { ...value.plan, ...patch } } : null));
  }
  async function saveEditor() {
    if (!editor || staleEditor || locked) return;
    if (!editor.plan.title.trim()) {
      setFailure('Give this lesson a title.');
      return;
    }
    if (
      await mutate(
        {
          type: 'plan.save',
          plan: editor.plan,
          ...(editor.version ? { expectedVersion: editor.version } : {}),
        },
        'Lesson plan saved',
      )
    ) {
      setActiveId(editor.plan.id);
      setEditor(null);
      clearFeedback();
    }
  }
  async function upload() {
    if (!active?.canEdit || operation.current || busy) return;
    const requested = {
      accountId: data.actor.id,
      role,
      planId: active.id,
      version: active.version,
    };
    operation.current = true;
    setFileBusy(true);
    clearFeedback();
    let pickedFile: File | undefined;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      pickedFile = new File(asset.uri);
      if (!sameResourceContext(requested, resourceContext.current))
        throw new Error('The selected lesson changed. Open it again before adding a file.');
      if (!pickedFile.size || pickedFile.size > MAX_RESOURCE_BYTES)
        throw new Error('Choose a non-empty file no larger than 8 MB.');
      const dataBase64 = await pickedFile.base64();
      const token = await client.token();
      if (!sameResourceContext(requested, resourceContext.current)) return;
      await new AmfClient(client.baseUrl, () => token).uploadPlanFile(
        requested.planId,
        {
          name: safeResourceName(asset.name),
          mimeType: resourceMimeType(asset.name, asset.mimeType),
          dataBase64,
        },
        requested.version,
      );
      if (!sameResourceContext(requested, resourceContext.current)) return;
      await refresh();
      if (mounted.current) setMessage('Resource added to the lesson.');
    } catch (error) {
      if (mounted.current) {
        setFailure(errorText(error));
        await refresh();
      }
    } finally {
      try {
        if (pickedFile?.exists && pickedFile.uri.startsWith(Paths.cache.uri)) pickedFile.delete();
      } catch {
        /* OS-managed picker copy */
      }
      operation.current = false;
      if (mounted.current) setFileBusy(false);
    }
  }
  async function download(file: PlanFile) {
    if (!active || operation.current || busy) return;
    const requested = {
      accountId: data.actor.id,
      role,
      planId: active.id,
      version: active.version,
    };
    operation.current = true;
    setFileBusy(true);
    clearFeedback();
    const controller = new AbortController();
    downloadController.current = controller;
    const timeout = setTimeout(() => controller.abort(), 30000);
    let destination: File | undefined;
    try {
      const token = await client.token();
      if (!sameResourceContext(requested, resourceContext.current)) return;
      cache.create({ idempotent: true });
      destination = new File(cache, `${uid()}-${safeResourceName(file.name)}`);
      const downloaded = await File.downloadFileAsync(
        `${client.baseUrl}/v1/lesson-plans/${encodeURIComponent(requested.planId)}/files/${encodeURIComponent(file.id)}`,
        destination,
        { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: controller.signal },
      );
      if (
        !sameResourceContext(requested, resourceContext.current) ||
        AppState.currentState !== 'active'
      ) {
        if (downloaded.exists) downloaded.delete();
        return;
      }
      if (downloaded.size !== file.size || downloaded.size > MAX_RESOURCE_BYTES)
        throw new Error('The resource download was incomplete. Try again.');
      if (!(await Sharing.isAvailableAsync()))
        throw new Error(
          'Opening files is not available on this device. Use the web portal to download this resource.',
        );
      if (
        !sameResourceContext(requested, resourceContext.current) ||
        AppState.currentState !== 'active'
      ) {
        downloaded.delete();
        return;
      }
      await Sharing.shareAsync(downloaded.uri, { mimeType: file.mimeType, dialogTitle: file.name });
      // The receiver may read after the share sheet closes. Keep this private
      // cache copy until leaving Curriculum; never put it in a public directory.
    } catch (error) {
      try {
        if (destination?.exists) destination.delete();
      } catch {
        /* cleanup best effort */
      }
      if (mounted.current)
        setFailure(
          controller.signal.aborted ? 'The download timed out. Try again.' : errorText(error),
        );
    } finally {
      clearTimeout(timeout);
      downloadController.current = null;
      operation.current = false;
      if (mounted.current) setFileBusy(false);
    }
  }
  function removeFile(file: PlanFile) {
    if (!active?.canEdit || locked) return;
    const requested = {
      accountId: data.actor.id,
      role,
      planId: active.id,
      version: active.version,
    };
    Alert.alert('Remove resource?', file.name, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            if (!sameResourceContext(requested, resourceContext.current) || operation.current)
              return;
            operation.current = true;
            setFileBusy(true);
            clearFeedback();
            try {
              const token = await client.token();
              if (!sameResourceContext(requested, resourceContext.current)) return;
              await new AmfClient(client.baseUrl, () => token).removePlanFile(
                requested.planId,
                file.id,
                requested.version,
              );
              if (!sameResourceContext(requested, resourceContext.current)) return;
              await refresh();
              if (mounted.current) setMessage('Resource removed.');
            } catch (error) {
              if (mounted.current) setFailure(errorText(error));
              await refresh();
            } finally {
              operation.current = false;
              if (mounted.current) setFileBusy(false);
            }
          })();
        },
      },
    ]);
  }
  function previewYear() {
    clearFeedback();
    try {
      setPreview(
        yearPreview({
          academicYear: year,
          firstSunday: startDate,
          periods: pattern === 'both' ? [1, 2] : [Number(pattern)],
          excludedDates: holidays.split(/[\s,]+/).filter(Boolean),
          lessonIds: catalogue
            .filter((topic) => selectedTopics.includes(topic.id))
            .map((topic) => topic.id),
        }).map((row) => ({ ...row, planId: uid() })),
      );
    } catch (error) {
      setFailure(errorText(error));
    }
  }
  async function saveYear() {
    if (!preview || locked || !canEdit) return;
    if (preview.every((row) => data.lessonPlans.some((plan) => plan.id === row.planId))) {
      setBuilder(false);
      setPreview(null);
      setSelectedTopics([]);
      setView('plans');
      clearFeedback();
      setMessage('These lesson plans have already been saved.');
      return;
    }
    const entries = preview.map((row) => ({
      plan: {
        ...emptyPlan(groupId, year, lessonById(row.lessonId), row.date),
        id: row.planId,
        period: row.period,
      },
    }));
    if (
      await mutate(
        { type: 'plan.bulkSave', plans: entries },
        `${entries.length} lesson plans created`,
      )
    ) {
      setBuilder(false);
      setPreview(null);
      setSelectedTopics([]);
      setView('plans');
      clearFeedback();
    }
  }
  const feedback = (
    <>
      {!!(failure || error) && (
        <View style={s.notice}>
          <Text accessibilityRole="alert" style={[s.body, s.danger]}>
            {failure || error}
          </Text>
        </View>
      )}
      {!!message && (
        <Text accessibilityLiveRegion="polite" style={s.muted}>
          {message}
        </Text>
      )}
    </>
  );
  function resourceLinks(topic: CurriculumLesson) {
    return (
      <View style={s.stack}>
        {!!topic.moduleUrl && (
          <Button
            label={`Open Band ${topic.band} · Module ${topic.moduleNumber}`}
            secondary
            onPress={() => {
              void openLink(topic.moduleUrl);
            }}
          />
        )}
        {!!topic.lessonUrl && (
          <Button
            label="Open topic / lesson"
            secondary
            onPress={() => {
              void openLink(topic.lessonUrl);
            }}
          />
        )}
        {!!topic.resourceUrl && (
          <Button
            label="Open teaching resource"
            secondary
            onPress={() => {
              void openLink(topic.resourceUrl);
            }}
          />
        )}
        {!topic.lessonUrl && (
          <Text style={s.muted}>
            A unique lesson link could not be confirmed. Use the module page to find this topic.
          </Text>
        )}
        {!topic.resourceUrl && (
          <Text style={s.muted}>Choose the correct resource variant on the module page.</Text>
        )}
      </View>
    );
  }
  if (role === 'parent') return null;
  if (!groups.length)
    return (
      <Empty
        title="Your curriculum will appear here"
        detail="The Madrassa administrator can assign your teaching classes. Cover plans appear when you have an assigned duty."
      />
    );
  const filteredPlans = plans
    .filter(
      (plan) =>
        (filter === 'all' || plan.status === filter) &&
        `${plan.title} ${lessonById(plan.curriculumLessonId ?? '')?.code ?? ''}`
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort(
      (a, b) =>
        (a.plannedDate ?? '9999').localeCompare(b.plannedDate ?? '9999') ||
        a.period - b.period ||
        a.title.localeCompare(b.title),
    );
  return (
    <>
      <Text style={s.h1}>Curriculum & planning</Text>
      <Text style={s.muted}>
        Plan the year, prepare each Sunday and keep the next teacher informed.
      </Text>
      {feedback}
      <Text style={s.label}>Class</Text>
      <Chips
        values={groups.map((group) => ({
          value: group.id,
          label: `${group.name}${bandForGroup(group.id) ? '' : ` · ${data.subjects.find((subject) => subject.id === group.subjectId)?.name ?? ''}`}`,
        }))}
        value={groupId}
        onChange={chooseGroup}
      />
      <Text style={s.label}>Academic year · September to August</Text>
      <Chips
        values={[
          ...new Set([
            year,
            ...data.lessonPlans.map((plan) => plan.academicYear),
            ...[-1, 0, 1].map((offset) => {
              const first = Number(academicYearForDate(londonDate()).slice(0, 4)) + offset;
              return `${first}-${first + 1}`;
            }),
          ]),
        ]
          .sort()
          .map((value) => ({ value, label: value.replace('-', '–') }))}
        value={year}
        onChange={chooseYear}
      />
      <View style={s.hero}>
        <Text style={[s.eyebrow, s.heroMuted]}>
          {groups.find((group) => group.id === groupId)?.name} · {year}
        </Text>
        <Text style={[s.h1, s.white]}>{completed.size} topics taught</Text>
        <Text style={s.heroMuted}>
          {catalogue.length ? `${catalogue.length} supplied topics · ` : ''}
          {plans.filter((plan) => plan.status === 'planned').length} plans awaiting teaching
        </Text>
        <Text style={s.heroMuted}>
          {canEdit
            ? 'Progress belongs to this class and academic year.'
            : 'Showing the lesson plans for your assigned cover duties.'}
        </Text>
      </View>
      <Chips
        values={[
          { value: 'plans', label: 'Class plans' },
          ...(band ? [{ value: 'catalogue' as const, label: `Band ${band} catalogue` }] : []),
        ]}
        value={view}
        onChange={setView}
      />
      {canEdit && (
        <View style={s.stack}>
          <Button label="New lesson plan" onPress={() => openEditor()} disabled={locked} />
          {!!catalogue.length && (
            <Button
              label="Build the year’s plan"
              secondary
              disabled={locked}
              onPress={() => {
                setBuilder(true);
                setPreview(null);
                clearFeedback();
              }}
            />
          )}
        </View>
      )}
      <Field
        label={view === 'plans' ? 'Search class plans' : 'Search this module'}
        value={query}
        onChangeText={setQuery}
        placeholder="Lesson title or code"
      />
      {view === 'plans' ? (
        <>
          <Chips
            values={[
              { value: 'all', label: 'All plans' },
              { value: 'planned', label: 'Planned' },
              { value: 'taught', label: 'Taught' },
            ]}
            value={filter}
            onChange={setFilter}
          />
          {filteredPlans.map((plan) => (
            <Card key={plan.id}>
              <View style={s.between}>
                <Badge text={plan.status} />
                <Text style={s.muted}>
                  {plan.plannedDate
                    ? `${formatDay(plan.plannedDate)} · Period ${plan.period}`
                    : 'To be scheduled'}
                </Text>
              </View>
              {!!plan.curriculumLessonId && (
                <Text style={s.eyebrow}>{lessonById(plan.curriculumLessonId)?.code}</Text>
              )}
              <Text style={s.h2}>{plan.title}</Text>
              {!!plan.objectives && (
                <Text style={s.body} numberOfLines={3}>
                  {plan.objectives}
                </Text>
              )}
              <Text style={s.muted}>
                {plan.files.length} files · {plan.links.length} links
                {plan.taughtDate ? ` · Taught ${formatDay(plan.taughtDate)}` : ''}
              </Text>
              <Button
                label="Open lesson plan"
                secondary
                onPress={() => {
                  clearFeedback();
                  setActiveId(plan.id);
                }}
              />
            </Card>
          ))}
          {!filteredPlans.length && (
            <Empty
              title="No lesson plans here yet"
              detail={
                canEdit
                  ? 'Choose a topic from the catalogue, create your own lesson or use the year planner.'
                  : 'Plans for your assigned cover duties will appear here.'
              }
            />
          )}
        </>
      ) : (
        <>
          <Chips
            values={MODULES.map((module) => ({
              value: String(module.id),
              label: `Module ${module.id}`,
            }))}
            value={moduleId}
            onChange={(value) => {
              setModuleId(value);
              setQuery('');
            }}
          />
          <Card>
            <Text style={s.h2}>{currentModule?.title}</Text>
            <Text style={s.body}>{currentModule?.description}</Text>
            {band && (
              <Button
                label={`Open Band ${band} module on Tarbiyah`}
                secondary
                onPress={() => {
                  void openLink(BAND_COURSES[band][Number(moduleId)]);
                }}
              />
            )}
            <Text style={s.muted}>
              {
                catalogue.filter(
                  (topic) => topic.moduleNumber === Number(moduleId) && completed.has(topic.id),
                ).length
              }{' '}
              / {catalogue.filter((topic) => topic.moduleNumber === Number(moduleId)).length}{' '}
              supplied topics taught. Tarbiyah may ask you to sign in.
            </Text>
          </Card>
          {CATALOGUE_GAPS.filter(
            (gap) => gap.band === band && gap.moduleNumber === Number(moduleId),
          ).map((gap, index) => (
            <Text key={index} style={s.muted}>
              {gap.message}
            </Text>
          ))}
          {catalogue
            .filter(
              (topic) =>
                topic.moduleNumber === Number(moduleId) &&
                `${topic.code} ${topic.title}`.toLowerCase().includes(query.toLowerCase()),
            )
            .map((topic) => (
              <Card key={topic.id}>
                <View style={s.between}>
                  <Text style={s.eyebrow}>
                    {topic.code}
                    {topic.variant ? ` · ${topic.variant}` : ''}
                  </Text>
                  <Badge
                    text={
                      completed.has(topic.id)
                        ? 'Taught'
                        : plannedTopics.has(topic.id)
                          ? 'Planned'
                          : 'Not planned'
                    }
                  />
                </View>
                <Text style={s.h3}>{topic.title}</Text>
                {canEdit && (
                  <Button
                    label={
                      plannedTopics.has(topic.id) ? 'Plan a repeat / revision' : 'Plan this topic'
                    }
                    onPress={() => openEditor(undefined, topic)}
                  />
                )}
                {resourceLinks(topic)}
              </Card>
            ))}
        </>
      )}
      <Sheet
        title="Lesson plan"
        visible={!!active && !editor && !privacyShield}
        close={() => {
          if (!locked) setActiveId('');
        }}
      >
        {active && (
          <>
            {feedback}
            <Badge text={active.status} />
            <Text style={s.h1}>{active.title}</Text>
            <Text style={s.muted}>
              {data.groups.find((group) => group.id === active.groupId)?.name} ·{' '}
              {active.academicYear} ·{' '}
              {active.plannedDate
                ? `${formatDay(active.plannedDate)} · Period ${active.period}`
                : 'To be scheduled'}
            </Text>
            {active.canEdit && (
              <Button
                label="Edit lesson plan"
                disabled={locked}
                secondary
                onPress={() => openEditor(active)}
              />
            )}
            {(
              [
                ['Objectives', active.objectives],
                ['Teaching activities', active.activities],
                ['Preparation', active.preparation],
                ['Cover teacher notes', active.coverNotes],
              ] as const
            ).map(([label, value]) => (
              <Card key={label}>
                <Text style={s.h3}>{label}</Text>
                <Text style={s.body}>{value || 'No notes added yet.'}</Text>
              </Card>
            ))}
            {activeTopic && (
              <Card>
                <Text style={s.h2}>Tarbiyah resources</Text>
                {resourceLinks(activeTopic)}
              </Card>
            )}
            <Text style={s.h2}>Class resources</Text>
            {active.links.map((link) => (
              <Button
                key={link.id}
                label={link.title}
                secondary
                onPress={() => {
                  void openLink(link.url);
                }}
              />
            ))}
            {active.files.map((file) => (
              <Card key={file.id}>
                <Text style={s.h3}>{file.name}</Text>
                <Text style={s.muted}>{bytesLabel(file.size)}</Text>
                <Button
                  label="Open / save file"
                  busy={fileBusy}
                  onPress={() => {
                    void download(file);
                  }}
                />
                {active.canEdit && (
                  <Button
                    label="Remove file"
                    secondary
                    disabled={locked}
                    onPress={() => removeFile(file)}
                  />
                )}
              </Card>
            ))}
            {!active.links.length && !active.files.length && (
              <Text style={s.muted}>No additional files or links have been added.</Text>
            )}
            {active.canEdit && (
              <>
                <Button
                  label="Upload resource"
                  secondary
                  busy={fileBusy}
                  disabled={busy}
                  onPress={() => {
                    void upload();
                  }}
                />
                <Text style={s.muted}>
                  PDF, documents, slides, spreadsheets, images, text or CSV. Up to 8 MB per file;
                  use links for videos and larger resources.
                </Text>
              </>
            )}
            {active.status === 'planned' && active.canComplete && (
              <Card>
                <Text style={s.h2}>Mark this lesson taught</Text>
                <Text style={s.muted}>
                  {active.plannedDate && active.plannedDate > londonDate()
                    ? 'This lesson is scheduled for a future Sunday. Record completion after teaching it; reschedule first if the date changes.'
                    : 'Record the actual teaching date within this academic year.'}
                </Text>
                <Field
                  label="Actual teaching date · YYYY-MM-DD"
                  value={taughtDate}
                  onChangeText={setTaughtDate}
                  autoCapitalize="none"
                />
                <Field
                  label="What was covered / follow-up for the next teacher"
                  value={completionNotes}
                  onChangeText={setCompletionNotes}
                  multiline
                  maxLength={4000}
                />
                <Button
                  label="Mark as taught"
                  disabled={
                    locked ||
                    !taughtDate ||
                    (!!active.plannedDate && active.plannedDate > londonDate())
                  }
                  onPress={() => {
                    void mutate(
                      {
                        type: 'plan.complete',
                        planId: active.id,
                        expectedVersion: active.version,
                        taughtDate,
                        notes: completionNotes,
                      },
                      'Lesson marked as taught',
                    );
                  }}
                />
              </Card>
            )}
            {active.status === 'taught' && (
              <Card>
                <Text style={s.h2}>Teaching record</Text>
                <Text style={s.body}>{active.taughtDate ? formatDay(active.taughtDate) : ''}</Text>
                <Text style={s.body}>
                  {active.completionNotes || 'No additional completion notes.'}
                </Text>
                {active.canEdit && (
                  <>
                    <Field
                      label="Reason for reopening"
                      value={reopenReason}
                      onChangeText={setReopenReason}
                      maxLength={1000}
                    />
                    <Button
                      label="Reopen lesson"
                      secondary
                      disabled={locked || !reopenReason.trim()}
                      onPress={() => {
                        void mutate(
                          {
                            type: 'plan.reopen',
                            planId: active.id,
                            expectedVersion: active.version,
                            reason: reopenReason,
                          },
                          'Lesson reopened',
                        );
                      }}
                    />
                  </>
                )}
              </Card>
            )}
            {active.status === 'planned' && active.canEdit && (
              <Button
                label="Delete lesson plan"
                secondary
                disabled={locked}
                onPress={() => {
                  const requested = {
                    accountId: data.actor.id,
                    role,
                    planId: active.id,
                    version: active.version,
                  };
                  Alert.alert(
                    'Delete lesson plan?',
                    'This also removes its uploaded resources. Other classes and topics are unaffected.',
                    [
                      { text: 'Keep plan', style: 'cancel' },
                      {
                        text: 'Delete',
                        style: 'destructive',
                        onPress: () => {
                          if (!sameResourceContext(requested, resourceContext.current)) return;
                          void mutate(
                            {
                              type: 'plan.delete',
                              planId: requested.planId,
                              expectedVersion: requested.version,
                            },
                            'Lesson plan deleted',
                          ).then((saved) => {
                            if (saved && mounted.current) setActiveId('');
                          });
                        },
                      },
                    ],
                  );
                }}
              />
            )}
            <Text style={s.h2}>Plan history</Text>
            {active.history
              .slice()
              .reverse()
              .map((entry) => (
                <View key={entry.id} style={s.stack}>
                  <Text style={s.h3}>{entry.action.replaceAll('_', ' ')}</Text>
                  <Text style={s.muted}>
                    {new Date(entry.at).toLocaleString('en-GB', { timeZone: 'Europe/London' })}
                  </Text>
                  <Text style={s.body}>{entry.note}</Text>
                </View>
              ))}
          </>
        )}
      </Sheet>
      <Sheet
        title={editor?.version ? 'Edit lesson' : 'New lesson'}
        visible={!!editor && !privacyShield}
        close={() => {
          if (!locked) {
            setEditor(null);
            clearFeedback();
          }
        }}
      >
        {editor && (
          <>
            {feedback}
            <Text style={s.muted}>
              {groups.find((group) => group.id === editor.plan.groupId)?.name} ·{' '}
              {editor.plan.academicYear}
            </Text>
            {staleEditor && (
              <View style={s.notice}>
                <Text style={s.body}>
                  This plan has changed since you opened it. Reload the latest version before
                  editing.
                </Text>
                {latestEditor && (
                  <Button
                    label="Reload plan"
                    secondary
                    onPress={() =>
                      setEditor({ plan: planInput(latestEditor), version: latestEditor.version })
                    }
                  />
                )}
              </View>
            )}
            {!!editor.plan.curriculumLessonId && (
              <Text style={s.eyebrow}>
                {lessonById(editor.plan.curriculumLessonId)?.code} · Tarbiyah topic
              </Text>
            )}
            <Field
              label="Lesson title"
              value={editor.plan.title}
              onChangeText={(title) => edit({ title })}
              maxLength={180}
            />
            <Field
              label="Planned Sunday · YYYY-MM-DD · optional"
              value={editor.plan.plannedDate ?? ''}
              editable={latestEditor?.status !== 'taught'}
              onChangeText={(value) =>
                edit({ plannedDate: value || undefined, sessionId: undefined, itemId: undefined })
              }
              placeholder="Leave blank for the year’s topic backlog"
            />
            <Text style={s.label}>Teaching period for this class</Text>
            <Chips
              values={Array.from({ length: 8 }, (_, index) => ({
                value: String(index + 1),
                label: String(index + 1),
              }))}
              value={String(editor.plan.period)}
              onChange={(value) => {
                if (latestEditor?.status !== 'taught')
                  edit({ period: Number(value), sessionId: undefined, itemId: undefined });
              }}
            />
            <Text style={s.muted}>
              Period 1 is this class’s first lesson that Sunday; period 2 is its second. For a
              special programme you can bind the plan to a specific activity below.
            </Text>
            {!!editor.plan.plannedDate && (
              <>
                {!!editor.plan.sessionId &&
                  !programmeSessions(data, role).some(
                    (session) =>
                      session.id === editor.plan.sessionId &&
                      session.items.some((item) => item.id === editor.plan.itemId),
                  ) && (
                    <Text style={s.muted}>
                      This plan is linked to an activity whose timetable is not available in your
                      view. You can update its notes or choose a teaching period to schedule it
                      independently.
                    </Text>
                  )}
                <Chips
                  values={[
                    { value: '', label: 'Use teaching period' },
                    ...programmeSessions(data, role)
                      .filter(
                        (session) =>
                          session.date === editor.plan.plannedDate &&
                          session.status !== 'cancelled',
                      )
                      .flatMap((session) =>
                        session.items
                          .filter((item) => item.groupIds.includes(editor.plan.groupId))
                          .map((item) => ({
                            value: `${session.id}|${item.id}`,
                            label: `${item.start} · ${item.title}`,
                          })),
                      ),
                  ]}
                  value={
                    editor.plan.sessionId ? `${editor.plan.sessionId}|${editor.plan.itemId}` : ''
                  }
                  onChange={(value) => {
                    if (latestEditor?.status !== 'taught') {
                      const [sessionId, itemId] = value.split('|');
                      edit({ sessionId: sessionId || undefined, itemId: itemId || undefined });
                    }
                  }}
                />
              </>
            )}
            <Field
              label="Objectives"
              multiline
              value={editor.plan.objectives}
              onChangeText={(objectives) => edit({ objectives })}
              maxLength={6000}
            />
            <Field
              label="Teaching activities"
              multiline
              value={editor.plan.activities}
              onChangeText={(activities) => edit({ activities })}
              maxLength={16000}
            />
            <Field
              label="Preparation and materials"
              multiline
              value={editor.plan.preparation}
              onChangeText={(preparation) => edit({ preparation })}
              maxLength={6000}
            />
            <Field
              label="Cover teacher notes"
              multiline
              value={editor.plan.coverNotes}
              onChangeText={(coverNotes) => edit({ coverNotes })}
              maxLength={8000}
            />
            <Text style={s.h2}>Links</Text>
            {editor.plan.links.map((link, index) => (
              <Card key={link.id}>
                <Field
                  label={`Link ${index + 1} title`}
                  value={link.title}
                  maxLength={180}
                  onChangeText={(title) =>
                    edit({
                      links: editor.plan.links.map((item) =>
                        item.id === link.id ? { ...item, title } : item,
                      ),
                    })
                  }
                />
                <Field
                  label={`Link ${index + 1} address`}
                  value={link.url}
                  autoCapitalize="none"
                  keyboardType="url"
                  maxLength={2048}
                  placeholder="https://"
                  onChangeText={(url) =>
                    edit({
                      links: editor.plan.links.map((item) =>
                        item.id === link.id ? { ...item, url } : item,
                      ),
                    })
                  }
                />
                <Button
                  label="Remove link"
                  secondary
                  onPress={() =>
                    edit({ links: editor.plan.links.filter((item) => item.id !== link.id) })
                  }
                />
              </Card>
            ))}
            <Button
              label="Add a link"
              secondary
              disabled={editor.plan.links.length >= 20}
              onPress={() =>
                edit({ links: [...editor.plan.links, { id: uid(), title: '', url: '' }] })
              }
            />
            <Text style={s.muted}>
              Save the plan to upload files. Teaching notes and attachments are available to
              authorised staff.
            </Text>
            <Button
              label="Save lesson plan"
              busy={busy}
              disabled={locked || staleEditor}
              onPress={() => {
                void saveEditor();
              }}
            />
            {latestEditor?.status === 'taught' && (
              <Text style={s.muted}>
                Reopen the lesson from its teaching record before changing the schedule or topic.
              </Text>
            )}
          </>
        )}
      </Sheet>
      <Sheet
        title="Build the year’s plan"
        visible={builder && !privacyShield}
        close={() => {
          if (!locked) {
            setBuilder(false);
            clearFeedback();
          }
        }}
      >
        {feedback}
        <Text style={s.h2}>
          {groups.find((group) => group.id === groupId)?.name} · {year}
        </Text>
        {preview ? (
          <>
            <Text style={s.body}>
              Review {preview.length} new plans before saving. Existing plans stay in place; these
              dates do not publish or create a Sunday programme.
            </Text>
            {preview.map((row) => (
              <Card key={row.lessonId}>
                <Text style={s.eyebrow}>
                  {formatDay(row.date)} · Period {row.period}
                </Text>
                <Text style={s.h3}>{lessonById(row.lessonId)?.title}</Text>
                {plans.some(
                  (plan) => plan.plannedDate === row.date && plan.period === row.period,
                ) && <Text style={s.muted}>This period already has another topic planned.</Text>}
              </Card>
            ))}
            <Button
              label={`Create ${preview.length} lesson plans`}
              busy={busy}
              disabled={locked}
              onPress={() => {
                void saveYear();
              }}
            />
            <Button
              label="Adjust selection"
              secondary
              disabled={locked}
              onPress={() => setPreview(null)}
            />
          </>
        ) : (
          <>
            <Field
              label="First Sunday · YYYY-MM-DD"
              value={startDate}
              onChangeText={setStartDate}
            />
            <Text style={s.label}>Weekly teaching pattern</Text>
            <Chips
              values={[
                { value: 'both', label: 'Periods 1 & 2' },
                { value: '1', label: 'Period 1 only' },
                { value: '2', label: 'Period 2 only' },
              ]}
              value={pattern}
              onChange={setPattern}
            />
            <Field
              label="Sundays to skip · YYYY-MM-DD, separated by commas"
              value={holidays}
              onChangeText={setHolidays}
              multiline
              placeholder="Holidays, jashans or weeks with a different programme"
            />
            <Text style={s.body}>
              Choose topics in catalogue order. Boys’ and girls’ variants are separate choices. You
              can adjust dates and activities after creating the plans.
            </Text>
            <Text style={s.h3}>{selectedTopics.length} topics selected</Text>
            <Button
              label="Select topics without an existing plan"
              secondary
              onPress={() =>
                setSelectedTopics(
                  catalogue
                    .filter((topic) => !plannedTopics.has(topic.id))
                    .map((topic) => topic.id),
                )
              }
            />
            <Button label="Clear selection" secondary onPress={() => setSelectedTopics([])} />
            {MODULES.map((module) => (
              <Card key={module.id}>
                <Text style={s.h3}>
                  {module.id}. {module.title}
                </Text>
                {catalogue
                  .filter((topic) => topic.moduleNumber === module.id)
                  .map((topic) => (
                    <Button
                      key={topic.id}
                      label={`${selectedTopics.includes(topic.id) ? '✓ ' : ''}${topic.code}${topic.variant ? ` · ${topic.variant}` : ''} · ${topic.title}${plannedTopics.has(topic.id) ? ' · already planned' : ''}`}
                      secondary={!selectedTopics.includes(topic.id)}
                      onPress={() =>
                        setSelectedTopics((values) =>
                          values.includes(topic.id)
                            ? values.filter((value) => value !== topic.id)
                            : [...values, topic.id],
                        )
                      }
                    />
                  ))}
              </Card>
            ))}
            <Button
              label="Preview dates and topics"
              disabled={!selectedTopics.length}
              onPress={previewYear}
            />
          </>
        )}
      </Sheet>
    </>
  );
}
