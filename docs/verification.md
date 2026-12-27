# Release verification — 27 December 2026

AMF Connect 0.2.0 was built and exercised locally with synthetic records. Its API and scheduler now also run privately on the VPS against the independent hosted database, and the first administrator's real private sign-in and TOTP MFA enrolment are verified. The public WordPress site, public DNS, KSOS services and live messaging providers were not changed.

## Automated checks

| Area                             | Passing checks | Evidence covered                                                                                                                                                                                                                           |
| -------------------------------- | -------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Core API                         |             50 | Authentication, MFA decisions, role/child/class boundaries, registers, parent absence, concurrency, independent arrival/availability, working/published staffing and cover, fee idempotency, devices, RLS and durable reopening            |
| Account and operational API      |             11 | Account versions, self-lockout prevention, deactivation, invitation reservation/uncertainty, cancellation, staffing alert deduplication and trusted-proxy rate limits                                                                      |
| Scheduling domain                |             12 | Eighteen groups, Sunday validation, overlap rules, confirmation/arrival separation, clearance and cover                                                                                                                                    |
| Email/push and automation        |             21 | Private recipients, escaping, bounded retries, changed-address suppression, signed webhook sender isolation, minimal payloads, early-event reconciliation, expired receipts, token-registration races, UK dates and reminder deduplication |
| Built web application            |             13 | Administrator modules, multi-role access, published-programme cover, independent arrival, Add Staff onboarding, parent acknowledgement/absence, Jashan publish/export/cancel, partial payments, broadcasts, accounts and phone navigation  |
| Native selectors/session storage |             12 | UK dates, published-programme selection, cover targets and captured versions, stale request contexts, role presentation, links, integer balances, secure chunked storage and failed-write recovery                                         |
| Initial-account bootstrap        |              1 | Atomic administrator/teacher creation, unapproved staff defaults, duplicate identity/email rollback and parent access limits                                                                                                               |
| Migration privileges             |              1 | Final revokes after notification DDL, permissive provider defaults, BYPASSRLS client denial, server writes, absent provider roles and repeated application                                                                                 |

Root and native strict TypeScript checks pass. The Vite production build passes, and a frozen pnpm installation succeeds. A production dependency audit found no known reported vulnerabilities at verification time; this is not a guarantee about all security properties. Production web screenshots were inspected at desktop width and a 390-pixel phone viewport, with no JavaScript runtime errors during capture.

Both native iOS and Android Metro/Hermes exports were completed, approximately 2.4 MB per platform. These are application bundles, not signed store binaries.

