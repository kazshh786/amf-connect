# AMF hosted environment — 27 December 2026

The independent AMF Supabase project has been created and its application database initialized. This is a database provisioning record; the web/API service has not yet been deployed.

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

Only reference data was initialized: three subjects, four Urdu groups, four Arabic groups, Islamic Studies bands A1/A2/B1/B2/C1/C2/D1/D2/E1/E2, and the organisation settings. There are no accounts, pupils, staff, invoices, schedules or queued messages. The settings retain the application's provisional 10:00–13:00 times and `office@example.invalid` contact address; configure the actual values before publication.

## Verification completed

- All eight tables have row level security enabled and an `amf_backend` policy restricted to `amf_app`.
- The application group has the required schema and data privileges. It cannot log in, create databases or roles, replicate, bypass RLS, or act as a superuser. It owns no application table.
- `anon`, `authenticated` and `service_role` have no schema usage, data privileges or inherited `amf_app` access.
- An actual HTTPS request using the project's enabled modern publishable key was rejected with HTTP 406 / `PGRST106` for the `amf` schema. This verifies that the private schema is not exposed through the public Data API.
- The recipient/account foreign-key indexes are installed. Final provider privilege revokes are now applied automatically after notification DDL by `pnpm db:migrate --apply`.
- Supabase's security, performance and health checks all completed. There were no warning or critical findings and no security findings. Remaining informational notices concern newly unused indexes and Auth's fixed ten-connection allocation. Review Auth allocation before changing instance size; see [Supabase production guidance](https://supabase.com/docs/guides/deployment/going-into-prod).
- A focused local PostgreSQL privilege regression verifies that permissive provider defaults are removed, including for a role with `BYPASSRLS`, while the server role retains working read/write access. Repeated application and databases without Supabase roles are covered.
- A hosted `SET ROLE amf_app` probe was rejected because the connector's session does not have permission to assume that role. No probe data remained. Hosted runtime read/write access is therefore still unverified and must be tested through the actual dedicated login.

The API URL and modern publishable key have been placed in an ignored local `.env` with mode `0600`. It contains no database credential or server Auth secret. Live delivery and invitations remain disabled. Credentials are not committed to this repository.

## Authentication and connection configuration

The AMF dashboard is accessible and the following settings were saved and checked on 27 December 2026:

- Default site URL: `https://connect.almahdifoundation.org.uk/app`.
- Allowed redirects: `https://connect.almahdifoundation.org.uk/app?invite=1` and `https://connect.almahdifoundation.org.uk/app?reset=1`. No wildcard redirects were added.
- Public signup is disabled. Anonymous sign-in and manual identity linking remain disabled; email confirmation remains enabled.
- TOTP authenticator factors are enabled. The provider's limit on unverified AAL1 sessions is enabled. Application administrators must also complete the API's MFA requirement.

The dashboard's actual session-pooler endpoint is `aws-1-eu-west-2.pooler.supabase.com:5432`, database `postgres`. The owner example uses `postgres.qasgliawnpetgdxmevch`; it is not the runtime credential. Choose direct IPv6 or the IPv4 session pooler after inspecting the VPS, and verify the dedicated login over TLS before use. No database password was entered, changed or retrieved.

These settings prepare the intended origin; they do not deploy a website, change DNS, create an administrator or send an invitation.

## Private staging preparation

The operator enrolled the existing VPS and enabled a single writable application directory, `/opt/amf-connect-staging`. The reviewed `2083e61` checkout is in its `app` subdirectory and the image `amf-connect-staging:2083e61` built successfully on that host. The protected `.env.staging` is outside the build context, mode `0600`. No AMF application container has been started yet; its database password is still required.

The dedicated `amf_staging_runtime` login is provisioned with inherited `amf_app` access and a 15-connection limit. Catalog verification confirms no superuser, RLS bypass, database/role creation or replication privileges, and no ownership of AMF objects. Its password must be set by the operator using the AMF dashboard's custom-role password form, then entered directly into the secure server input. Neither migration contains a password.

SSL enforcement is enabled for the AMF database. The project's official CA certificate was downloaded from the dashboard's certificate link into `supabase-ca.crt`. A real connection from the VPS verified both the certificate chain and pooler hostname using TLS 1.3. This is a transport check; authenticated database reads and writes remain to be verified after credential setup.

The host has Docker but no Compose plugin, so `deploy/staging/start.sh` prepares separate API and scheduler containers using plain Docker. It binds only `127.0.0.1:5100`, enforces disabled live delivery/invitations, and does not replace existing containers or networks. `deploy/staging/prepare-env.mjs` constructs the verified-TLS connection from the temporary secure password variable without printing the credential. See [operations.md](operations.md) for the credential and release gates.

## Remaining access and deployment work

1. Complete the dedicated runtime password setup through the prepared dashboard form and secure server input. Browser credential creation must be performed by the operator. The connected database tool does not expose that secure credential flow.
2. Finalize the protected runtime connection and verify it using `amf_staging_runtime`, never the migration owner. Do not put passwords in migration history, Git, issues or chat.
3. Test the actual runtime role through the confirmed provider endpoint with certificate verification and a rolled-back write transaction. See [Supabase's connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres).
4. Establish the first administrator's verified identity and MFA. The intended origin and exact invite/recovery redirects are configured, with public signup disabled. DNS has not been changed; add a private staging callback only after its actual access address is known.
5. Start the prepared private API container and establish an actual private browser access route. Keep the listener bound to host loopback; the example public Nginx vhost is not a private staging gate. This repository's GitHub workflow verifies builds; it does not deploy them.
6. Start the independent scheduler container after API and database verification. The private staging helper runs automation and delivery processing sequentially with a 60-second interval; external delivery remains disabled. The legacy Compose and systemd examples remain alternatives, not additional jobs to install alongside this scheduler.
7. Verify the actual runtime login, HTTPS readiness, real sign-in/MFA, role boundaries and a backup restore before loading family records. Configure the AMF email sender and test authorised delivery separately. Native signing and physical-device notification checks remain release work.

See [operations.md](operations.md) for the runbook and [verification.md](verification.md) for the application test evidence and release boundaries.
