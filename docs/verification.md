# Release verification — 27 December 2026

AMF Connect 0.2.0 was built and exercised locally with synthetic records. Its API and scheduler now also run privately on the VPS against the independent hosted database, and the first administrator's real private sign-in and TOTP MFA enrolment are verified. The public WordPress site, public DNS, KSOS services and live messaging providers were not changed.

## Automated checks

| Area                             | Passing checks | Evidence covered                                                                                                                                                                                                                           |
| -------------------------------- | -------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Core API                         |             33 | Authentication, MFA decisions, role/child/class boundaries, register authority, parent absence, optimistic concurrency, draft isolation, cover eligibility, fee idempotency, device ownership, RLS and durable local reopening             |
| Account and operational API      |             11 | Account versions, self-lockout prevention, deactivation, invitation reservation/uncertainty, cancellation, staffing alert deduplication and trusted-proxy rate limits                                                                      |
| Scheduling domain                |             12 | Eighteen groups, Sunday validation, overlap rules, confirmation/arrival separation, clearance and cover                                                                                                                                    |
| Email/push and automation        |             21 | Private recipients, escaping, bounded retries, changed-address suppression, signed webhook sender isolation, minimal payloads, early-event reconciliation, expired receipts, token-registration races, UK dates and reminder deduplication |
| Built web application            |             11 | Administrator modules, multi-role access, absence-to-cover, parent acknowledgement/absence, Jashan publish/export/cancel, partial payments, broadcast previews, account archive, delayed identity responses and phone navigation           |
| Native selectors/session storage |              8 | UK dates, cancelled-session selection, role presentation, links, integer balances, secure chunked storage and failed-write recovery                                                                                                        |
| Initial-account bootstrap        |              1 | Atomic administrator/teacher creation, unapproved staff defaults, duplicate identity/email rollback and parent access limits                                                                                                               |
| Migration privileges             |              1 | Final revokes after notification DDL, permissive provider defaults, BYPASSRLS client denial, server writes, absent provider roles and repeated application                                                                                 |

Root and native strict TypeScript checks pass. The Vite production build passes, and a frozen pnpm installation succeeds. A production dependency audit found no known reported vulnerabilities at verification time; this is not a guarantee about all security properties. Production web screenshots were inspected at desktop width and a 390-pixel phone viewport, with no JavaScript runtime errors during capture.

Both native iOS and Android Metro/Hermes exports were completed, approximately 2.4 MB per platform. These are application bundles, not signed store binaries.

