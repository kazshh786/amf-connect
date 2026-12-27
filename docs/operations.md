# AMF Connect operating runbook

This runbook describes the implemented release. Infrastructure commands should be run against a dedicated AMF environment, never against KSOS. The build has not deployed or changed the existing Al Mahdi Foundation site.

## 1. Environments

Keep development/demo, staging and production separate. Demo is an explicitly selected local mode with fictional records. It has no password-based authorization boundary and must not receive real records. Production fails startup if demo mode is enabled or its database/authentication configuration is missing.

Copy `.env.example` to `.env` for production/staging configuration. Use Node 24. The runtime, migration, bootstrap and worker scripts load this file; shell or container variables override it. Secrets belong in the VPS secret/configuration store, not in Git, browser settings or chat messages.

Use an independent AMF Supabase Auth project and PostgreSQL database. The browser/native client receives only `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. A server secret must never use a `VITE_` or `EXPO_PUBLIC_` variable. `SUPABASE_SECRET_KEY` is optional and server-only for verified account linking/invitations. Existing KSOS projects are not suitable substitutes.

## 2. Database and runtime role

1. Obtain an AMF-only PostgreSQL connection for the migration owner. Keep TLS enabled using the provider's documented connection parameters.
2. Set `AMF_MIGRATION_DATABASE_URL` to this connection and run `pnpm db:migrate --apply`. This applies the base schema, `db/curriculum.sql` and the notification tables and indexes, then applies `db/production-role.sql` **after all curriculum and notification DDL**. That final atomic step removes schema, table and sequence privileges from `PUBLIC` and any existing `anon`, `authenticated` and `service_role` roles, then grants the restricted `amf_app` group and installs its RLS policies, including for `lesson_files`. Running the migration again reapplies these protections; review future destructive migrations separately.
3. Create a dedicated login using the database administrator's secure interface and grant it membership in `amf_app`. Keep its password out of migrations and Git. Do not use a superuser or table owner for the API.
4. Set runtime `DATABASE_URL` to that dedicated login. The runtime is not permitted to run automatic production migrations. When applying SQL manually, run the base schema, `db/curriculum.sql`, notification additions, then `db/production-role.sql` last. Reapply the final privilege script after every future table or sequence creation; provider-wide default grants can apply to newly created objects, and schema-specific default-privilege revokes do not override those global grants.
5. Verify a read/write transaction using the runtime role, and verify that `anon`, `authenticated`, `service_role` and an unrelated unprivileged role cannot read the `amf` schema. The optional Supabase server credential is for Auth administration and needs no `amf` access. The API performs individual account authorization; database policies allow only the server role to access private aggregates.

The current layout stores per-module JSONB aggregates in `amf.entities`, with separate relational tables for account identity, the delivery outbox, devices, webhook processing and private curriculum files in `amf.lesson_files`. It is intended for one Madrassa. Commands use transactional consistency and optimistic schedule versions. A deployment beyond this organisation should review relational normalization and capacity before adding tenants.

## 3. First administrator and family onboarding

Create the first administrator in AMF Supabase Auth using its administrator interface. Then map that verified identity to AMF:

```sh
pnpm db:bootstrap --auth-subject VERIFIED_SUPABASE_USER_UUID --name 'Administrator name' --email 'administrator@your-domain.org' --roles admin,teacher --all-classes
```

Use the actual verified account UUID and matching email. The CLI is an infrastructure bootstrap tool, not a public signup route. Sign in through the web portal and complete authenticator enrolment. Production administrators require a verified MFA session by default.

When the bootstrap roles include `teacher`, the account and its linked staff profile are created together. That profile starts with no approved responsibilities, groups or safeguarding clearance. Review those details before assigning teaching or cover duties.

Use the Accounts section to prepare parent/teacher memberships, set appropriate roles and teaching groups, and activate/deactivate access. A membership can be prepared before linking an authentication identity. Deactivated accounts cannot use existing access tokens to call AMF and their device registrations are removed. Staff profile “active” and account “active” are separate concepts: disabling a staff profile removes teaching eligibility; account deactivation removes application access.

When invitation delivery is configured, `ALLOW_ACCOUNT_INVITES=true` enables the explicit invitation action. Keep it false during preparation. Invites are sent by the AMF Supabase Auth project, whose SMTP settings should use the verified AMF mail configuration. Set the Supabase Site URL to `https://connect.almahdifoundation.org.uk/app`. The exact allowed redirects are `https://connect.almahdifoundation.org.uk/app?invite=1` and `https://connect.almahdifoundation.org.uk/app?reset=1`. Keep public self-registration disabled unless a separately reviewed admissions workflow is added.

