# Release verification — 27 December 2026

AMF Connect 0.2.0 was built and exercised locally with synthetic records. The public WordPress site, KSOS services and live messaging providers were not changed.

## Automated checks

| Area                             | Passing checks | Evidence covered                                                                                                                                                                                                                           |
| -------------------------------- | -------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Core API                         |             32 | Authentication, MFA decisions, role/child/class boundaries, register authority, parent absence, optimistic concurrency, draft isolation, cover eligibility, fee idempotency, device ownership, RLS and durable local reopening             |
| Account and operational API      |             11 | Account versions, self-lockout prevention, deactivation, invitation reservation/uncertainty, cancellation, staffing alert deduplication and trusted-proxy rate limits                                                                      |
| Scheduling domain                |             12 | Eighteen groups, Sunday validation, overlap rules, confirmation/arrival separation, clearance and cover                                                                                                                                    |
| Email/push and automation        |             21 | Private recipients, escaping, bounded retries, changed-address suppression, signed webhook sender isolation, minimal payloads, early-event reconciliation, expired receipts, token-registration races, UK dates and reminder deduplication |
| Built web application            |             10 | Administrator modules, multi-role access, absence-to-cover, parent acknowledgement/absence, Jashan publish/export/cancel, partial payments, broadcast previews, account archive, delayed identity responses and phone navigation           |
| Native selectors/session storage |              8 | UK dates, cancelled-session selection, role presentation, links, integer balances, secure chunked storage and failed-write recovery                                                                                                        |
| Migration privileges             |              1 | Final revokes after notification DDL, permissive provider defaults, BYPASSRLS client denial, server writes, absent provider roles and repeated application                                                                                 |

Root and native strict TypeScript checks pass. The Vite production build passes, and a frozen pnpm installation succeeds. A production dependency audit found no known reported vulnerabilities at verification time; this is not a guarantee about all security properties. Production web screenshots were inspected at desktop width and a 390-pixel phone viewport, with no JavaScript runtime errors during capture.

Both native iOS and Android Metro/Hermes exports were completed, approximately 2.4 MB per platform. These are application bundles, not signed store binaries.

The initial integrated release passed both GitHub Actions jobs, including 72 backend/domain/delivery checks, ten browser checks and eight native checks: [verified initial build](https://github.com/kazshh786/amf-connect/actions/runs/52089171459). After the hosted-database and email-isolation changes, the expanded **77-check backend/domain/delivery suite**, strict TypeScript and production web build passed locally. Continuous integration for those changes is available in [PR #2 checks](https://github.com/kazshh786/amf-connect/pull/2/checks). Subsequent changes to credentials or infrastructure require their own staging checks.

The account-test fixture now retains at most two real PGlite engines and restores all persisted SQL tables before reuse. Every setup still creates a fresh Fastify application. This avoids repeated WASM initialization that caused a Node 24 test-runtime crash while preserving all eleven original account test bodies and assertions.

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

## Release boundaries

No real Supabase login session, hosted PostgreSQL runtime role, AMF sender domain, live email, physical-device push, signed native binary, app-store submission or production backup restore was exercised. Provider-facing tests use injected responses and local database state. Those integration checks require the Foundation's actual independent environment and authorised test accounts.

The independent hosted database has since been provisioned and its catalog grants, RLS policies and public Data API exclusion verified. The actual runtime connection remains pending. See [provisioning.md](provisioning.md) for the precise completed checks and remaining access requirements.

The current site could not be reliably retrieved, so its original brand assets, media, content and redirects have not been migrated. The new Madrassa homepage is implemented with a provisional visual direction. Fee payments are recorded receipts, not card charges; operational HR does not include payroll; marketing delivery is blocked until consent management is added.