The initial integrated release passed both GitHub Actions jobs, including 72 backend/domain/delivery checks, ten browser checks and eight native checks: [verified initial build](https://github.com/kazshh786/amf-connect/actions/runs/52089171459). After the hosted-database and email-isolation changes, the expanded **77-check backend/domain/delivery suite**, strict TypeScript and production web build passed locally. Continuous integration for those changes is available in [PR #2 checks](https://github.com/kazshh786/amf-connect/pull/2/checks). Subsequent changes to credentials or infrastructure require their own staging checks.

The deployment-helper release passed all three jobs in [GitHub Actions run 52098895064](https://github.com/kazshh786/amf-connect/actions/runs/52098895064): web/API, native, and the production-container integration job. The application checks comprise 77 backend/domain/delivery checks, ten browser checks and eight native checks, for 95 in total. The container integration job additionally builds the actual Docker image and exercises it against PostgreSQL 17 using a restricted runtime role.

The account-test fixture now retains at most two real PGlite engines and restores all persisted SQL tables before reuse. Every setup still creates a fresh Fastify application. This avoids repeated WASM initialization that caused a Node 24 test-runtime crash while preserving all eleven original account test bodies and assertions.

The first-administrator update passed all three jobs in [CI run 52102233283](https://github.com/kazshh786/amf-connect/actions/runs/52102233283): 79 backend/domain/delivery checks, eleven browser checks, eight native checks, both platform exports, and the production-container integration job. This is 98 application checks plus the container integration. New coverage verifies atomic administrator/teacher profile creation, rejection of public origins for the optional loopback setting, retained MFA and invitation restrictions, and sign-out from the membership-error screen.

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

## Private staging checks

The initial image `amf-connect-staging:2083e61` was built on the actual VPS and started as separate API and scheduler containers. At that first service start, the host checkout was at `276876c`; its later helper and documentation changes did not change the application in that image. The API publishes only host `127.0.0.1:5100`. Both containers run as a non-root user with read-only filesystems, dropped capabilities and resource limits. Existing unrelated containers remained running, with their existing health checks still healthy.

The actual `amf_staging_runtime` database login was verified from the VPS. It inherits the application group's data access but has no application-object ownership, superuser, RLS bypass, database/role creation or replication privileges. The connection verifies the provider certificate and hostname using the official CA. A read/write transaction exercised insert, update and delete, then rolled back; the metadata revision was unchanged and the temporary probe entity was absent afterwards.

Local readiness returned HTTP 200, unauthenticated bootstrap returned HTTP 401, and the portal document returned HTTP 200. The API runs in production mode with demo disabled, zero demo accounts and administrator MFA required. The scheduler is running; its observed cycle queued and processed zero messages, and external delivery remains disabled. Invitations also remain disabled. The initial hosted post-start check found no users or memberships, an empty outbox and 22 reference entities. The first administrator was subsequently created and linked as recorded below.

The explicitly approved update to `amf-connect-staging:4e323c5` is now running in both AMF containers. The previous containers are retained stopped for rollback. Post-update readiness, anonymous-access denial and portal checks passed again; HSTS, the HTTPS upgrade CSP directive and the configured HTTPS origin remain unchanged. The loopback header-changing option is disabled.

The operator created one confirmed Auth identity, which was linked to an active administrator/teacher membership with all-class access and one staff profile. The stored identity/email match and role settings were verified. Staff approvals and clearance remain unset.

On 27 December 2026, the operator confirmed workspace access after following the Termius private-forwarding instructions. A fresh provider check recorded sign-in at **12:03:31 UTC**, a TOTP factor with status `verified` updated at **12:04:10 UTC**, and the confirmed identity's active administrator/teacher membership with `allClasses=true`. Scoped API logs showed bootstrap returning HTTP 403 before MFA and two HTTP 200 responses after MFA. Personal email addresses and account identifiers are omitted from this public record.

This verifies the first administrator's real private sign-in and MFA, alongside the database connection and private service operation. It does not establish separate teacher or parent access, native-device access or an HTTPS application gateway. See [provisioning.md](provisioning.md) for the deployment record and remaining access work.

## Release boundaries

The first administrator's private sign-in and MFA are complete. Separate teacher and parent sign-ins and their deployed role boundaries, an HTTPS application gateway, the AMF sender domain, live email, physical-device push, signed native binaries, app-store submission and a production backup restore remain unverified. The hosted database connection, runtime role, catalog grants, RLS policies and public Data API exclusion have been verified separately as recorded above. Email/push provider tests still use injected responses; their live integration checks require authorised test accounts and delivery configuration.

The operator's actual operating times, contact address and first Sunday timetable have been saved through validated application commands. The programme remains a draft with nine activities and 28 unassigned teaching duties across its class sessions; that is not a requirement for 28 distinct people. Its Quran lesson uses the existing four Arabic groups. Staff, pupil and guardian rosters, teaching approvals, room allocations and supervision requirements still need to be supplied or reviewed. No draft publication or live communication occurred during configuration.

The exact original WordPress document root has been identified, but read access was denied. Its original brand assets, media, content and redirects have not been migrated. The new Madrassa homepage is implemented with a provisional visual direction. Fee payments are recorded receipts, not card charges; operational HR does not include payroll; marketing delivery is blocked until consent management is added.
