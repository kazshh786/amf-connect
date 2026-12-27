# AMF email readiness

Read-only check completed on **27 December 2026** using the connected Resend domain, usage and webhook metadata. No email, invitation, domain, API key or webhook was created or changed. No credential was retrieved. Live application delivery remains disabled.

## Observed account state

| Item                | Observed result                                                                          |
| ------------------- | ---------------------------------------------------------------------------------------- |
| AMF sending domain  | No `almahdifoundation.org.uk` domain or child sending domain is configured               |
| Domains             | 1 configured out of a reported allowance of 3; 2 available slots at the time of checking |
| AMF webhook         | No callback for AMF is configured                                                        |
| Other webhooks      | 1 existing enabled callback; left unchanged                                              |
| Daily email usage   | 0 of 100                                                                                 |
| Monthly email usage | 0 of 3,000                                                                               |
| API rate limit      | 10 requests per second                                                                   |

These are account-wide limits. A domain-scoped API key does not create an independent sending quota. Parent updates, operational reminders and authentication emails must all fit the chosen AMF account's capacity, including any other applications sharing that account.

## Account, cost and isolation decisions

The connected tool does not expose the subscription name, actual bill or webhook-endpoint allowance. The observed usage limits match the published Free tier, but this is an inference. Resend's [current pricing](https://resend.com/pricing) lists 3 domains and 1 webhook endpoint on Free; Pro starts at USD 20/month with 5 webhook endpoints and no daily email limit. The existing callback may therefore occupy the current account's entire webhook allowance even though domain slots remain available. Confirm the actual subscription before planning a second endpoint. **Any new charges require separate approval.**

The [webhook creation API](https://resend.com/docs/api-reference/webhooks/create-webhook) and connected creation tool expose an endpoint and event types, with no domain filter documented. Domain-specific webhook filtering and shared-account event isolation remain unverified. Choose the AMF ownership boundary before provisioning: a separate AMF team/account may be appropriate. No AMF domain has been reserved, so it remains free to be added to the intended team.

## Minimum configuration dependencies

1. Select the AMF sending domain/subdomain and a monitored sender/reply arrangement. Verify the domain using the exact SPF, DKIM and return-path DNS values returned by Resend. Review the existing DMARC policy. Keep receiving disabled unless a separately planned inbound-email workflow requires it; preserve existing mail routing. See [domain setup](https://resend.com/docs/guides/dns/cloudflare) and [custom return paths](https://resend.com/changelog/custom-return-path).
2. Create an AMF-specific server key with `sending_access`, restricted to the verified AMF domain. Store the key in the server secret store as `RESEND_API_KEY`, with the matching `RESEND_FROM`. Do not reuse another application's sender or credential. Resend documents the domain restriction in [API key permissions](https://resend.com/docs/dashboard/api-keys/permissions).
3. Make the intended callback, **`https://connect.almahdifoundation.org.uk/webhooks/resend`**, reachable over HTTPS for signed provider POST requests. Subscribe to `email.sent`, `email.delivered`, `email.bounced`, `email.complained` and `email.failed`. Store its signing secret server-side as `RESEND_WEBHOOK_SECRET`; set `APP_ORIGIN=https://connect.almahdifoundation.org.uk`. See [webhooks](https://resend.com/docs/webhooks/introduction) and [webhook creation](https://resend.com/docs/api-reference/webhooks/create-webhook).
4. Confirm the provider account and callback isolation described below, check the real parent/staff recipient count against daily and monthly capacity, and complete a separately authorised test with an agreed recipient. Keep `ALLOW_LIVE_DELIVERY=false` throughout preparation. Creating resources or testing a callback is not permission to send notices to families.

## Receiver review

The AMF handler now requires both `RESEND_WEBHOOK_SECRET` and a valid `RESEND_FROM`; an unconfigured endpoint returns 503 and persists nothing. It verifies the signed raw request body, then compares the event's `data.from` mailbox with that exact configured AMF sender. Display names are supported and mailbox comparison is case-insensitive. Signed events with another, missing or malformed sender are acknowledged and ignored without saving metadata. Unsupported event types are also ignored.

Only `{ type, data: { email_id } }` is retained for accepted events. Recipient addresses, subjects, message content, sender metadata and tags are discarded before persistence. Resend documents `data.from` as a string that can include a display name in its [email.delivered event reference](https://resend.com/docs/webhooks/emails/delivered).

Delivery updates and email suppressions still require a provider email ID matching an AMF outbox row, and the suppressed address comes from that row. An unrelated provider ID therefore does not change AMF delivery or suppression state. Replay handling and reconciliation of valid AMF events arriving before the send response are preserved. Focused regressions cover sender isolation, missing configuration, minimised payloads and the early-event race.

This implemented guard protects the AMF receiver. It does **not** establish whether the existing other-application callback would also receive AMF events from a shared Resend account. That provider-level and other-callback isolation remains unverified; decide the AMF team/account boundary before enabling real sending.