For staff: create the account, review the automatically created staff profile, set approved responsibilities and classes, record clearance decisions and expiry, then assign timetable duties. New profiles have no approvals or clearance by default. For parents: create the parent account, create/link the children and select one group in each applicable subject. All-class management remains explicitly reserved for administrators.

## 4. Web/API deployment on a VPS

Build and verify the source before starting production:

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
```

The production API serves `apps/web/dist`, so one service can host the portal, public pages and API. Start with `pnpm start` or use `docker compose -f deploy/compose.yml up -d --build`. The Docker service binds its host port to loopback. Configure TLS and the reverse proxy using `deploy/nginx.conf.example`; replace the hostname and certificate paths with real AMF values. Point Cloudflare/DNS at the chosen VPS after staging verification. Cloudflare Pages alone cannot run the PostgreSQL-backed Node API.

For private staging on a shared VPS, use an independent directory, environment file and Compose project name, such as `docker compose -p amf-staging -f deploy/compose.yml up -d --build`. Check the chosen host port is free; keep the container port at `5100` if changing the host mapping. Retain the loopback-only binding until a tunnel or restricted private proxy is configured. The supplied Nginx example has no staging access gate and uses the intended public hostname; do not install it unchanged for a private preview. Use a separate origin or private port, preserve bearer authentication through any access gate, and leave WordPress and public DNS unchanged during this stage.

Set `APP_ORIGIN` to the exact HTTPS origin. Configure trusted-proxy handling for the actual topology; do not blindly trust user-supplied forwarding headers. Keep the application's direct TCP port private. `/health` checks liveness; `/health/ready` queries the database and is the Docker image's health check. A successful readiness response does not replace verifying the actual runtime role and authenticated account access. Do not put private responses behind shared caching. API responses use `Cache-Control: no-store` and the web uses a restrictive content security policy.

### Private review through an SSH local forward

The preferred private review path uses Chrome on the operator's own computer and an existing authorised SSH account. Keep the VPS listener published only at `127.0.0.1:5100`, retain the configured HTTPS `APP_ORIGIN`, and leave `AMF_LOOPBACK_PREVIEW` unset or `false`. Production mode, real authentication, administrator MFA, the existing security headers, and disabled live delivery/invitations remain in place. Open the forward from that computer:

```sh
ssh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:15100:127.0.0.1:5100 YOUR_SSH_ACCOUNT@YOUR_VPS_HOST
```

Keep that terminal open and visit `http://127.0.0.1:15100/app` in Chrome on the same computer. A separate cloud browser does not share this local forward. SSH encrypts the connection between the two loopback listeners; no public DNS or reverse proxy change is needed. The application uses relative API URLs, so its API requests remain on the browser's same origin. Password sign-in needs no redirect callback; retain the configured Supabase redirects and do not request password-recovery or invitation emails through this temporary review address.