The initial integrated release passed both GitHub Actions jobs, including 72 backend/domain/delivery checks, ten browser checks and eight native checks: [verified initial build](https://github.com/kazshh786/amf-connect/actions/runs/52089171459). After the hosted-database and email-isolation changes, the expanded **77-check backend/domain/delivery suite**, strict TypeScript and production web build passed locally. Continuous integration for those changes is available in [PR #2 checks](https://github.com/kazshh786/amf-connect/pull/2/checks). Subsequent changes to credentials or infrastructure require their own staging checks.

The deployment-helper release passed all three jobs in [GitHub Actions run 52098895064](https://github.com/kazshh786/amf-connect/actions/runs/52098895064): web/API, native, and the production-container integration job. The application checks comprise 77 backend/domain/delivery checks, ten browser checks and eight native checks, for 95 in total. The container integration job additionally builds the actual Docker image and exercises it against PostgreSQL 17 using a restricted runtime role.

The account-test fixture now retains at most two real PGlite engines and restores all persisted SQL tables before reuse. Every setup still creates a fresh Fastify application. This avoids repeated WASM initialization that caused a Node 24 test-runtime crash while preserving all eleven original account test bodies and assertions.

The first-administrator update passed all three jobs in [CI run 52102233283](https://github.com/kazshh786/amf-connect/actions/runs/52102233283): 79 backend/domain/delivery checks, eleven browser checks, eight native checks, both platform exports, and the production-container integration job. This is 98 application checks plus the container integration. New coverage verifies atomic administrator/teacher profile creation, rejection of public origins for the optional loopback setting, retained MFA and invitation restrictions, and sign-out from the membership-error screen.

The Sunday operations update in [PR #6](https://github.com/kazshh786/amf-connect/pull/6) passed all three jobs in [CI run 52108558576](https://github.com/kazshh786/amf-connect/actions/runs/52108558576). Its **113 application checks** comprise 92 backend/domain/delivery checks, thirteen browser workflows and eight native checks. The native exports and production-container integration also passed. The verified source head was `9e900fc`; it was merged at `8cda19c`. The added checks exercise independent availability and arrival, explicit working/published cover targets, preserving draft edits while applying live cover, role-specific snapshot access, and the primary Add Staff flow.

The encrypted recovery workflow in [PR #7](https://github.com/kazshh786/amf-connect/pull/7) passed all three jobs in [CI run 52109905538](https://github.com/kazshh786/amf-connect/actions/runs/52109905538) and was merged at `f387803`. That run passed 96 backend/domain/delivery/recovery checks, thirteen browser workflows and eight native checks, plus twelve Python orchestration checks, both native exports and the production-container integration. The actual hosted recovery evidence below is separate from these synthetic automated checks.

The native staffing and published-register correction in [PR #8](https://github.com/kazshh786/amf-connect/pull/8), application commit `ae314f5`, passed all three jobs in [CI run 52110970047](https://github.com/kazshh786/amf-connect/actions/runs/52110970047). The run passed **100 backend/domain/delivery/recovery Node checks, thirteen browser workflows, twelve native checks and twelve Python checks**. Both native exports, strict TypeScript and the production-container integration also passed; each platform export contained 723 modules. The four new API cases cover published/draft register isolation, date and closure handling, and role boundaries. The four new native cases cover programme selection, explicit targets, captured versions and stale request contexts. This evidence verifies the source and exported bundles; it does not establish physical-device behavior or a signed native release.

The curriculum release's final automated run, source head, reviewed VPS image
and private application rollout receipt are recorded in
[PR #9](https://github.com/kazshh786/amf-connect/pull/9). Its recovery evidence is
recorded separately below. See the [curriculum guide](curriculum.md) for the
class/year, cover, file and catalogue boundaries.

## Implementation defects corrected during review

- Delayed responses from a previous browser identity no longer replace the current account's workspace.
- Staff availability updates no longer publish draft checklist definitions.
- Editing a Sunday does not stop reminders for its still-published programme.
- Automatic confirmation reminders stop when Sunday teaching starts.
- Account email changes suppress stale queued destinations.
- Unmatched webhook events and expired push receipts cannot starve legitimate outcomes.
- Delayed invalid-device receipts cannot erase a newer registration for the same phone.
- Receipt-level push rate limits retry within bounded count/time limits.
- Empty programmes do not display a false positive staffing-success message.
- Small muted text and operational status colours were darkened to readable contrast.
- Demo startup ignores inherited live connection credentials and rejects external database connections.
- Production migrations revoke provider creation defaults after every table has been created, including notification tables, then grant only the application server group.
- Email webhooks verify the exact configured AMF sender before persistence and retain only the event type and provider email identifier. Unrelated sender metadata is discarded; valid early events still reconcile.
- Changing availability no longer resets a teacher's recorded arrival. An unavailable teacher remains unavailable for coverage even if their arrival is recorded.
- Operations and Staff & cover use the published programme when one exists. Live cover updates that snapshot while preserving separate draft changes; explicit working cover stays in the draft and queues no cover email.
- Add Staff opens account creation with Teacher selected and creates an unapproved staff profile atomically. Existing account linking excludes accounts already attached to staff profiles.
- Native operations, Sunday selection and administrator Teacher/Parent views now use published programmes consistently. Explicit cover targets and snapshot versions keep draft work separate, and delayed coverage or candidate requests cannot become actionable in a different account, workspace or Sunday.
- Registers validate their date, status and scheduled groups against the published programme whenever one exists. Unpublished class removal no longer blocks an existing register, and unpublished class additions do not open a register early. Completed-session staff corrections and guardian/class permissions remain intact.

## Private staging checks

The initial image `amf-connect-staging:2083e61` was built on the actual VPS and started as separate API and scheduler containers. At that first service start, the host checkout was at `276876c`; its later helper and documentation changes did not change the application in that image. The API publishes only host `127.0.0.1:5100`. Both containers run as a non-root user with read-only filesystems, dropped capabilities and resource limits. Existing unrelated containers remained running, with their existing health checks still healthy.

The actual `amf_staging_runtime` database login was verified from the VPS. It inherits the application group's data access but has no application-object ownership, superuser, RLS bypass, database/role creation or replication privileges. The connection verifies the provider certificate and hostname using the official CA. A read/write transaction exercised insert, update and delete, then rolled back; the metadata revision was unchanged and the temporary probe entity was absent afterwards.

Local readiness returned HTTP 200, unauthenticated bootstrap returned HTTP 401, and the portal document returned HTTP 200. The API runs in production mode with demo disabled, zero demo accounts and administrator MFA required. The scheduler is running; its observed cycle queued and processed zero messages, and external delivery remains disabled. Invitations also remain disabled. The initial hosted post-start check found no users or memberships, an empty outbox and 22 reference entities. The first administrator was subsequently created and linked as recorded below.

The first explicitly approved update applied `amf-connect-staging:4e323c5` to both AMF containers. On 27 December 2026 at **12:32:29 UTC**, the Sunday operations update replaced it with `amf-connect-staging:9e900fc`, image ID `sha256:8b43bd385a4bd78aa93ec55a57be8b76e9792b3dae51ffff4511af7523ee9ef8`. That release passed readiness, anonymous-access denial and portal checks, and its image was used for the recovery rehearsal recorded below.

The native staffing and published-register correction was then built on the VPS and applied on **27 December 2026 at 12:50:59 UTC**. At that update, both the API and scheduler ran **`amf-connect-staging:ae314f5`**, image ID `sha256:6691fbc093f97d1a30e232f6c38180fe506ad6f539565eaab11f01f1ff41a524`. The API was healthy and the scheduler was running. Post-update readiness returned HTTP 200, unauthenticated bootstrap HTTP 401 and the portal HTTP 200. The previous `9e900fc` containers were retained stopped for rollback.

The protected environment file's hash and HTTPS headers were unchanged. HSTS, the HTTPS upgrade CSP directive, the configured HTTPS origin and the private `127.0.0.1:5100` listener are preserved; the loopback header-changing option remains disabled. Live delivery and invitations remain disabled. A fresh database read confirmed one version-one draft with nine activities and 28 teaching slots, zero published programmes, zero outbox records and zero pupils. The operator's contact address and operating times remain intact. This update made no schema migration, public-site, DNS or KSOS change and did not publish the draft.

The operator created one confirmed Auth identity, which was linked to an active administrator/teacher membership with all-class access and one staff profile. The stored identity/email match and role settings were verified. Staff approvals and clearance remain unset.

On 27 December 2026, the operator confirmed workspace access after following the Termius private-forwarding instructions. A fresh provider check recorded sign-in at **12:03:31 UTC**, a TOTP factor with status `verified` updated at **12:04:10 UTC**, and the confirmed identity's active administrator/teacher membership with `allClasses=true`. Scoped API logs showed bootstrap returning HTTP 403 before MFA and two HTTP 200 responses after MFA. Personal email addresses and account identifiers are omitted from this public record.

This verifies the first administrator's real private sign-in and MFA, alongside the database connection and private service operation. It does not establish separate teacher or parent access, native-device access or an HTTPS application gateway. See [provisioning.md](provisioning.md) for the deployment record and remaining access work.

## Backup and recovery evidence

The provider dashboard showed a managed physical backup dated **27 December 2026 at 08:30:22 UTC**. That backup predates the application migrations and first administrator, so it is not evidence that those later changes can be recovered. No provider restore was performed.

The [private application recovery workflow](../deploy/staging/recovery.md) completed successfully on **27 December 2026 at 12:38:24 UTC**, with exit code zero. It exported one consistent snapshot through the restricted runtime role, encrypted it, authenticated the encrypted archive and restored it into a new isolated PostgreSQL 17.12 container. All **eight tables and 31 rows** matched the source manifest, including complete-row hashes and schema fingerprints, and restricted-role access and RLS verification passed. The encrypted backup's SHA-256 is `f91d64d9a83532d3973eb6f19c8e4d4daf96b0be44d6fcf221f8916372f20123`.

The rehearsal used the same `9e900fc` application image recorded above and the official `postgres:17.12-bookworm` image, resolved locally to `sha256:41bd62b1c39c6fc5d2d7d29f684f5a0039f7ffecd215e31a92a807494c201b09` (repository digest `postgres@sha256:b05ed042e6779f57c6a9b67eb475035c254a7ac8b6dfb1280491aa5bd83da3b8`). Initial attempts failed because the cached PostgreSQL 17.10 image could not restore the source's internal `pg_attver` attribute option. Using matching 17.12 dump and restore tools resolved that compatibility issue; no archive options or source security settings were removed. Version checks now require `pg_dump`, `pg_restore`, the source server and the restore server to be version 17.12 or newer within major 17. Twelve focused Python checks and four Node recovery checks passed locally.

The post-rehearsal inspection found no remaining recovery containers. The private API was healthy and the scheduler remained running on `9e900fc`, with only `127.0.0.1:5100` published. The application still held one working draft, no published programmes, eighteen groups, three subjects and one staff profile; no family records had been loaded.

### Curriculum schema and legacy compatibility

The additive curriculum migration completed at **14:39:26 UTC** on 27 December 2026, as recorded in [the database deployment history](provisioning.md#applied-database-work). It added the ninth private table and reapplied the final grants and revokes. Existing account and entity payload digests were preserved, and no plans or files were seeded.

The updated recovery helper then completed both a fresh v2 rehearsal and a restore of the retained pre-migration v1 snapshot:

| Snapshot                            | Completion time (UTC)         | Tables | Rows | Curriculum file receipt                   |
| ----------------------------------- | ----------------------------- | -----: | ---: | ----------------------------------------- |
| v2, after curriculum migration      | `2026-12-27T14:48:28.953185Z` |      9 |   31 | `included: true`, `count: 0`, `bytes: 0`  |
| v1, retained pre-migration snapshot | `2026-12-27T14:48:33.486097Z` |      8 |   31 | `included: false`, `count: 0`, `bytes: 0` |

The encrypted archive SHA-256 values are:

- v2: `b56974cc5670485af7533877dadee18a3991bab99fbc862d45447dc3e9b15d58`.
- Retained v1: `b7e8167113a00d74c9d1a5df519f9b2f9b4a890fa7e421467d333014801dd6bb`.

The helper runtime used image `bf0c384`, resolved to `sha256:21105c4d3405309eee64da7be63c2497604ac871c9e4b1757b85dbbabe8d7a53`, with the same official PostgreSQL 17.12 image and repository digest recorded above. Both receipts passed the schema/data comparison and restricted-role/RLS checks. The v1 result verifies that the updated helper still restores the earlier eight-table format without adding the curriculum table.

The hosted v2 library was empty. This proves restoration of the nine-table schema and its current records, including the empty file table; it does not prove a populated-file hosted restore. Separate local tests restored an 8 MiB synthetic binary file into an isolated in-memory database, verified its bytes under the restricted reader, and detected content and metadata changes. Those local tests use PGlite's snapshot format, not the hosted PostgreSQL logical archive. At these recovery checks, deployment and browser verification of the curriculum application were still pending.

These completed rehearsals establish recovery of the **AMF application schema** and its account-to-Auth UUID links. They do not establish recovery of Supabase Auth users or MFA, provider settings or the VPS environment. The receipts explicitly record `supabaseAuthRecoveryVerified: false` and `offHostCopyVerified: false`. The encrypted backups and key remain local to the VPS, and no automatic application-backup schedule, off-host retention or separate key escrow has been established.

## Release boundaries

The first administrator's private sign-in and MFA and the isolated AMF application-schema restore are complete. Separate teacher and parent sign-ins and their deployed role boundaries, an HTTPS application gateway, the AMF sender domain, live email, physical-device push, signed native binaries, app-store submission, provider/Auth recovery and off-host backup recovery remain unverified. The hosted database connection, runtime role, catalog grants, RLS policies and public Data API exclusion have been verified separately as recorded above. Email/push provider tests still use injected responses; their live integration checks require authorised test accounts and delivery configuration.

The operator's actual operating times, contact address and first Sunday timetable have been saved through validated application commands. The programme remains a draft with nine activities and 28 unassigned teaching duties across its class sessions; that is not a requirement for 28 distinct people. Its Quran lesson uses the existing four Arabic groups. Staff, pupil and guardian rosters, teaching approvals, room allocations and supervision requirements still need to be supplied or reviewed. No draft publication or live communication occurred during configuration.

The exact original WordPress document root has been identified, but read access was denied. Its original brand assets, media, content and redirects have not been migrated. The new Madrassa homepage is implemented with a provisional visual direction. Fee payments are recorded receipts, not card charges; operational HR does not include payroll; marketing delivery is blocked until consent management is added.
