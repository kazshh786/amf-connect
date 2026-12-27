# API implementation and operating boundaries

The API runs with Fastify and TypeScript. A shared client contract serves the React web application and the Expo application. The current backend implements schedules, staffing confirmations and physical check-in, cover allocation, students and subject enrolment, class registers, leave requests, fee ledgers, lessons, homework, assessments, announcements, acknowledgements, adult participant messaging and public CMS pages.

## Storage

Local development uses PGlite (an embedded PostgreSQL engine) with a persistent directory. Deployment uses a dedicated PostgreSQL connection through `DATABASE_URL`. The schema lives in the private `amf` namespace and is intentionally unavailable to Supabase's anonymous/authenticated Data API roles. Every table has row level security. A privileged migration connection installs schema; the running API should use a dedicated login that is a member of the `amf_app` group described by the production setup script.

The migration command applies `db/production-role.sql` after creating the notification tables. This final atomic step removes schema, table and sequence access from `PUBLIC` and any existing `anon`, `authenticated` and `service_role` roles before granting `amf_app`. Reapply it after future table or sequence creation, including manual SQL migrations, because creation defaults can grant new objects to provider roles. Local databases without those provider roles remain supported.

`amf.accounts` is the trusted account/identity mapping. Module records are stored as independently keyed JSONB aggregates in `amf.entities`; explicit validation, membership and reference checks happen at command boundaries. `amf.outbox` contains immutable destination/content snapshots and delivery state. Push device tokens, suppressions, webhook events and push receipts are separate private tables. The API has no general SQL or entity-write endpoint. This aggregate layout is suited to a single Madrassa; before large multi-organisation deployment it should be split into more relational tables with foreign keys for each aggregate.

Commands run transactionally, lock the organisation revision row, validate an optimistic schedule or account version where relevant, update only changed records, and append audit events. Parallel stale saves return HTTP 409. Production PostgreSQL serialization conflicts also return HTTP 409 and require a refreshed client retry. Payments have immutable per-payment IDs, integer pence limits and duplicate prevention. Publishing announcements snapshots recipients and generates one queued delivery per selected channel. Operational emails and push messages are queued for the delivery worker. Auth invitations are a separately enabled, deliberate administrator action handled by Supabase Auth.

## Access

The server validates a bearer token with Supabase `auth.getUser(token)` and maps its verified subject to an active local AMF account. It never accepts user-editable metadata or a client's workspace choice as authority. Privileged production accounts require verified `aal2` multi-factor authentication by default. Admin, Teacher and Parent remain user interface choices; one account can hold all three roles.

Administrators with all-class permission can manage the Madrassa. Teachers see their assigned classes, pupils, duties and own HR records. Parents see linked children, appropriate published timetable items and invoices. Teachers can mark their own group registers; parents can report an excused absence for their children but cannot mark presence. Unrelated families and staff-only announcements are withheld. Adult messaging requires permitted, explicit participants. There are no child login accounts or staff-child direct messages.

Cover candidates need an active staff profile, approved role and teaching group, a current safeguarding approval, declared availability and no overlapping assignment. An accepted cover assignment can grant class preparation access during the seven days preceding that session; ordinary class memberships remain independently assigned. Assignment does not turn `available` into `confirmed`, and confirmation does not imply physical arrival. A missing/expired clearance or staffing conflict remains a coverage gap.

Published timetable snapshots remain available while administrators edit a new draft. Self availability, arrival and task changes are reflected in the published view without leaking the draft timetable. Schedule publication is allowed with unconfirmed/unassigned staff so confirmation can be requested; readiness stays false until coverage and critical tasks are satisfied. Conflicting or ineligible assignments cannot be published.

An unavailable response or a new late arrival/ETA queues generic email and push alerts to active full administrators immediately. Repeating the identical response does not generate another alert. Personal notes never appear in these alerts. A versioned cancellation closes the session and its published snapshot, then creates a service announcement draft for review; cancellation alone does not dispatch a broadcast.

## Account administration and invitation recovery

Full administrators can prepare memberships, assign combined roles and class access, link confirmed matching Supabase identities, and disable access from the portal. Account versions prevent stale changes. Existing sign-in identities cannot be reassigned through routine account editing. Self-lockout is rejected and at least one usable full administrator must remain. Account deactivation removes device tokens, suppresses pending deliveries, disables its staff profile and marks outstanding session responses unavailable. Reactivating an account does not silently reactivate staff eligibility; its staff profile needs deliberate review.

The optional server-only `SUPABASE_SECRET_KEY` enables provider verification when linking an identity or changing a linked email. Ordinary role edits and preparation of unlinked accounts do not require that credential. It is never included in public configuration. A new teacher account gets a staff profile with no approved responsibilities or classes and no safeguarding clearance.

`ALLOW_ACCOUNT_INVITES` defaults to false. When explicitly enabled, the API persists an invitation reservation and version before invoking Supabase. The callback is the configured application origin plus `/app?invite=1`; the client cannot choose it. A successful response binds only the provider-returned identity. A definite provider rejection is recorded as `failed` for administrator review. A timeout, network loss or ambiguous result is recorded as `unknown`; `pending` and `unknown` attempts cannot be resent. Review the account in the AMF Supabase Auth project and link its confirmed matching identity. A pending attempt left by a process failure can be reconciled this way after ten minutes. Never reset state merely to retry an uncertain send. This avoids silent duplicate invitations if the provider succeeded before the application lost its response.

Only exact loopback proxy addresses are trusted by default. Set `TRUSTED_PROXY_IPS` to the actual reverse-proxy addresses when deployment uses a container bridge; `none` disables forwarded address trust. Broad unrestricted trust values are refused. The reverse proxy must append or replace forwarded client addresses correctly. Rate-limit tests verify distinct proxied clients and rejection of forwarded-address spoofing from untrusted peers.

## Local demo

`AMF_DEMO_MODE=true` enables fictional seeded data and the `demo:<accountId>` bearer token on a loopback-bound development server. Production refuses demo mode. Demo messages enter the outbox as previews and cannot be dispatched by the live worker. Demo invitations create a simulated identity and an `account.invite.preview` audit event without contacting the provider. Demo data is never imported automatically into an existing database. Use the explicit server configuration; there is no silent fallback from failed production authentication. Filesystem storage creates its missing parent directories on a fresh clone.

## Current limits

- Cards are recorded as externally received payments. This release does not charge cards, run payroll or replace statutory accounting.
- Staff clearance flags and expiry dates are manually maintained administrative decisions; the system does not perform safeguarding checks itself.
- Marketing broadcasts are blocked until a recorded consent and preferences workflow is implemented. Operational service notices, deduplication, acknowledgement and delivery tracking are implemented.
- Live delivery requires the independently verified AMF sender, provider credentials and an explicitly enabled worker. Native push additionally requires app-store/EAS setup and a registered device.
- A complete legal safeguarding case-management system, curriculum licensing, automatic bank reconciliation and full WordPress-content migration are outside this operating release. Public CMS content is plain text.
- Database integration and persistence are tested against PGlite locally; deployment-specific connection, backup/restore, rate limits and provider configuration must be verified against the actual AMF infrastructure before inviting real families.