The thirteen Chromium browser checks in [CI run 52110970047](https://github.com/kazshh786/amf-connect/actions/runs/52110970047) passed with the built application served at HTTP loopback and the default Helmet headers: the test server does not enable `loopbackPreview`. The operator also entered the actual private workspace through Termius forwarding on 27 December 2026. Provider sign-in, verified TOTP and successful authenticated API responses confirmed the first administrator's access; see [the deployment record](provisioning.md#first-administrator-access-verified). Each additional teacher or parent identity still needs its own access check.

#### Optional loopback header configuration

`AMF_LOOPBACK_PREVIEW` is a separate opt-in configuration and is not enabled for the current rollout. Changing to it requires deliberate operator approval because it removes the HTTPS upgrade CSP directive and HSTS header. If separately approved for a specific private setup, use an exact HTTP loopback `APP_ORIGIN`, retain the loopback-only Docker port publication, and recreate the staging API with `AMF_LOOPBACK_PREVIEW=true`. The setting does not bind or firewall the server by itself.

This optional mode accepts only a canonical `http` origin using the exact host `localhost`, `127.0.0.1` or `[::1]`, with an optional port and trailing slash. Credentials, other paths, query strings, fragments, alternative IP notation and public hosts are rejected at startup. Other security headers, account authorization and MFA remain active, and production invitation delivery still requires an HTTPS origin. For a normal HTTPS release, leave this flag unset or `false`; if the optional mode was previously enabled, restore the HTTPS `APP_ORIGIN` and recreate the API to restore the default HTTPS headers.

Serve the existing WordPress site separately during the transition. This release's CMS is plain text. Existing media, historical pages, donation flows and redirects need a separate content inventory before the root domain is switched.

## 5. Email and mobile push

AMF needs a verified sending domain and its own Resend credentials. The existing KSOS sender is not used. Configure `RESEND_API_KEY`, `RESEND_FROM`, `RESEND_WEBHOOK_SECRET` and the HTTPS app origin. Keep `ALLOW_LIVE_DELIVERY=false` until a deliberate test with an authorised test recipient passes.

Configure the provider webhook to `https://connect.almahdifoundation.org.uk/webhooks/resend`. Enable sent, delivered, bounced, complained and failed events. Both the signing secret and a valid `RESEND_FROM` are required; otherwise the endpoint fails closed. The handler verifies the raw signed body and accepts only the configured AMF sender's mailbox before persistence. Other or missing event senders are acknowledged and ignored. Accepted payloads retain only the event type and provider email ID, omitting recipient addresses, subjects and message content. The handler saves these identifiers durably, handles replays, and reconciles events which arrive before the API has stored the provider identifier. Complaints and bounces suppress future delivery to the address on the matching AMF outbox row. Queued records snapshot their destination/content; publishing or rerunning a worker does not create duplicate recipients. See `docs/email-readiness.md` for the observed provider limits and the shared-account callback isolation that still needs confirmation.

Messages go to one email address per request, so other parents' addresses are not exposed. HTML content is escaped and a plain-text alternative is included. Service notices are available in-app immediately. A queued/sent/delivered status describes the delivery transport; only the explicit acknowledgement action indicates the recipient has acknowledged a notice.

The worker uses bounded retries with a stable provider idempotency key. Messages older than the retry window stop for review. Do not automatically recreate failed messages as new requests: review the failure and any uncertain provider outcome first. Push has different delivery guarantees; Expo tickets and receipts are tracked, and unregistered device tokens are removed. A successful push receipt is not proof that a parent saw a notification.

Native push requires real Expo/EAS project credentials plus APNs/FCM setup and a registered device. `EXPO_ACCESS_TOKEN` is server-only. Notification lock screens show a generic AMF update; child information stays in the authenticated application.

## 6. Scheduled operations

`pnpm automation` queues due reminders; `pnpm worker` processes the queue and checks receipts. Both are short-lived commands suitable for a scheduler. Run each approximately once per minute. Use `deploy/amf-automation.service`/`.timer` and `deploy/amf-deliveries.service`/`.timer` as examples. They read `/opt/amf-connect/.env`, run under the dedicated `amf` operating-system account, and prevent overlapping invocations of the same systemd unit.

Compose starts only the web/API service. The provided systemd units execute host-side `/usr/bin/node` and require Node 24, installed dependencies and the stated user/path. For a container deployment, adapt the schedules to run `node --import tsx scripts/automation.ts` and `node --import tsx scripts/deliveries.ts` inside the AMF image, or provision the documented host runtime separately. Give staging jobs distinct names and keep live delivery and invitations disabled until their authorised integration checks are complete.

Automation uses **Europe/London**, including British Summer Time. Staff confirmation requests begin at 18:00 on the configured lead day; an optional same-day reminder runs before the programme starts. Reminders stop after teaching starts. Draft editing does not hide the last published Sunday from automation. Readiness and missing-arrival summaries use actual timed slots, not a single headcount. Missing check-in raises a prompt for management; it does not automatically label a teacher a no-show.

Fees and notice acknowledgements have deduplicated reminders. Leave approval and material availability changes affect staffing immediately. Communications queued in demo remain previews and cannot be sent by the live worker.

Operations and Staff & cover use the published programme when one exists, including on native screens. Working timetable changes remain in Schedule until publication. Cover actions carry the selected programme's explicit target and captured version: published cover updates the operational programme, while working cover remains a draft. Availability and arrival are separate values; recording arrival does not make an unavailable teacher eligible for cover.

Registers also follow the published programme's date, status and scheduled groups. A draft that removes an existing class does not close its current register, and a draft that adds a class does not open a register before publication. Completed-session corrections remain subject to staff permissions. Check and publish the intended programme before asking teachers or parents to act on a changed timetable.

## 7. Native app release

Follow `apps/mobile/README.md`. Install its independent dependencies with `npm ci`. Run strict typechecking and unit tests, then export both platforms to verify the Metro application. A Metro export is not an App Store/Google Play binary. Signed builds require the Foundation's Apple Developer/Google Play and Expo project configuration, bundle/package identifiers, app icons, privacy statements and real-device notification checks.

Set `EXPO_PUBLIC_AMF_API_URL` to the HTTPS AMF API origin. It is a public address, never a credential. Web account setup/recovery completes before native sign-in. Parent/teacher users have role-appropriate native workspaces; detailed organisation setup remains easiest in the web administrator workspace.

The native administrator's operational and Teacher/Parent views use the published programme where available. Coverage and candidate results remain tied to the account, workspace, Sunday, target and version that requested them; a delayed result from a prior context cannot become an actionable cover choice. Verify this behavior on physical devices as part of release testing; automated selectors and successful platform exports do not establish a signed or installed app.

## 8. Recovery and release evidence

Use the [private application recovery runbook](../deploy/staging/recovery.md) to take an encrypted snapshot of all nine AMF tables, including uploaded lesson files, and verify it in a new isolated, disposable database. Run only the reviewed helper with the approved application and PostgreSQL images. The source server, restore server, `pg_dump` and `pg_restore` must all be version **17.12 or newer within major 17**; the default image is `postgres:17.12-bookworm`. The helper checks versions before export and resolves image tags to immutable local IDs. An older cached `postgres:17` tag is not sufficient evidence of compatibility. Never remove internal database options or weaken security settings to make a restore succeed.

The application-schema rehearsal verifies table counts, record fingerprints, account UUID links and restored RLS. For curriculum files, the manifest covers every metadata field and freshly recomputed SHA-256 and byte counts while the archive retains the complete binary contents. New exports require the nine-table v2 format. Restoring an authenticated v1 archive requires its original eight-table schema and does not apply the curriculum migration.

The first actual rehearsal passed on 27 December 2026 at 12:38:24 UTC for eight tables and 31 rows. After the additive curriculum migration, a fresh v2 rehearsal passed at **14:48:28.953185 UTC** for nine tables and 31 rows; the updated helper also restored the retained pre-migration v1 snapshot at **14:48:33.486097 UTC** for eight tables and 31 rows. Both restricted-role/RLS checks passed. The v2 receipt includes the file table with zero files and zero bytes; the v1 receipt explicitly excludes curriculum files. See [the recovery evidence](verification.md#curriculum-schema-and-legacy-compatibility) for the exact receipts and hashes.

The hosted library was empty during this verification. The separate local 8 MiB binary restore test does not establish a populated-file hosted restore, and the recovery checks do not establish deployment or browser verification of the curriculum application. Supabase Auth users, passwords, MFA, provider configuration and the protected VPS environment remain outside this backup scope. Both new receipts retain `supabaseAuthRecoveryVerified: false` and `offHostCopyVerified: false`; keep a separate verified recovery process for those components. The provider dashboard's physical backup from 27 December 2026 at 08:30:22 UTC predates the application migrations and first administrator; a dashboard listing alone is not a restore test.

Choose an AMF-controlled off-host destination, protect the encryption key separately, and agree retention before treating the local workflow as a production backup policy. The helper currently creates protected files on the VPS and is run manually; no off-host copy, key escrow or automatic application-backup schedule has been verified. Test recovery from the retained copy and escrowed key, then verify authentication linkage, schedules, guardian links, fee balances, outbox states and audit records before resuming delivery.

Before inviting real families, verify the deployed runtime role, MFA flow, role boundaries with dedicated test accounts, two-device staffing updates, email webhook outcomes, a physical iPhone and Android notification, full provider/Auth recovery and recovery from an off-host retained copy. The completed application-schema rehearsal addresses only its documented scope. Avoid live children’s records during these checks. Observe health, failed deliveries, database storage and backup completion. Keep provider credentials rotated and third-party dependencies updated through reviewed changes.

Rollback application code to the prior verified image/commit. Do not restore an older database merely to roll back a frontend: that can lose attendance and payments. Schema changes should be compatible with the current and previous application release or carry an explicit migration/recovery plan.
