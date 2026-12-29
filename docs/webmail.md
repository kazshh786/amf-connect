# Staff email inside AMF Connect

The **Email** area connects an administrator or teacher to their own existing
`@almahdifoundation.co.uk` mailbox. The email host remains authoritative for
received messages, folders, flags and message moves. AMF provides its own
responsive message list, reader and composer using ImapFlow, Nodemailer and
PostalMime on the server.

This is personal staff mail. Administrator **Communications** broadcasts,
parent-update audiences, Resend delivery records and account invitations keep
their separate controls. Parent workspaces do not expose staff email. An
administrator's access to every teaching class does not grant access to
somebody else's mailbox.

## Everyday use

1. Open **Email** and choose **Connect mailbox**. Enter the existing **Mailbox
   address**, **Mailbox password** and **Sender name**. The app checks the mail
   service before retaining the connection. The mailbox password may differ
   from the AMF Connect sign-in password. Connecting does not provision a new
   mailbox or send a test message.
2. Choose **Email folder**, use **Refresh email**, or enter **Search email** and
   choose **Search**. **Unread** and **Starred** narrow the selected folder.
   Search progresses through bounded sections of that folder; **Load earlier
   messages** continues into older sections, including after a section with no
   matches. A partial search is not an assertion that the entire mailbox has
   no matching email.
3. Open a message to read it or download an attachment. **Related messages in
   this folder** groups matching available messages in the selected folder.
   This does not promise a complete conversation across all folders. On a
   phone, **Back to messages** returns to the list.
4. Use **Mark read**, **Mark unread**, **Star message**, **Unstar message**,
   **Archive**, **Move to trash** or **Move message** as appropriate. These
   change the real mailbox and will therefore be visible to other clients
   using it. Destination folders must be available on the host.
5. **Compose**, **Reply**, **Reply all** and **Forward** open the composer.
   Check **To**, **Cc**, **Bcc**, **Subject**, **Message** and any files added
   through **Add attachments**, then choose **Save draft** or **Send email**.
   Review recipients and quoted content when forwarding. Check whether files
   from the original message need to be attached again.

**Mailbox settings** holds sender details and the signature. **Disconnect
mailbox** removes the saved connection after confirmation; it does not delete
messages from the mail server. Read the confirmation before disconnecting.

## Drafts and send outcomes

**Drafts** contains messages explicitly saved in AMF Connect. Their content and
attachments are encrypted in the private AMF database. **Mailbox drafts** is
the existing IMAP Drafts folder at the mail host. AMF drafts do not automatically
synchronise into other email clients. Saving a draft is not sending it.

The composer requires an explicit save. Closing with unsaved edits offers
**Save and close**, **Discard changes** or **Keep writing**. Version checks
prevent an older editor from silently replacing a newer saved draft.

Sending records an account-scoped operation before the SMTP attempt. Repeating
the same operation checks the recorded outcome rather than starting another
send. Outcomes are deliberately distinct:

| Result   | Meaning and next action                                                                                                                |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Sending  | The attempt is in progress. Use **Check send status**.                                                                                 |
| Accepted | The mail server accepted the email for the listed recipients. This is not confirmation of delivery or reading.                         |
| Partial  | Some recipients were accepted and others rejected. Review the individual outcome before sending anything else.                         |
| Rejected | The service recorded a definite rejection. Choose **Edit rejected draft**, correct the cause and save before a deliberate new attempt. |
| Unknown  | The service cannot establish whether the server accepted the message. Check its status and mailbox; do not automatically resend.       |

After SMTP acceptance, a separate IMAP operation saves the Sent-folder copy.
Its saved, failed or uncertain status is shown separately. A copy failure does
not reverse SMTP acceptance and must not trigger another email send. A stable
Message-ID supports investigation but does not make SMTP exactly-once.

An accepted, partial or rejected result permits deletion of its saved AMF draft
when it is no longer needed. That action does not delete the mail server's Sent
copy or its submission receipt. An unknown or pending attempt keeps its draft
protected from deletion while the outcome is unresolved.

## Provider and runtime configuration

