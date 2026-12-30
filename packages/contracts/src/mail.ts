/** Staff webmail. Every operation is scoped to the authenticated account. */
export interface MailAddress {
  address: string;
  name?: string;
}
export interface MailReference {
  folder: string;
  uidValidity: string;
  uid: number;
}
export type MailFolderRole = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'other';
export interface MailFolder {
  path: string;
  name: string;
  role: MailFolderRole;
  unread: number;
  total: number;
}
export interface MailStatus {
  configured: boolean;
  connected: boolean;
  sendingEnabled: boolean;
  address?: string;
  displayName?: string;
  signature?: string;
  reason?: string;
  maxAttachmentBytes: number;
  maxTotalAttachmentBytes: number;
  maxAttachments: number;
}
export interface MailSummary {
  reference: MailReference;
  messageId?: string;
  inReplyTo?: string;
  references: string[];
  threadKey?: string;
  from: MailAddress[];
  to: MailAddress[];
  cc: MailAddress[];
  subject: string;
  date: string;
  seen: boolean;
  flagged: boolean;
  hasAttachments: boolean;
  size: number;
}
export interface MailAttachment {
  id: string;
  name: string;
  contentType: string;
  size: number;
}
export interface MailMessage extends MailSummary {
  replyTo?: MailAddress[];
  text: string;
  html?: string;
  attachments: MailAttachment[];
  remoteContentBlocked: boolean;
}
export interface MailMessagePage {
  messages: MailSummary[];
  uidValidity: string;
  nextCursor?: string;
  hasMore: boolean;
}
export interface MailComposeAttachment {
  name: string;
  contentType: string;
  dataBase64: string;
}
export interface MailDraftInput {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  /** Optional basic rich text. The server normalizes it and derives the plain alternative. */
  html?: string;
  attachments: MailComposeAttachment[];
  inReplyTo?: string;
  references?: string[];
}
export type MailSendState = 'sending' | 'accepted' | 'partial' | 'rejected' | 'unknown';
export interface MailDraftSummary {
  id: string;
  version: number;
  subject: string;
  to: string[];
  updatedAt: string;
  operationId?: string;
  sendState?: MailSendState;
}
export interface MailDraft extends MailDraftSummary {
  message: MailDraftInput;
}
export interface MailSendAttempt {
  operationId: string;
  draftId: string;
  status: MailSendState;
  messageId: string;
  accepted: string[];
  rejected: string[];
  sentCopy: 'not_attempted' | 'saved' | 'failed' | 'unknown';
  explanation: string;
  createdAt: string;
}
