import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type {
  LessonPlan,
  LessonPlanCommand,
  LessonPlanInput,
  PlanHistory,
  PlanFile,
} from '../../../packages/contracts/src/index.js';
import { academicYearForDate, planMatchesActivity } from '../../../packages/contracts/src/index.js';
import { LESSONS } from '../../../packages/curriculum/index.js';
import type { Account, State, StoredLessonPlan } from './types.js';
import { ensure, now } from './types.js';
import type { Store } from './store.js';
import {
  DEFAULT_PLAN_FILE_QUOTA,
  MAX_PLAN_FILE_BYTES,
  MAX_PLAN_FILE_QUOTA,
  planUploadSchema,
  removePlanFileSchema,
} from './plan-validation.js';

const administrator = (account: Account) =>
  account.active && account.roles.includes('admin') && account.allClasses;
const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
export function editablePlanGroups(state: State, account: Account): string[] {
  if (!account.active) return [];
  return state.groups
    .filter(
      (group) =>
        administrator(account) ||
        (account.roles.includes('teacher') && account.groupIds.includes(group.id)),
    )
    .map((group) => group.id);
}
export function canEditLessonPlan(
  state: State,
  account: Account,
  plan: Pick<LessonPlanInput, 'groupId'>,
): boolean {
  return editablePlanGroups(state, account).includes(plan.groupId);
}
export function hasAssignedPlanDuty(
  state: State,
  account: Account,
  plan: LessonPlanInput,
): boolean {
  if (!account.active || !account.roles.includes('teacher')) return false;
  const staffIds = new Set(
    state.staff
      .filter((staff) => staff.userId === account.id && staff.active)
      .map((staff) => staff.id),
  );
  if (!staffIds.size) return false;
  return state.publishedSessions.some(
    (session) =>
      ['published', 'completed'].includes(session.status) &&
      session.items.some(
        (item) =>
          planMatchesActivity(plan, session, item, false) &&
          item.slots.some(
            (slot) =>
              slot.groupId === plan.groupId &&
              !!slot.staffId &&
              staffIds.has(slot.staffId) &&
              slot.role === 'teacher',
          ),
      ),
  );
}
export function canReadLessonPlan(state: State, account: Account, plan: LessonPlanInput): boolean {
  return canEditLessonPlan(state, account, plan) || hasAssignedPlanDuty(state, account, plan);
}
export const canCompleteLessonPlan = canReadLessonPlan;
export function visibleLessonPlans(state: State, account: Account): LessonPlan[] {
  return state.lessonPlans
    .filter((plan) => canReadLessonPlan(state, account, plan))
    .map((plan) => ({
      ...plan,
      canEdit: canEditLessonPlan(state, account, plan),
      canComplete: canCompleteLessonPlan(state, account, plan),
    }));
}
function version(plan: StoredLessonPlan, expected: number | undefined) {
  ensure(plan.version === expected, 409, 'This lesson plan changed. Refresh before saving again.');
}
function audit(state: State, account: Account, action: string, entityId: string) {
  state.audit.push({ id: randomUUID(), actorId: account.id, action, entityId, createdAt: now() });
}
function history(
  plan: StoredLessonPlan,
  account: Account,
  action: PlanHistory['action'],
  note: string,
) {
  ensure(
    plan.history.length < 500,
    409,
    'This plan has reached its history limit. Create a new plan to continue.',
  );
  plan.history.push({
    id: randomUUID(),
    actorId: account.id,
    action,
    at: now(),
    note,
    groupId: plan.groupId,
    title: plan.title,
    ...(plan.curriculumLessonId ? { curriculumLessonId: plan.curriculumLessonId } : {}),
    ...(plan.plannedDate ? { plannedDate: plan.plannedDate } : {}),
    ...(plan.taughtDate ? { taughtDate: plan.taughtDate } : {}),
  });
}
function touch(plan: StoredLessonPlan, account: Account) {
  plan.version++;
  plan.updatedAt = now();
  plan.updatedBy = account.id;
}
function lookup(state: State, planId: string): StoredLessonPlan {
  const plan = state.lessonPlans.find((value) => value.id === planId);
  ensure(plan, 404, 'The lesson plan was not found.');
  return plan;
}
function validatePlan(
  state: State,
  account: Account,
  incoming: LessonPlanInput,
  existing?: StoredLessonPlan,
) {
  const group = state.groups.find((value) => value.id === incoming.groupId);
  ensure(group, 422, 'Choose an existing class.');
  ensure(
    canEditLessonPlan(state, account, incoming),
    403,
    'You can plan lessons only for your assigned classes.',
  );
  ensure(
    Boolean(incoming.sessionId) === Boolean(incoming.itemId),
    422,
    'Choose both a Sunday and its activity, or leave both unbound.',
  );
  if (incoming.plannedDate) {
    ensure(
      academicYearForDate(incoming.plannedDate) === incoming.academicYear,
      422,
      'The planned date must be within the selected September–August academic year.',
    );
    ensure(
      new Date(incoming.plannedDate + 'T12:00:00Z').getUTCDay() === 0,
      422,
      'Choose a Sunday for the planned lesson.',
    );
  }
  if (incoming.sessionId) {
    ensure(incoming.plannedDate, 422, 'A bound activity needs its Sunday date.');
    const published = state.publishedSessions.find((value) => value.id === incoming.sessionId);
    // An authorised class teacher may prepare content for an administrator's
    // existing draft binding, but cannot use that permission to choose or move
    // a draft target. The current working activity must still exist and be open.
    const preservesBinding =
      existing &&
      (['groupId', 'plannedDate', 'sessionId', 'itemId', 'period'] as const).every(
        (key) => existing[key] === incoming[key],
      );
    const working =
      administrator(account) || preservesBinding
        ? state.sessions.find((value) => value.id === incoming.sessionId)
        : undefined;
    ensure(
      [published, working].some(
        (session) =>
          session &&
          session.status !== 'cancelled' &&
          session.date === incoming.plannedDate &&
          session.items.some(
            (item) => item.id === incoming.itemId && item.groupIds.includes(incoming.groupId),
          ),
      ),
      422,
      'The selected activity is not available for this class and date.',
    );
  }
  if (incoming.curriculumLessonId) {
    const lesson = LESSONS.find((value) => value.id === incoming.curriculumLessonId);
    ensure(lesson, 422, 'Choose a lesson from the supplied curriculum catalogue.');
    const band = group.name.match(/^([A-F])\d+$/)?.[1];
    ensure(
      group.subjectId === 'islamic-studies' && lesson.band === band,
      422,
      'This curriculum lesson belongs to a different band or subject.',
    );
  }
}
function savePlan(
  state: State,
  account: Account,
  incoming: LessonPlanInput,
  expectedVersion?: number,
) {
  const old = state.lessonPlans.find((value) => value.id === incoming.id);
  if (old) {
    ensure(canEditLessonPlan(state, account, old), 403, 'You cannot edit this class lesson plan.');
    version(old, expectedVersion);
    if (old.status === 'taught') {
      ensure(
        [
          'groupId',
          'academicYear',
          'curriculumLessonId',
          'plannedDate',
          'period',
          'sessionId',
          'itemId',
        ].every(
          (key) => old[key as keyof LessonPlanInput] === incoming[key as keyof LessonPlanInput],
        ),
        409,
        'Reopen the completed lesson before changing its class, topic or schedule.',
      );
    }
  } else {
    ensure(
      expectedVersion === undefined || expectedVersion === 0,
      409,
      'The original lesson plan was not found.',
    );
    ensure(
      state.lessonPlans.length < 10000,
      422,
      'The lesson-plan library has reached its capacity.',
    );
  }
  validatePlan(state, account, incoming, old);
  const timestamp = now();
  const plan: StoredLessonPlan = old
    ? { ...old, ...structuredClone(incoming) }
    : {
        ...structuredClone(incoming),
        version: 0,
        status: 'planned',
        files: [],
        history: [],
        createdAt: timestamp,
        createdBy: account.id,
        updatedAt: timestamp,
        updatedBy: account.id,
      };
  // Optional fields omitted from a replacement input must actually be cleared.
  for (const key of ['curriculumLessonId', 'plannedDate', 'sessionId', 'itemId'] as const)
    if (incoming[key] === undefined) delete plan[key];
  history(
    plan,
    account,
    old ? 'updated' : 'created',
    old ? 'Lesson plan updated.' : 'Lesson plan created.',
  );
  touch(plan, account);
  if (old) state.lessonPlans[state.lessonPlans.indexOf(old)] = plan;
  else state.lessonPlans.push(plan);
  audit(state, account, old ? 'plan.save' : 'plan.create', plan.id);
  return plan.id;
}
export function executePlanCommand(state: State, account: Account, command: LessonPlanCommand) {
  ensure(
    account.active && (administrator(account) || account.roles.includes('teacher')),
    403,
    'Teacher or administrator access is required.',
  );
  if (command.type === 'plan.save')
    return {
      ok: true as const,
      id: savePlan(state, account, command.plan, command.expectedVersion),
    };
  if (command.type === 'plan.bulkSave') {
    ensure(
      new Set(command.plans.map((entry) => entry.plan.id)).size === command.plans.length,
      422,
      'A batch cannot contain duplicate plan identifiers.',
    );
    for (const entry of command.plans) savePlan(state, account, entry.plan, entry.expectedVersion);
    return { ok: true as const };
  }
  const plan = lookup(state, command.planId);
  ensure(
    command.type === 'plan.complete'
      ? canCompleteLessonPlan(state, account, plan)
      : canEditLessonPlan(state, account, plan),
    403,
    'You cannot change this class lesson plan.',
  );
  version(plan, command.expectedVersion);
  if (command.type === 'plan.complete') {
    ensure(
      canCompleteLessonPlan(state, account, plan),
      403,
      'You cannot complete this class lesson plan.',
    );
    ensure(
      plan.status === 'planned',
      409,
      'This lesson is already marked as taught. Reopen it to correct completion.',
    );
    ensure(
      command.taughtDate <= today() &&
        academicYearForDate(command.taughtDate) === plan.academicYear,
      422,
      'Choose an actual taught date within this academic year, no later than today.',
    );
    ensure(
      !plan.plannedDate || command.taughtDate >= plan.plannedDate,
      422,
      'Reschedule the lesson first if it was taught before its planned date.',
    );
    // Resolve each programme before matching: an unpublished working edit must
    // never override the published cancellation (or cancel a live snapshot).
    const effectiveProgrammes = new Map(state.sessions.map((session) => [session.id, session]));
    for (const session of state.publishedSessions) effectiveProgrammes.set(session.id, session);
    const matchingProgrammes = [...effectiveProgrammes.values()].filter((session) =>
      // An explicit programme remains authoritative if its bound draft item
      // was removed or was never present in the published snapshot.
      plan.sessionId
        ? session.id === plan.sessionId
        : session.items.some((item) => planMatchesActivity(plan, session, item, false)),
    );
    ensure(
      !matchingProgrammes.length ||
        matchingProgrammes.some((session) => session.status !== 'cancelled'),
      422,
      'This lesson is scheduled on a cancelled Sunday. Reschedule it before marking it as taught.',
    );
    plan.status = 'taught';
    plan.taughtDate = command.taughtDate;
    plan.completedBy = account.id;
    plan.completionNotes = command.notes;
    history(plan, account, 'taught', command.notes || 'Lesson marked as taught.');
  } else if (command.type === 'plan.reopen') {
    ensure(
      canEditLessonPlan(state, account, plan),
      403,
      'Only the class teacher or administrator can reopen this lesson.',
    );
    ensure(plan.status === 'taught', 409, 'This lesson is already open for planning.');
    history(plan, account, 'reopened', command.reason);
    plan.status = 'planned';
    delete plan.taughtDate;
    delete plan.completedBy;
    delete plan.completionNotes;
  } else {
    ensure(canEditLessonPlan(state, account, plan), 403, 'You cannot delete this lesson plan.');
    ensure(plan.status !== 'taught', 409, 'Reopen a taught lesson before deleting it.');
    state.lessonPlans = state.lessonPlans.filter((value) => value.id !== plan.id);
    audit(state, account, 'plan.delete', plan.id);
    return { ok: true as const, id: plan.id };
  }
  touch(plan, account);
  audit(state, account, command.type, plan.id);
  return { ok: true as const, id: plan.id };
}