| Variable                | Purpose                                                                                                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AMF_MAIL_HOST`         | The fixed mail-service DNS hostname, configured by the operator. Current AMF host: `mail.almahdifoundation.co.uk`.                                                   |
| `AMF_MAIL_KEY_BASE64`   | Exactly 32 random bytes encoded as standard base64, supplied through protected server configuration. Never expose it to browser/native public environment variables. |
| `ALLOW_STAFF_MAIL_SEND` | Defaults to `false`. Enables deliberate sends from connected staff mailboxes when set to `true` for an authorised release.                                           |

The production provider uses IMAP port **993** and SMTP port **465**, both with
implicit TLS and certificate verification. Staff cannot choose arbitrary hosts,
ports, proxies, certificates or transport options. Partial host/key
configuration is rejected at startup. The demo uses its isolated synthetic
provider and never authenticates to a real mailbox.

`ALLOW_STAFF_MAIL_SEND` is independent from `ALLOW_LIVE_DELIVERY`, which controls
bulk operational email/push delivery. Enabling personal staff mail does not
enable parent broadcasts or `ALLOW_ACCOUNT_INVITES`. SMTP connection verification
checks connectivity and authentication but cannot establish recipient delivery.
A real send-and-receive check needs an explicitly authorised recipient and
message; automated and demo checks use synthetic mail only.

## Identity, content and capacity boundaries

Mail routes derive ownership from the verified AMF account and current staff
access. Mailbox connections, AMF drafts and send attempts are private to that
account. Credentials and message content are not returned through the shared
bootstrap data, browser storage, ordinary application logs or audit records.
Mailbox addresses and operational identifiers remain private database metadata;
the credential, draft and send-result payloads are encrypted separately.

Message references include the folder, UIDVALIDITY and UID. A changed folder
generation is rejected so an old reference cannot silently target a different
message. Reads and searches are bounded, and mail content is handled as
untrusted input. HTML is sanitised, active/remote content is removed, and
attachments are served as explicit authenticated downloads. The mailer cannot
read user-specified local paths or fetch attachment URLs.

Current input and recovery limits are:

| Item                                                    |            Limit |
| ------------------------------------------------------- | ---------------: |
| One outgoing attachment                                 |            6 MiB |
| All outgoing attachment bytes in one message            |            6 MiB |
| Attachments in one message                              |               10 |
| Outgoing message text in UTF-8                          |    200,000 bytes |
| Complete encoded outgoing message                       | 10,240,000 bytes |
| Full message source for reading                         |           20 MiB |
| Combined encrypted connection/draft/send-result storage |          128 MiB |

The outgoing MIME limit follows the existing SMTP host's advertised message
size limit. MIME encoding adds overhead beyond attachment bytes. Oversized or incomplete
messages produce a clear error rather than silently truncated content; another
mail client may still be needed for mail beyond the display limit. The app does
not offer automatic retry of uncertain sends, cross-folder conversation
indexing, scheduled sends or a mailbox-provider backup service.

## Recovery

The v3 [application recovery workflow](../deploy/staging/recovery.md) includes
`mail_connections`, `mail_drafts` and `mail_send_attempts`, with their complete
encrypted payloads, metadata and account relationships. The independent mail
encryption key is **not** included in that database snapshot. Its matching
protected backup is required to use restored connections or drafts and must be
escrowed separately from both the database backup and the backup-envelope key.
Do not print, commit, attach to chat or rotate away a required key casually.

Messages, folders, existing IMAP drafts and the outgoing queue at the email host
need that host's own backup and recovery procedure. A successful AMF schema
rehearsal does not verify recovery of those provider records or mail-key custody.
It also never connects to mailboxes or sends a message.

## Guidance and verification

The administrator and teacher tutorial libraries each include four Email guides.
Contextual **Help with this page** opens the inbox guide. A tutorial never
connects, moves a message, saves a draft or sends mail on the user's behalf.

The release pull request records source checks, synthetic provider tests,
browser workflows and private deployment evidence. Keep protocol/TLS checks,
authenticated mailbox verification and actual delivered-message evidence
distinct; success in one is not evidence of the others.

Primary implementation references:

- [ImapFlow API](https://imapflow.com/docs/api/imapflow-client/)
- [ImapFlow fetching and download limits](https://imapflow.com/docs/guides/fetching-messages/)
- [Nodemailer SMTP verification](https://nodemailer.com/smtp.html)
- [Nodemailer message security options](https://nodemailer.com/message)
- [PostalMime parsing and resource boundaries](https://github.com/postalsys/postal-mime)
- [SMTP acceptance and timeout semantics, RFC 5321](https://datatracker.ietf.org/doc/html/rfc5321)
