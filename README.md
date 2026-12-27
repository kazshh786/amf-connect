# AMF Connect

Madrassa operations platform for Al Mahdi Foundation. Independent from KSOS, using its proven engineering patterns: pnpm, React/Vite, Fastify, TypeScript, PostgreSQL, and mobile app integration.

## Priority
Sunday schedule planning, staffing availability, actual attendance and safe cover allocation. Three distinct Admin, Teacher and Parent workspaces share one account with multiple roles. Class access is explicitly scoped. The owner can access every group.

## Academic structure
Urdu: four groups; Arabic: four groups; Islamic Studies: A1, A2, B1, B2, C1, C2, D1, D2, E1 and E2. Group names for Urdu and Arabic are provisional. Sunday schedules are individually editable; templates are optional.

## Safety and release gates
This repository contains source code and synthetic fixtures only. Never commit children’s or staff records, credentials, exports, tokens or production configuration. Keep all AMF data and credentials isolated from KSOS. Do not use a demonstration UI as an authorization boundary. No production deployment until authentication, authorization, database isolation, audit logging, backups and safeguarding controls are verified.

Public website remains unchanged. Proposed app host: connect.almahdifoundation.org.uk; proposed API host: api.almahdifoundation.org.uk.

## Status
Initial development. No production services provisioned. The separately prepared interactive prototype and API scaffold are not yet fully integrated into this repository.
