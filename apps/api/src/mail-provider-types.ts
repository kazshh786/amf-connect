import type {
  MailDraftInput,
  MailFolder,
  MailMessage,
  MailMessagePage,
  MailReference,
} from '../../../packages/contracts/src/mail.js';

export const MAIL_DOMAIN = 'almahdifoundation.co.uk';
export const MAIL_MAX_ATTACHMENT_BYTES = 6 * 1024 * 1024;
export const MAIL_MAX_TOTAL_ATTACHMENT_BYTES = 6 * 1024 * 1024;
export const MAIL_MAX_ATTACHMENTS = 10;
export const MAIL_MAX_SOURCE_BYTES = 20 * 1024 * 1024;
// The existing AMF SMTP server advertises SIZE 10240000. This is encoded MIME size.
export const MAIL_MAX_SEND_BYTES = 10_240_000;
export interface MailCredentials {
  address: string;
  password: string;
  displayName: string;
}
export interface MailListQuery {
  folder: string;
  cursor?: string;
  query?: string;
  unread?: boolean;
  flagged?: boolean;
}
export interface MailSubmission {
  accepted: string[];
  rejected: string[];
}
export class MailProviderError extends Error {
  constructor(
    public kind:
      | 'configuration'
      | 'authentication'
      | 'certificate'
      | 'connection'
      | 'timeout'
      | 'stale'
      | 'missing'
      | 'limit'
      | 'rejected'
      | 'unknown',
    message: string,
  ) {
    super(message);
    this.name = 'MailProviderError';
  }
}
export interface MailProvider {
  verify(credentials: MailCredentials): Promise<void>;
  folders(credentials: MailCredentials): Promise<MailFolder[]>;
  messages(credentials: MailCredentials, query: MailListQuery): Promise<MailMessagePage>;
  message(credentials: MailCredentials, reference: MailReference): Promise<MailMessage>;
  attachment(
    credentials: MailCredentials,
    reference: MailReference,
    attachmentId: string,
  ): Promise<{ name: string; contentType: string; data: Buffer }>;
  flags(
    credentials: MailCredentials,
    reference: MailReference,
    change: { seen?: boolean; flagged?: boolean },
  ): Promise<void>;
  move(credentials: MailCredentials, reference: MailReference, destination: string): Promise<void>;
  createFolder(credentials: MailCredentials, name: string): Promise<void>;
  compose(
    credentials: MailCredentials,
    message: MailDraftInput,
    messageId: string,
  ): Promise<Buffer>;
  submit(credentials: MailCredentials, raw: Buffer, recipients: string[]): Promise<MailSubmission>;
  saveSent(credentials: MailCredentials, raw: Buffer, bcc?: string[]): Promise<void>;
}
