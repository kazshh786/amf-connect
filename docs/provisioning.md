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

## Remaining access and deployment work

1. Establish the secure server connection. Dashboard access and the non-secret Auth settings above are complete; the connected database tool does not expose runtime credential management.
2. Create a dedicated runtime login that inherits `amf_app`, is neither an owner nor a superuser, and has no `BYPASSRLS`. Put its connection string directly in the AMF server's secret configuration. Keep the migration-owner connection separate. Do not put passwords in migration history, Git, issues or chat.
3. Use the confirmed provider connection details above and TLS with certificate verification. The dedicated runtime login still needs to be established and tested. See [Supabase's connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres).
4. Establish the first administrator's verified identity and MFA. The intended origin and exact invite/recovery redirects are configured, with public signup disabled. DNS has not been changed; add a private staging callback only after its actual access address is known.
5. Enroll the chosen existing VPS in the now-connected SentinelX account, then inspect its permitted operations, capacity and proxy/port conflicts before installing an isolated AMF service. SentinelX's checked inventory contains no hosts or saved DNS integrations yet. DNS-provider access remains unverified. Keep the initial service bound to host loopback and use a private access route; the example public Nginx vhost is not a private staging gate. This repository's GitHub workflow verifies builds; it does not deploy them.
6. Install the reminder and delivery schedules as well as the web/API service. The current Compose file starts the web/API container only; the documented systemd workers need the host-side Node runtime or equivalent container scheduling.
7. Verify the actual runtime login, HTTPS readiness, real sign-in/MFA, role boundaries and a backup restore before loading family records. Configure the AMF email sender and test authorised delivery separately. Native signing and physical-device notification checks remain release work.

See [operations.md](operations.md) for the runbook and [verification.md](verification.md) for the application test evidence and release boundaries.
