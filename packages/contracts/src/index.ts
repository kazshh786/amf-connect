export type * from './mail.js';
export type Role = 'admin' | 'teacher' | 'parent';
export interface Actor {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  allClasses: boolean;
  groupIds: string[];
  childIds: string[];
}
export interface Group {
  id: string;
  subjectId: string;
  name: string;
}
export interface Subject {
  id: string;
  name: string;
}
export interface Staff {
  id: string;
  userId: string;
  name: string;
  email: string;
  phone?: string;
  active: boolean;
  approvedRoles: string[];
  approvedGroups: string[];
  safeguardingCleared: boolean;
  clearanceExpires?: string;
}
export interface Student {
  id: string;
  name: string;
  dateOfBirth?: string;
  guardianIds: string[];
  groupIds: string[];
  active: boolean;
  emergencyContact?: string;
}
export interface Slot {
  id: string;
  role: string;
  groupId?: string;
  staffId?: string;
}
export type Availability = 'pending' | 'confirmed' | 'tentative' | 'unavailable' | 'available';
export type Arrival = 'not_arrived' | 'checked_in' | 'late' | 'checked_out' | 'no_show';
export interface StaffResponse {
  availability: Availability;
  arrival: Arrival;
  eta?: string;
  note?: string;
  updatedAt?: string;
}
export interface ScheduleItem {
  id: string;
  title: string;
  kind: string;
  start: string;
  end: string;
  location: string;
  visibility: 'all' | 'staff' | 'parents' | 'groups';
  groupIds: string[];
  instructions: string;
  slots: Slot[];
  /** Response-only full-programme ordinals for a scoped published timetable. */
  lessonPeriodContext?: {
    sessionId: string;
    sessionVersion: number;
    date: string;
    periods: Record<string, number>;
  };
}
export interface Task {
  id: string;
  title: string;
  done: boolean;
  ownerId?: string;
  critical: boolean;
}
export interface Session {
  id: string;
  date: string;
  title: string;
  status: 'draft' | 'published' | 'completed' | 'cancelled';
  version: number;
  items: ScheduleItem[];
  responses: Record<string, StaffResponse>;
  tasks: Task[];
}
export type SessionTarget = 'working' | 'published';
export interface Attendance {
  id: string;
  sessionId: string;
  groupId: string;
  studentId: string;
  status: 'present' | 'absent' | 'late' | 'excused';
  note: string;
  recordedBy: string;
}
export interface LeaveRequest {
  id: string;
  staffId: string;
  dates: string[];
  reason: string;
  status: 'pending' | 'approved' | 'declined';
  reviewedBy?: string;
}
export interface Invoice {
  id: string;
  studentId: string;
  description: string;
  amountPence: number;
  dueDate: string;
  payments: {
    id: string;
    amountPence: number;
    method: 'cash' | 'bank' | 'card';
    reference: string;
    date: string;
  }[];
}
export interface Lesson {
  id: string;
  groupId: string;
  title: string;
  content: string;
  homework: string;
  dueDate?: string;
  published: boolean;
}
export interface PlanLink {
  id: string;
  title: string;
  url: string;
}
export interface LessonPlanInput {
  id: string;
  groupId: string;
  /** September–August, for example 2026-2027. */
  academicYear: string;
  curriculumLessonId?: string;
  title: string;
  plannedDate?: string;
  /** The class's teaching period on that date; Islamic Studies usually uses 1 and 2. */
  period: number;
  sessionId?: string;
  itemId?: string;
  objectives: string;
  activities: string;
  preparation: string;
  coverNotes: string;
  links: PlanLink[];
}
export interface PlanFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
  uploadedBy: string;
}
export interface PlanHistory {
  id: string;
  action: 'created' | 'updated' | 'taught' | 'reopened' | 'file_added' | 'file_removed';
  at: string;
  actorId: string;
  note: string;
  plannedDate?: string;
  taughtDate?: string;
  groupId?: string;
  curriculumLessonId?: string;
  title?: string;
}
export interface LessonPlan extends LessonPlanInput {
  version: number;
  status: 'planned' | 'taught';
  files: PlanFile[];
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  taughtDate?: string;
  completedBy?: string;
  completionNotes?: string;
  history: PlanHistory[];
  canEdit: boolean;
  canComplete: boolean;
}
export function academicYearForDate(date: string): string {
  const year = Number(date.slice(0, 4));
  const first = Number(date.slice(5, 7)) >= 9 ? year : year - 1;
  return `${first}-${first + 1}`;
}
/** One shared timetable rule for web, native and cover-resource authorisation. */
export function planMatchesActivity(
  plan: Pick<LessonPlanInput, 'groupId' | 'plannedDate' | 'period' | 'sessionId' | 'itemId'>,
  session: Session,
  item: ScheduleItem,
  useResponseContext = true,
): boolean {
  if (plan.plannedDate !== session.date || !item.groupIds.includes(plan.groupId)) return false;
  if (plan.sessionId || plan.itemId)
    return plan.sessionId === session.id && plan.itemId === item.id;
  const context = useResponseContext ? item.lessonPeriodContext : undefined;
  if (context)
    return (
      context.sessionId === session.id &&
      context.sessionVersion === session.version &&
      context.date === session.date &&
      item.kind === 'Lesson' &&
      context.periods[plan.groupId] === plan.period
    );
  const periods = session.items
    .filter((value) => value.kind === 'Lesson' && value.groupIds.includes(plan.groupId))
    .slice()
    .sort(
      (a, b) =>
        a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.id.localeCompare(b.id),
    );
  return periods[plan.period - 1]?.id === item.id;
}
export type LessonPlanCommand =
  | { type: 'plan.save'; plan: LessonPlanInput; expectedVersion?: number }
  | { type: 'plan.bulkSave'; plans: { plan: LessonPlanInput; expectedVersion?: number }[] }
  | {
      type: 'plan.complete';
      planId: string;
      expectedVersion: number;
      taughtDate: string;
      notes: string;
    }
  | { type: 'plan.reopen'; planId: string; expectedVersion: number; reason: string }
  | { type: 'plan.delete'; planId: string; expectedVersion: number };
