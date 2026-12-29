# AMF Connect

A connected Madrassa platform for Al Mahdi Foundation: a public website, responsive staff/parent portal, API and native iOS/Android application. It is an independent project alongside KSOS. No KSOS database, credentials or production deployment are used.

## Run the working development environment

Requires Node 24 and pnpm 11.13.1.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Open **http://127.0.0.1:3000/app** for the portal or **http://127.0.0.1:3000/** for the public website. The clearly marked demonstration environment includes synthetic administrator, teacher and parent accounts. Changes persist under `.data/demo`; restarting does not reset them. Development listens on loopback. Never put real family or staff information into demo mode.

For a second, clean demonstration dataset, run `AMF_DATA_DIR=.data/another-demo pnpm dev`. The normal production entry point never silently enables demo authentication.

## The operational release

| Area                   | Implemented behaviour                                                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sunday operations      | Staffing coverage by actual duty times, separate availability and arrival, late notices, eligible cover, essential preparation tasks and live refresh                  |
| Programme builder      | Individually planned Sundays, parallel activities, lessons/Jashans/Majlis/custom events, draft/published separation, duplication and cancellation                      |
| Academic structure     | Four Urdu groups, four Arabic groups, Tarbiyah Islamic Studies bands A1–E2; each child has independent subject placements                                              |
| Staff and HR           | Staff profiles, approved roles/groups, clearance expiry, availability, check-in and leave request/approval                                                             |
| Children and registers | Guardian links, active enrolment, class registers and parent-reported absence; parents cannot mark presence                                                            |
| Accounts and access    | Admin, Teacher and Parent roles on one account, administrator all-class access, trusted membership, MFA for production administrators and account lifecycle management |
| Communications         | Audience selection, service notices, mass email queue, mobile push queue, in-app notices, acknowledgement, private adult conversations and delivery outcomes           |
| Staff email            | Personal IMAP/SMTP mailbox connection, folders/search, message reading, compose/reply/forward, attachments, encrypted AMF drafts and explicit send outcomes            |
| Fees                   | Invoices, partial/full receipt recording, immutable payment IDs, balance calculation and CSV exports                                                                   |
| Learning               | Lessons, homework, assessments and family progress views                                                                                                               |
| Curriculum planning    | Class/year lesson plans, Tarbiyah catalogue, weekly and annual planning, taught/reopen history, private files and assigned-cover handover                              |
| Public site            | Madrassa homepage and publishable CMS pages; no WordPress runtime                                                                                                      |
| Native mobile          | Expo iOS/Android source, secure sign-in/session storage, role views, notifications, schedules, registers, family fees/learning and messaging                           |
| Automation             | Confirmation reminders, readiness summary, missing-arrival alerts, acknowledgement reminders and overdue-fee reminders with deduplication                              |

Urdu and Arabic group names are provisional. The existing website's design/assets could not be reliably retrieved during this build; the evergreen/brass visual direction is a provisional AMF design, not an asserted copy of the current WordPress site.

### What the release does not claim

The source and local verification are complete for the capabilities above. Production hosting, real AMF database credentials, a verified AMF sender, live device delivery, app-store signing/distribution and actual data import remain environment-specific release work. No live parents have been emailed and no live site has been replaced by this build.

Fees are an administrative ledger: selecting “card” records an external receipt; it does not charge a card. HR is operational staffing and leave, not payroll. The clearance field records a human approval, not an automated safeguarding check. Marketing broadcasts remain blocked until consent/preferences are implemented; operational service updates are supported.

## Repository

```text
apps/web              React/Vite public site and role-based portal
apps/api              Fastify API, validation, authorization and persistence
apps/mobile           Independent Expo project with its own npm lockfile
packages/contracts    Shared TypeScript API contract/client
packages/curriculum   Supplied Tarbiyah catalogue and verified public resource links
packages/domain       Scheduling, qualification and cover rules
packages/notifications  Delivery worker, webhooks and reminder rules
db                    Private PostgreSQL schema and server-role grants
scripts               Development, migration, account bootstrap and workers
deploy                VPS container, reverse proxy and scheduler configuration
```

The web/API workspace uses pnpm. Mobile has an independent npm installation because Expo pins its own compatible React/React Native versions. Do not add mobile to the web pnpm workspace without reviewing those versions.

## Verify

```sh
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

The integration suite checks denied operations as well as successful workflows. API tests use PGlite PostgreSQL locally, including durable reopening. Browser tests run the built application against an isolated seeded API. An existing compatible Chromium may be selected with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.

For native setup, tests and export commands, see [apps/mobile/README.md](apps/mobile/README.md).

For class planning, Tarbiyah links and cover-teacher resources, see [docs/curriculum.md](docs/curriculum.md).

For Material 3 text roles, enlargement, contrast and verification boundaries, see [docs/typography.md](docs/typography.md).

For the Sunday day calendar, persistent staff panel, week navigation and lesson-plan links, see [docs/sunday-calendar.md](docs/sunday-calendar.md).

For role-based onboarding, the tutorial library, contextual help and saved progress, see [docs/onboarding.md](docs/onboarding.md).

For personal staff email, provider configuration, encrypted drafts, send outcomes and recovery boundaries, see [docs/webmail.md](docs/webmail.md).

## Production setup

Use Cloudflare and/or an AMF VPS. A single origin serving the web application and `/v1` API simplifies authentication, CORS and deployment. `connect.almahdifoundation.org.uk` is the proposed portal hostname; no DNS change has been made. Keep the public WordPress site in place until its content/assets and redirects are migrated and approved.

See [docs/operations.md](docs/operations.md) for the deployment, authentication, email, mobile and backup runbook. See [docs/backend-architecture.md](docs/backend-architecture.md) for the persistence design and authorization boundaries.

The independent **AMF Connect** Supabase project is now provisioned under **KS STUDIO** in London. Its private schema and subject/group reference data are installed. See [docs/provisioning.md](docs/provisioning.md) for verified infrastructure status and the remaining runtime, authentication and hosting access requirements.

See [docs/email-readiness.md](docs/email-readiness.md) for the verified email-account limits, AMF sender setup and callback isolation requirements before enabling live parent updates.

## Data and credentials

Use an independent AMF database and authentication project. Keep the `amf` database schema out of public Data API exposure. Migration credentials and runtime credentials are separate. Never commit `.env`, database directories, student/staff records, production exports or provider secrets. The repository's `.gitignore` and `.dockerignore` exclude local state and configuration.
