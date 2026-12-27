# AMF hosted environment — 27 December 2026

The independent AMF Supabase project is initialized, and the web/API service and scheduler are running privately on the existing VPS. The dedicated database login and local service checks have passed. The first confirmed administrator identity is linked to an active administrator/teacher membership with access to all classes. A real sign-in, MFA enrolment and the operator’s private browser access route remain to be completed.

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

The database contains the eight private application tables: `accounts`, `entities`, `metadata`, `outbox`, `push_devices`, `push_tickets`, `email_suppressions` and `webhook_events`.

Only reference data was initially initialized: three subjects, four Urdu groups, four Arabic groups, Islamic Studies bands A1/A2/B1/B2/C1/C2/D1/D2/E1/E2, and the organisation settings. The initial post-start check found 22 reference entities and an empty outbox, before the first administrator and linked staff profile were created as recorded below. No pupils, invoices or schedules have been loaded. The settings retain the application's provisional 10:00–13:00 times and `office@example.invalid` contact address; configure the actual values before publication.

## Verification completed

- All eight tables have row level security enabled and an `amf_backend` policy restricted to `amf_app`.
- The application group has the required schema and data privileges. It cannot log in, create databases or roles, replicate, bypass RLS, or act as a superuser. It owns no application table.
- `anon`, `authenticated` and `service_role` have no schema usage, data privileges or inherited `amf_app` access.
- An actual HTTPS request using the project's enabled modern publishable key was rejected with HTTP 406 / `PGRST106` for the `amf` schema. This verifies that the private schema is not exposed through the public Data API.
- The recipient/account foreign-key indexes are installed. Final provider privilege revokes are now applied automatically after notification DDL by `pnpm db:migrate --apply`.
- Supabase's security, performance and health checks all completed. There were no warning or critical findings and no security findings. Remaining informational notices concern newly unused indexes and Auth's fixed ten-connection allocation. Review Auth allocation before changing instance size; see [Supabase production guidance](https://supabase.com/docs/guides/deployment/going-into-prod).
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

The scheduler runs automation and delivery processing sequentially with a 60-second interval. The legacy Compose and systemd examples are alternatives, not additional jobs to install alongside it. These local HTTP checks establish service readiness; they do not establish browser access, an HTTPS gateway or a real end-user sign-in. See [operations.md](operations.md) for the credential and release gates.

## Approved update and first administrator

After explicit operator approval for a brief private-service restart, image `amf-connect-staging:4e323c5` was applied to both AMF containers. Its source tree was merged in [PR #5](https://github.com/kazshh786/amf-connect/pull/5) at `91c5755` after all three [CI jobs](https://github.com/kazshh786/amf-connect/actions/runs/52102233283) passed. The image also built successfully on the actual VPS. The previous containers are retained stopped under names ending in `-before-4e323c5` for rollback.

The protected environment file was not changed. The configured HTTPS origin, HSTS and HTTPS upgrade CSP directive are preserved, and `AMF_LOOPBACK_PREVIEW=false` is enforced. The API still publishes only host loopback port 5100. Post-update checks again returned readiness 200, unauthenticated bootstrap 401 and portal 200; the API is healthy, the scheduler is running, and unrelated services remain running.

The operator’s newly created, email-confirmed Supabase identity was matched to its actual UUID and email, then linked through the restricted runtime to an active `admin,teacher` membership with `allClasses=true`. Exactly one linked staff profile was created atomically. Its approved responsibilities/groups remain empty and safeguarding clearance remains false until actual decisions are supplied. Identity/email matching was verified, no messages were queued, and no verified MFA factor exists yet. Personal account identifiers are omitted from this public record.

## Remaining access and deployment work

1. Establish and verify an actual private browser access route while retaining the host loopback listener. The example public Nginx vhost is not a private staging gate. This repository's GitHub workflow verifies builds; it does not deploy them.
2. Complete the existing administrator’s real sign-in and MFA enrolment. The preferred Chrome review route uses an SSH local forward and preserves the current HTTPS settings; password sign-in requires no new redirect callback. Public signup remains disabled.
3. Verify deployed role boundaries with authorised test accounts and rehearse a backup restore before loading family records. Database transport verification and local HTTP readiness do not replace these checks.
4. Configure the actual organisation contact details and Sunday defaults, and complete the existing site's brand, content and redirect inventory before any root-domain migration.
5. Configure the AMF sender and test authorised delivery separately. Native signing, app-store release and physical-device notification checks remain release work. Keep live delivery and invitations disabled until their integration checks are authorised and complete.

See [operations.md](operations.md) for the runbook and [verification.md](verification.md) for the application test evidence and release boundaries.