export interface Assessment {
  id: string;
  studentId: string;
  groupId: string;
  title: string;
  score: number;
  maximum: number;
  feedback: string;
  date: string;
}
export interface Audience {
  type: 'parents' | 'staff' | 'everyone' | 'groups';
  groupIds: string[];
}
export interface Announcement {
  id: string;
  title: string;
  body: string;
  audience: Audience;
  channels: ('email' | 'push' | 'inapp')[];
  requiresAcknowledgement: boolean;
  category: 'service' | 'marketing';
  status: 'draft' | 'published';
  publishedAt?: string;
  acknowledgedBy: string[];
}
export interface Thread {
  id: string;
  title: string;
  participantIds: string[];
  messages: { id: string; authorId: string; body: string; createdAt: string }[];
}
export interface Page {
  id: string;
  slug: string;
  title: string;
  body: string;
  published: boolean;
}
export interface Delivery {
  id: string;
  announcementId?: string;
  recipientId: string;
  channel: string;
  status:
    | 'queued'
    | 'sent'
    | 'delivered'
    | 'bounced'
    | 'complained'
    | 'failed'
    | 'suppressed'
    | 'preview';
  attempts: number;
  error?: string;
  createdAt: string;
}
export interface AuditEvent {
  id: string;
  actorId: string;
  action: string;
  entityId: string;
  createdAt: string;
}
export interface Settings {
  name: string;
  timezone: 'Europe/London';
  confirmationDaysBefore: number;
  reminderDaysBefore: number;
  startTime: string;
  endTime: string;
  contactEmail: string;
}
export interface Bootstrap {
  accounts?: Pick<Actor, 'id' | 'name' | 'email' | 'roles'>[];
  actor: Actor;
  demo: boolean;
  subjects: Subject[];
  groups: Group[];
  staff: Staff[];
  students: Student[];
  sessions: Session[];
  publishedSessions?: Session[];
  attendance: Attendance[];
  leaveRequests: LeaveRequest[];
  invoices: Invoice[];
  lessons: Lesson[];
  lessonPlans: LessonPlan[];
  editablePlanGroupIds: string[];
  assessments: Assessment[];
  announcements: Announcement[];
  threads: Thread[];
  pages: Page[];
  deliveries: Delivery[];
  audit: AuditEvent[];
  settings: Settings;
}
export interface AccountAdmin {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  allClasses: boolean;
  groupIds: string[];
  active: boolean;
  authSubject?: string;
  version: number;
  invitationStatus?: 'not_sent' | 'pending' | 'sent' | 'failed' | 'unknown';
  invitedAt?: string;
  invitationError?: string;
}
export interface AppConfig {
  requireAdminMfa?: boolean;
  demo: boolean;
  demoAccounts: Pick<Actor, 'id' | 'name' | 'roles'>[];
  supabaseUrl?: string;
  supabasePublishableKey?: string;
}
export type Command =
  | LessonPlanCommand
  | { type: 'device.register'; token: string; platform: 'ios' | 'android' }
  | { type: 'device.unregister'; token: string }
  | { type: 'session.save'; session: Session; expectedVersion?: number }
  | { type: 'session.publish'; sessionId: string; expectedVersion: number }
  | { type: 'session.cancel'; sessionId: string; expectedVersion: number; reason: string }
  | { type: 'session.delete'; sessionId: string; expectedVersion: number }
  | { type: 'response.save'; sessionId: string; staffId: string; response: StaffResponse }
  | {
      type: 'cover.assign';
      sessionId: string;
      itemId: string;
      slotId: string;
      staffId: string;
      expectedVersion: number;
      /** Explicit working targets save a draft; omitted targets retain legacy published behavior. */
      target?: SessionTarget;
    }
  | { type: 'task.toggle'; sessionId: string; taskId: string; done: boolean }
  | { type: 'student.save'; student: Student }
  | { type: 'staff.save'; staff: Staff }
  | { type: 'attendance.save'; records: Attendance[] }
  | { type: 'absence.report'; studentId: string; sessionId: string; note: string }
  | { type: 'leave.save'; request: LeaveRequest }
  | { type: 'leave.review'; requestId: string; decision: 'approved' | 'declined' }
  | { type: 'invoice.save'; invoice: Invoice }
  | { type: 'payment.record'; invoiceId: string; payment: Invoice['payments'][number] }
  | { type: 'lesson.save'; lesson: Lesson }
  | { type: 'assessment.save'; assessment: Assessment }
  | { type: 'announcement.save'; announcement: Announcement }
  | { type: 'announcement.publish'; announcementId: string }
  | { type: 'announcement.acknowledge'; announcementId: string }
  | { type: 'thread.create'; thread: Thread }
  | { type: 'message.send'; threadId: string; body: string }
  | { type: 'page.save'; page: Page }
  | { type: 'settings.save'; settings: Settings };
