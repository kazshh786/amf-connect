# AMF hosted environment — 27 December 2026

The independent AMF Supabase project is initialized, and the web/API service and scheduler are running privately on the existing VPS. The dedicated database login and local service checks have passed. The first confirmed administrator identity is linked to an active administrator/teacher membership with access to all classes, and real private sign-in and TOTP MFA enrolment are now verified.

## Project

| Setting                     | Verified value                                                             |
| --------------------------- | -------------------------------------------------------------------------- |
| Organisation                | KS STUDIO                                                                  |
| Project                     | AMF Connect                                                                |
| Project reference           | `qasgliawnpetgdxmevch`                                                     |
| Region                      | London, `eu-west-2`                                                        |
| Project status              | `ACTIVE_HEALTHY`                                                           |
| PostgreSQL                  | 17.12                                                                      |
| API URL                     | `https://qasgliawnpetgdxmevch.supabase.co`                                 |
| Dashboard                   | [AMF project](https://supabase.com/dashboard/project/qasgliawnpetgdxmevch) |
| Approved provisioning quote | US$10 monthly; usage-dependent charges are separate                        |

AMF has its own database, authentication project and API keys. KSOS resources were not modified. The existing WordPress website and DNS are unchanged.

## Applied database work

Supabase migration history records:

| Version          | Migration                                            |
| ---------------- | ---------------------------------------------------- |
| `20261227094548` | `amf_private_application_schema`                     |
| `20261227094604` | `amf_notification_schema_and_private_access`         |
| `20261227094748` | `amf_restricted_server_access_and_recipient_indexes` |
| `20261227105529` | `amf_staging_runtime_role`                           |
| `20261227105805` | `amf_enable_passwordless_runtime_login_setup`        |
| `20261227143926` | `amf_private_curriculum_and_lesson_files`            |

The database contains nine private application tables: `accounts`, `entities`, `metadata`, `outbox`, `push_devices`, `push_tickets`, `email_suppressions`, `webhook_events` and `lesson_files`.

The curriculum migration was applied atomically on 27 December 2026 at 14:39:26 UTC,
after a fresh encrypted snapshot. It extends the entity-kind constraint for
`lessonPlans`, adds private binary resource storage and reapplies the final role
grants and provider revokes. The schema version is now 2. All existing account and
entity payload digests matched before and after migration. No plans or files were
seeded, and the working Sunday remained unpublished. A real restricted-runtime
transaction verified binary insert/read/update and parent-plan deletion cascade,
then rolled back with no probe records remaining.

Only reference data was initially initialized: three subjects, four Urdu groups, four Arabic groups, Islamic Studies bands A1/A2/B1/B2/C1/C2/D1/D2/E1/E2, and the organisation settings. The initial post-start check found 22 reference entities and an empty outbox, before the first administrator and linked staff profile were created as recorded below. The operator subsequently supplied the real contact address, operating hours and first Sunday timetable. Those settings and an unpublished nine-activity programme are now saved through the application's validated commands. Quran uses the four Arabic groups; both Islamic Studies blocks use the ten Tarbiyah bands; Urdu uses its four groups. Teaching duties remain unassigned, supervision requirements await review, and no family roster was imported by this setup. The draft was not published and no messages were queued. Private timetable details are retained in the application rather than this public deployment record.

## Verification completed

- All nine tables have row level security enabled and an `amf_backend` policy restricted to `amf_app`.
- The application group has the required schema and data privileges. It cannot log in, create databases or roles, replicate, bypass RLS, or act as a superuser. It owns no application table.
- `anon`, `authenticated` and `service_role` have no schema usage, data privileges or inherited `amf_app` access.
- An actual HTTPS request using the project's enabled modern publishable key was rejected with HTTP 406 / `PGRST106` for the `amf` schema. This verifies that the private schema is not exposed through the public Data API.
- The recipient/account foreign-key indexes are installed. Final provider privilege revokes and application grants are applied by `pnpm db:migrate --apply` after all base, curriculum and notification DDL, including `lesson_files`.
- The initial security, performance and health checks completed without warning or critical findings. The later post-curriculum security check reported one Auth configuration warning: leaked-password protection is disabled. No private-table policy finding was reported. Review [Supabase's leaked-password protection setting](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) before inviting families; the documentation places it on Pro and above. No plan upgrade or Auth configuration change was made. Initial informational notices also concerned unused indexes and Auth's fixed ten-connection allocation; see [Supabase production guidance](https://supabase.com/docs/guides/deployment/going-into-prod).
- A focused local PostgreSQL privilege regression verifies that permissive provider defaults are removed, including for a role with `BYPASSRLS`, while the server role retains working read/write access. Repeated application and databases without Supabase roles are covered.
- An earlier hosted `SET ROLE amf_app` probe was rejected because the connector's session does not have permission to assume that role. No probe data remained and the connector's privileges were not expanded. The actual dedicated runtime login has now been tested separately from the VPS, with verified TLS and a successful rolled-back read/write transaction.

The API URL and modern publishable key are in an ignored local `.env` with mode `0600`; that local file contains no database credential or server Auth secret. The VPS uses a separate protected `.env.staging`, also mode `0600`, containing its runtime database connection. Live delivery and invitations remain disabled. Credentials are not committed to this repository.

## Authentication and connection configuration

The AMF dashboard is accessible and the following settings were saved and checked on 27 December 2026:

- Default site URL: `https://connect.almahdifoundation.org.uk/app`.
- Allowed redirects: `https://connect.almahdifoundation.org.uk/app?invite=1` and `https://connect.almahdifoundation.org.uk/app?reset=1`. No wildcard redirects were added.
- Public signup is disabled. Anonymous sign-in and manual identity linking remain disabled; email confirmation remains enabled.
- TOTP authenticator factors are enabled. The provider's limit on unverified AAL1 sessions is enabled. Application administrators must also complete the API's MFA requirement.

The dashboard's actual session-pooler endpoint is `aws-1-eu-west-2.pooler.supabase.com:5432`, database `postgres`. The VPS uses this IPv4 endpoint with the dedicated pooler username `amf_staging_runtime.qasgliawnpetgdxmevch`; the authenticated PostgreSQL role is `amf_staging_runtime`. The migration-owner example is not used by the application. The operator set the role's password through the dashboard and entered it directly into the secure server input. The preparation helper consumed the temporary password variable into the protected runtime connection without displaying the secret.

These Auth settings prepare the intended origin. The hostname has not been published and no invitation has been sent. The operator created the first login directly through the Auth dashboard.

## Private staging deployment

The operator enrolled the existing VPS and enabled a single writable application directory, `/opt/amf-connect-staging`. At the first private service start, its `app` checkout was at `276876c` and the image was `amf-connect-staging:2083e61`, built and verified on that host. The later checkout added deployment helpers and documentation without changing the application in that image. The protected `.env.staging` is outside the build context, mode `0600`.

The dedicated `amf_staging_runtime` login inherits `amf_app` access and has a 15-connection limit. Both catalog inspection and the actual authenticated runtime probe confirmed no superuser, RLS bypass, database/role creation or replication privileges, and no ownership of AMF objects. Neither role-provisioning migration contains a password.

SSL enforcement is enabled for the AMF database. The project's official CA certificate was downloaded from the dashboard's certificate link into `supabase-ca.crt` and mounted read-only in the containers. The runtime connection uses `sslmode=verify-full` with that CA. The initial transport check verified the certificate chain and pooler hostname using TLS 1.3. The subsequent authenticated probe confirmed a verified encrypted connection, read access, and insert/update/delete access. Its transaction was rolled back; the metadata revision was unchanged and no probe entity remained.

The host has Docker but no Compose plugin, so `deploy/staging/start.sh` started separate API and scheduler containers using plain Docker. The API binds only host `127.0.0.1:5100`; the scheduler publishes no host port. Both run as the non-root `node` user with read-only filesystems, dropped capabilities and resource limits. The API is limited to one CPU and 1 GiB memory; the scheduler to half a CPU and 256 MiB. Existing containers and services were left in place.

The following checks passed after startup:

| Check                                        | Observed result                                                   |
| -------------------------------------------- | ----------------------------------------------------------------- |
| API container                                | Running; Docker health check healthy                              |
| Scheduler container                          | Running                                                           |
| Local `/health/ready`                        | HTTP 200, including a database query                              |
| Local `/v1/bootstrap` without authentication | HTTP 401                                                          |
| Local `/app`                                 | HTTP 200                                                          |
| Runtime mode                                 | Production configuration; demo disabled and zero demo accounts    |
| Administrator MFA                            | Required                                                          |
| Invitations and external deliveries          | Disabled                                                          |
| Scheduler cycle                              | Zero reminders queued; zero messages processed; delivery disabled |
| Existing unrelated containers                | Still running; their existing health checks remained healthy      |

The scheduler runs automation and delivery processing sequentially with a 60-second interval. The legacy Compose and systemd examples are alternatives, not additional jobs to install alongside it. These local HTTP checks establish service readiness. The subsequent private administrator sign-in is recorded below; an HTTPS application gateway has not been established. See [operations.md](operations.md) for the credential and release gates.

## Approved update and first administrator

After explicit operator approval for a brief private-service restart, image `amf-connect-staging:4e323c5` was applied to both AMF containers. Its source tree was merged in [PR #5](https://github.com/kazshh786/amf-connect/pull/5) at `91c5755` after all three [CI jobs](https://github.com/kazshh786/amf-connect/actions/runs/52102233283) passed. The image also built successfully on the actual VPS. The previous containers are retained stopped under names ending in `-before-4e323c5` for rollback.

The protected environment file was not changed. The configured HTTPS origin, HSTS and HTTPS upgrade CSP directive are preserved, and `AMF_LOOPBACK_PREVIEW=false` is enforced. The API still publishes only host loopback port 5100. Post-update checks again returned readiness 200, unauthenticated bootstrap 401 and portal 200; the API is healthy, the scheduler is running, and unrelated services remain running.

The operator’s newly created, email-confirmed Supabase identity was matched to its actual UUID and email, then linked through the restricted runtime to an active `admin,teacher` membership with `allClasses=true`. Exactly one linked staff profile was created atomically. Its approved responsibilities/groups remain empty and safeguarding clearance remains false until actual decisions are supplied. Identity/email matching was verified and no messages were queued. Personal account identifiers are omitted from this public record.

### First administrator access verified

On 27 December 2026, the operator confirmed entry to the workspace after following the Termius private-forwarding instructions. A fresh provider check recorded sign-in at **12:03:31 UTC** and a TOTP factor with status `verified`, updated at **12:04:10 UTC**. The confirmed identity remained linked to the active administrator/teacher membership with access to all classes. Scoped API logs showed bootstrap returning HTTP 403 before MFA, followed by two HTTP 200 responses after MFA.

Together, the operator confirmation, provider state and API responses verify real private access and MFA for the first administrator. Separate teacher and parent logins, their deployed access boundaries, and native-device access still require their own checks. Public signup, invitations and external delivery remain disabled.

## Sunday operations update

The updated Add Staff flow, separate availability and arrival values, and published-programme staffing controls were verified in [PR #6](https://github.com/kazshh786/amf-connect/pull/6). All three jobs in [CI run 52108558576](https://github.com/kazshh786/amf-connect/actions/runs/52108558576) passed: 92 backend/domain/delivery checks, thirteen browser workflows and eight native checks, plus both native exports and the production-container integration. The source head `9e900fc` was merged at `8cda19c`.

That private rollout completed on **27 December 2026 at 12:32:29 UTC**. It applied `amf-connect-staging:9e900fc`, image ID `sha256:8b43bd385a4bd78aa93ec55a57be8b76e9792b3dae51ffff4511af7523ee9ef8`, to both the API and scheduler, using the verified source built on the VPS. The previous `4e323c5` containers were retained stopped under names ending in `-before-9e900fc` for rollback.

The protected environment file's hash was unchanged. Post-update checks returned readiness HTTP 200, unauthenticated bootstrap HTTP 401 and portal HTTP 200. The API still publishes only `127.0.0.1:5100`; the HTTPS origin, HSTS, HTTPS upgrade CSP directive, production mode, required administrator MFA and disabled loopback-preview setting are preserved. Live delivery and invitations remain disabled. This update made no schema migration, public-site, DNS or KSOS change and did not publish the draft programme.

## Native staffing and register update

The follow-up correction in [PR #8](https://github.com/kazshh786/amf-connect/pull/8), application commit `ae314f5`, makes native staffing and role views follow the published programme and validates registers against its date, status and groups. All three jobs in [CI run 52110970047](https://github.com/kazshh786/amf-connect/actions/runs/52110970047) passed: 100 backend/domain/delivery/recovery Node checks, thirteen browser workflows, twelve native checks and twelve Python checks. Strict TypeScript, both native exports and the production-container integration also passed. These exports remain unsigned application bundles.

The separate VPS image build succeeded at **12:49:59 UTC** on 27 December 2026. The private rollout completed at **12:50:59 UTC**. At that update, both the API and scheduler ran **`amf-connect-staging:ae314f5`**, image ID `sha256:6691fbc093f97d1a30e232f6c38180fe506ad6f539565eaab11f01f1ff41a524`. The API was healthy and the scheduler was running. The previous `9e900fc` containers were retained stopped under names ending in `-before-ae314f5` for rollback.

Readiness returned HTTP 200, unauthenticated bootstrap HTTP 401 and the portal HTTP 200. The protected environment hash and HTTPS headers are unchanged. The listener remains private at `127.0.0.1:5100`, and live delivery and invitations remain disabled. No schema migration, public-site, DNS or KSOS change accompanied this update.

A fresh database read confirmed one version-one draft containing nine activities and 28 teaching slots, zero published programmes, zero outbox records and zero pupils. The operator's contact address and operating times are intact. The private programme remains unpublished; signed native distribution and physical-device checks remain pending.

## Curriculum application release record

The curriculum update adds separate class/year lesson plans, teaching completion,
private resources, annual planning and timetable access in the web and native
clients. [PR #9](https://github.com/kazshh786/amf-connect/pull/9) records the latest
source head, automated check run, reviewed VPS image and private rollout outcome.
The [curriculum guide](curriculum.md) describes the teacher, administrator and
cover workflows. The schema migration and recovery rehearsals documented here
are separate from activation of the API and scheduler; use the PR's release
receipt to confirm the application version currently applied.

## Backup and recovery status

The Supabase dashboard showed a managed physical backup from **27 December 2026 at 08:30:22 UTC**. It predates the application migrations and first administrator. No provider restore has been attempted, and the backup listing does not establish recovery of the current authentication state.

The [private recovery workflow](../deploy/staging/recovery.md) passed on **27 December 2026 at 12:38:24 UTC** with exit code zero. A fresh encrypted snapshot was restored into an isolated disposable PostgreSQL 17.12 container, and all eight tables and 31 rows matched the source manifest. Restricted-role access and restored RLS also passed. The matching 17.12 dump and restore tools replaced an older cached 17.10 image that had rejected the source's `pg_attver` attribute option. The helper now enforces a minimum of 17.12 within major 17 for the source, target and client tools.

The post-rehearsal host check found no recovery containers left behind, the API healthy and the scheduler running on the then-current `9e900fc` image, with only the private loopback port published. That application read confirmed one working draft, no published programmes, eighteen groups, three subjects, one staff profile and no family records. See [verification.md](verification.md#backup-and-recovery-evidence) for the encrypted backup hash, exact image IDs and focused test evidence. The later `ae314f5` application update did not rerun or change this recovery evidence.

After the curriculum migration, the updated helper completed a fresh **v2** rehearsal at **14:48:28.953185 UTC** on 27 December 2026: nine tables and 31 rows matched, with `curriculumFiles` reporting `included: true`, `count: 0` and `bytes: 0`. It also restored the retained pre-migration **v1** snapshot at **14:48:33.486097 UTC**: eight tables and 31 rows matched, with `included: false`, `count: 0` and `bytes: 0`. Both restricted-role/RLS checks passed. The helper used image `bf0c384` and the same official PostgreSQL 17.12 image as the earlier rehearsal; exact image and archive hashes are recorded in [the recovery evidence](verification.md#curriculum-schema-and-legacy-compatibility).

The v2 result covers the migrated schema with an empty private file library. A populated-file hosted restore has not been demonstrated; the 8 MiB synthetic binary restore was a separate isolated local test. At these checks, the curriculum application's deployment and browser verification remained pending. Running its image as a recovery helper was not an API or scheduler rollout.

These rehearsals cover the application schema and preserved account UUID links. Both new receipts retain `supabaseAuthRecoveryVerified: false` and `offHostCopyVerified: false`. Supabase Auth/MFA recovery and off-host recovery remain unverified. The encrypted files and key remain local to the VPS; off-host retention, separate key escrow and an automatic application-backup schedule have not been established.

## Remaining access and deployment work

1. Verify deployed teacher and parent role boundaries with authorised test accounts, and complete provider/Auth recovery and off-host backup arrangements before loading family records. The completed administrator sign-in and application-schema rehearsal do not replace these checks.
2. Obtain the staff, pupil and guardian rosters, review teaching eligibility and supervision requirements, and allocate the saved draft programme. Operating times, the contact address and the first Sunday timetable have been supplied and configured.
3. Complete the original site's brand, content and redirect inventory before any root-domain migration. The exact WordPress document root has been identified, but read access was denied, so asset and content migration remain pending.
4. Configure the AMF sender and test authorised delivery separately. Native signing, app-store release and physical-device notification checks remain release work. Keep live delivery and invitations disabled until their integration checks are authorised and complete.
5. Establish and verify the HTTPS application gateway before public release, while retaining the private API listener. The example public Nginx vhost is not a private staging gate. This repository's GitHub workflow verifies builds; it does not deploy them.

See [operations.md](operations.md) for the runbook and [verification.md](verification.md) for the application test evidence and release boundaries.