const FILE_TYPES: Record<string, string> = {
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
function officeArchive(bytes: Buffer, extension: string): boolean {
  // Validate bounded ZIP directory structure without decompressing attachments.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--)
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0 || bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6)) return false;
  const entries = bytes.readUInt16LE(end + 10),
    size = bytes.readUInt32LE(end + 12),
    start = bytes.readUInt32LE(end + 16);
  if (
    !entries ||
    entries > 5000 ||
    bytes.readUInt16LE(end + 8) !== entries ||
    start + size !== end ||
    end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length
  )
    return false;
  const names = new Set<string>();
  let position = start,
    expanded = 0;
  for (let i = 0; i < entries; i++) {
    if (position + 46 > end || bytes.readUInt32LE(position) !== 0x02014b50) return false;
    const flags = bytes.readUInt16LE(position + 8),
      method = bytes.readUInt16LE(position + 10);
    const compressed = bytes.readUInt32LE(position + 20),
      uncompressed = bytes.readUInt32LE(position + 24);
    const nameLength = bytes.readUInt16LE(position + 28),
      extra = bytes.readUInt16LE(position + 30),
      comment = bytes.readUInt16LE(position + 32);
    const local = bytes.readUInt32LE(position + 42);
    if (
      flags & 1 ||
      ![0, 8].includes(method) ||
      position + 46 + nameLength + extra + comment > end ||
      local + 30 > start ||
      bytes.readUInt32LE(local) !== 0x04034b50
    )
      return false;
    const name = bytes.subarray(position + 46, position + 46 + nameLength).toString('utf8');
    if (
      !name ||
      names.has(name) ||
      /[\u0000-\u001f\\]/.test(name) ||
      name.startsWith('/') ||
      name.split('/').includes('..') ||
      /vbaProject\.bin$/i.test(name)
    )
      return false;
    const localNameLength = bytes.readUInt16LE(local + 26),
      localExtra = bytes.readUInt16LE(local + 28);
    if (
      localNameLength !== nameLength ||
      local + 30 + localNameLength + localExtra + compressed > start ||
      !bytes
        .subarray(local + 30, local + 30 + localNameLength)
        .equals(bytes.subarray(position + 46, position + 46 + nameLength))
    )
      return false;
    expanded += uncompressed;
    if (expanded > 64 * 1024 * 1024) return false;
    names.add(name);
    position += 46 + nameLength + extra + comment;
  }
  const main =
    extension === 'docx'
      ? 'word/document.xml'
      : extension === 'xlsx'
        ? 'xl/workbook.xml'
        : 'ppt/presentation.xml';
  return (
    position === end &&
    names.has('[Content_Types].xml') &&
    names.has('_rels/.rels') &&
    names.has(main)
  );
}
export function validatePlanFile(name: string, declaredType: string, bytes: Buffer): string {
  const extension = name.split('.').at(-1)?.toLowerCase() ?? '';
  const mimeType = FILE_TYPES[extension];
  ensure(
    mimeType,
    422,
    'Upload PDF, Office documents, images, text or CSV; use a link for other resources.',
  );
  ensure(
    !declaredType ||
      declaredType.toLowerCase() === mimeType ||
      declaredType.toLowerCase() === 'application/octet-stream',
    422,
    'The file type does not match its filename.',
  );
  ensure(
    bytes.length > 0 && bytes.length <= MAX_PLAN_FILE_BYTES,
    422,
    'Each file must be no larger than 8 MiB.',
  );
  let valid = false;
  if (extension === 'pdf') valid = bytes.subarray(0, 5).toString() === '%PDF-';
  else if (extension === 'png')
    valid = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  else if (extension === 'jpg' || extension === 'jpeg')
    valid = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  else if (extension === 'gif')
    valid = ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString());
  else if (extension === 'webp')
    valid =
      bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  else if (extension === 'txt' || extension === 'csv') {
    try {
      valid = !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(
        new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      );
    } catch {}
  } else valid = officeArchive(bytes, extension);
  ensure(valid, 422, 'The file content does not match a supported resource format.');
  return mimeType;
}
export async function registerLessonPlanFileRoutes(
  app: FastifyInstance,
  store: Store,
  authenticate: (request: FastifyRequest) => Promise<void>,
  quotaBytes = DEFAULT_PLAN_FILE_QUOTA,
) {
  ensure(
    Number.isSafeInteger(quotaBytes) && quotaBytes > 0 && quotaBytes <= MAX_PLAN_FILE_QUOTA,
    500,
    'The lesson file quota must be a positive byte count no greater than 128 MiB.',
  );
  app.post<{ Params: { id: string } }>(
    '/v1/lesson-plans/:id/files',
    {
      onRequest: async (request) => {
        await authenticate(request);
        ensure(
          request.amfAccount!.roles.includes('teacher') || administrator(request.amfAccount!),
          403,
          'Teacher or administrator access is required.',
        );
      },
      bodyLimit: Math.ceil(MAX_PLAN_FILE_BYTES / 3) * 4 + 4096,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (request) => {
      const parsed = planUploadSchema.safeParse(request.body);
      ensure(
        parsed.success,
        422,
        'Choose a supported file up to 8 MiB with a valid name and current plan version.',
      );
      const input = parsed.data;
      const bytes = Buffer.from(input.dataBase64, 'base64');
      ensure(bytes.toString('base64') === input.dataBase64, 422, 'The file encoding is invalid.');
      const mimeType = validatePlanFile(input.name, input.mimeType, bytes);
      return store.mutate(async (state, query) => {
        const account = state.accounts.find((value) => value.id === request.amfAccount!.id);
        ensure(account && account.active, 403, 'Your account is inactive.');
        const plan = lookup(state, request.params.id);
        ensure(
          canEditLessonPlan(state, account, plan),
          403,
          'You cannot upload resources to this lesson plan.',
        );
        version(plan, input.expectedVersion);
        ensure(
          plan.files.length < 20,
          422,
          'A lesson plan can contain at most 20 uploaded resources.',
        );
        const usage = Number(
          (await query('SELECT COALESCE(sum(size_bytes),0)::bigint AS bytes FROM amf.lesson_files'))
            .rows[0].bytes,
        );
        ensure(
          usage + bytes.length <= quotaBytes,
          422,
          'The private resource library is full. Remove unused files or use a link.',
        );
        const file: PlanFile = {
          id: randomUUID(),
          name: input.name,
          mimeType,
          size: bytes.length,
          uploadedAt: now(),
          uploadedBy: account.id,
        };
        await query(
          'INSERT INTO amf.lesson_files(id,plan_id,name,mime_type,size_bytes,sha256,contents,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
          [
            file.id,
            plan.id,
            file.name,
            file.mimeType,
            file.size,
            createHash('sha256').update(bytes).digest('hex'),
            bytes,
            file.uploadedAt,
          ],
        );
        plan.files.push(file);
        history(plan, account, 'file_added', file.name);
        touch(plan, account);
        audit(state, account, 'plan.file.add', plan.id);
        return { ok: true as const, id: file.id };
      });
    },
  );
  app.get<{ Params: { id: string; fileId: string } }>(
    '/v1/lesson-plans/:id/files/:fileId',
    { preHandler: authenticate },
    async (request, reply) => {
      const result = await store.readWithQuery(async (state, query) => {
        const account = state.accounts.find((value) => value.id === request.amfAccount!.id);
        ensure(account && account.active, 403, 'Your account is inactive.');
        const plan = lookup(state, request.params.id);
        ensure(
          canReadLessonPlan(state, account, plan),
          403,
          'You cannot access this lesson resource.',
        );
        const file = plan.files.find((value) => value.id === request.params.fileId);
        ensure(file, 404, 'The lesson resource was not found.');
        const row = (
          await query(
            'SELECT contents,sha256,size_bytes FROM amf.lesson_files WHERE id=$1 AND plan_id=$2',
            [file.id, plan.id],
          )
        ).rows[0];
        ensure(row, 404, 'The lesson resource was not found.');
        const bytes = Buffer.from(row.contents as Uint8Array);
        ensure(
          bytes.length === file.size &&
            bytes.length === Number(row.size_bytes) &&
            createHash('sha256').update(bytes).digest('hex') === row.sha256,
          500,
          'The lesson resource could not be verified.',
        );
        return { file, bytes };
      });
      const fallback = result.file.name.replace(/[^a-zA-Z0-9 ._-]/g, '_');
      const encoded = encodeURIComponent(result.file.name).replace(
        /[!'()*]/g,
        (value) => '%' + value.charCodeAt(0).toString(16).toUpperCase(),
      );
      reply.header(
        'Content-Disposition',
        `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`,
      );
      reply.header('Cache-Control', 'private, no-store');
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Content-Security-Policy', "sandbox; default-src 'none'");
      return reply.type(result.file.mimeType).send(result.bytes);
    },
  );
  app.post<{ Params: { id: string; fileId: string } }>(
    '/v1/lesson-plans/:id/files/:fileId/remove',
    { preHandler: authenticate },
    async (request) => {
      const parsed = removePlanFileSchema.safeParse(request.body);
      ensure(parsed.success, 422, 'Refresh this lesson plan before removing a file.');
      return store.mutate(async (state, query) => {
        const account = state.accounts.find((value) => value.id === request.amfAccount!.id);
        ensure(account && account.active, 403, 'Your account is inactive.');
        const plan = lookup(state, request.params.id);
        ensure(
          canEditLessonPlan(state, account, plan),
          403,
          'You cannot remove resources from this lesson plan.',
        );
        version(plan, parsed.data.expectedVersion);
        const file = plan.files.find((value) => value.id === request.params.fileId);
        ensure(file, 404, 'The lesson resource was not found.');
        await query('DELETE FROM amf.lesson_files WHERE id=$1 AND plan_id=$2', [file.id, plan.id]);
        plan.files = plan.files.filter((value) => value.id !== file.id);
        history(plan, account, 'file_removed', file.name);
        touch(plan, account);
        audit(state, account, 'plan.file.remove', plan.id);
        return { ok: true as const, id: file.id };
      });
    },
  );
}
