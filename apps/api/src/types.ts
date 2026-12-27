import type {
  Actor,
  Bootstrap,
  AccountAdmin,
  LessonPlan,
} from '../../../packages/contracts/src/index.js';
export interface Account extends Actor {
  active: boolean;
  authSubject?: string;
  marketingOptIn: boolean;
  version?: number;
  invitationStatus?: AccountAdmin['invitationStatus'];
  invitedAt?: string;
  invitationError?: string;
  invitationAttemptId?: string;
  invitationStartedAt?: string;
}
export interface OutboxRecord {
  id: string;
  recipientId: string;
  channel: string;
  subject: string;
  body: string;
  dedupeKey: string;
  status: string;
  attempts: number;
  availableAt: string;
  createdAt: string;
  providerId?: string;
  lastError?: string;
  recipientAddress?: string;
  lockedAt?: string;
  sentAt?: string;
}
export type StoredLessonPlan = Omit<LessonPlan, 'canEdit' | 'canComplete'>;
export type State = Omit<
  Bootstrap,
  'actor' | 'demo' | 'accounts' | 'lessonPlans' | 'editablePlanGroupIds'
> & {
  lessonPlans: StoredLessonPlan[];
  accounts: Account[];
  publishedSessions: Bootstrap['sessions'];
  devices: { token: string; accountId: string; platform: 'ios' | 'android' }[];
  outbox: OutboxRecord[];
};
export class DomainError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
export function ensure(condition: unknown, status: number, message: string): asserts condition {
  if (!condition) throw new DomainError(status, message);
}
export const now = () => new Date().toISOString();