export interface CoveragePosition {
  itemId: string;
  slotId: string;
  groupId: string | null;
  staffId: string | null;
  status: string;
}
export interface Coverage {
  positions: CoveragePosition[];
  gaps: CoveragePosition[];
  required: number;
  covered: number;
  ready: boolean;
}
export interface CommandResult {
  ok: true;
  id?: string;
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export class AmfClient {
  constructor(
    public baseUrl = '',
    public token: () => string | Promise<string> = () => '',
  ) {}
  async request<T>(path: string, body?: unknown): Promise<T> {
    const token = await this.token();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        signal: controller.signal,
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      let result: any;
      try {
        result = await response.json();
      } catch {
        throw new ApiError(
          'The server returned an unexpected response. Please try again.',
          response.status,
        );
      }
      if (!response.ok)
        throw new ApiError(result.error || 'The request could not be completed.', response.status);
      return result as T;
    } catch (error) {
      if (controller.signal.aborted)
        throw new ApiError('The request timed out. Check your connection and try again.', 408);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  accounts() {
    return this.request<{ accounts: AccountAdmin[]; invitationsEnabled: boolean }>('/v1/accounts');
  }
  saveAccount(account: AccountAdmin, expectedVersion?: number) {
    return this.request<CommandResult>('/v1/accounts/save', { account, expectedVersion });
  }
  inviteAccount(accountId: string, expectedVersion: number) {
    return this.request<CommandResult>('/v1/accounts/invite', { accountId, expectedVersion });
  }
  config() {
    return this.request<AppConfig>('/v1/config');
  }
  bootstrap() {
    return this.request<Bootstrap>('/v1/bootstrap');
  }
  command(command: Command) {
    return this.request<CommandResult>('/v1/commands', command);
  }
  uploadPlanFile(
    planId: string,
    file: { name: string; mimeType: string; dataBase64: string },
    expectedVersion: number,
  ) {
    return this.request<CommandResult>(`/v1/lesson-plans/${encodeURIComponent(planId)}/files`, {
      ...file,
      expectedVersion,
    });
  }
  removePlanFile(planId: string, fileId: string, expectedVersion: number) {
    return this.request<CommandResult>(
      `/v1/lesson-plans/${encodeURIComponent(planId)}/files/${encodeURIComponent(fileId)}/remove`,
      { expectedVersion },
    );
  }
  async downloadPlanFile(planId: string, fileId: string): Promise<Blob> {
    const token = await this.token();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch(
        `${this.baseUrl}/v1/lesson-plans/${encodeURIComponent(planId)}/files/${encodeURIComponent(fileId)}`,
        { signal: controller.signal, headers: token ? { Authorization: `Bearer ${token}` } : {} },
      );
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new ApiError(
          result.error || 'The resource could not be downloaded.',
          response.status,
        );
      }
      return await response.blob();
    } catch (error) {
      if (controller.signal.aborted) throw new ApiError('The download timed out. Try again.', 408);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  coverage(sessionId: string, mode: 'planned' | 'live' = 'planned', target?: SessionTarget) {
    return this.request<Coverage>(
      `/v1/sessions/${encodeURIComponent(sessionId)}/coverage?mode=${mode}${target ? `&target=${target}` : ''}`,
    );
  }
  candidates(sessionId: string, itemId: string, slotId: string, target?: SessionTarget) {
    return this.request<{ staff: Staff[] }>(
      `/v1/sessions/${encodeURIComponent(sessionId)}/cover?itemId=${encodeURIComponent(itemId)}&slotId=${encodeURIComponent(slotId)}${target ? `&target=${target}` : ''}`,
    );
  }
}
