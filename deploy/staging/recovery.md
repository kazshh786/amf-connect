# Private AMF backup and restore rehearsal

This workflow saves an authenticated, encrypted snapshot of the **AMF application
schema and all eight AMF tables**, then can prove it restores into a disposable
PostgreSQL 17 database. It does not restart the application, change the live
database, start delivery workers, or publish a port.

## Run on the authorised VPS

Run as the owner of `/opt/amf-connect-staging/.env.staging`, from a reviewed AMF
checkout. Do not run the Python command itself with `sudo`. It uses
`sudo --non-interactive docker` for Docker only. Python 3 and the existing Node 24
application image are required. No Compose or host PostgreSQL installation is
needed. Both image tags must already be local; the script never pulls an image.

The examples use the current private application image, `ae314f5`. The completed
27 December 2026 rehearsal at 12:38:24 UTC used the earlier `9e900fc` image; its
recorded [recovery evidence](../../docs/verification.md#backup-and-recovery-evidence)
remains unchanged.

```bash
python3 deploy/staging/recovery.py backup-and-rehearse \
  --app-image amf-connect-staging:ae314f5 --pg-image postgres:17.12-bookworm
```

The `pg_dump`, `pg_restore` and `postgres` binaries must all be version 17.12 or
newer within major 17. The source and restored server versions are also checked.
Both image tags are resolved to immutable local image IDs for the run. The
default image is `postgres:17.12-bookworm`; an older locally cached `postgres:17`
image is rejected. The operator must pull the approved image separately before
running recovery. Run only a backup with:

```bash
python3 deploy/staging/recovery.py backup \
  --app-image amf-connect-staging:ae314f5 --pg-image postgres:17.12-bookworm
```

To rehearse an earlier snapshot, replace the example filename with the exact
`encryptedBackup` value from a successful backup. The script accepts only a
filename in the protected backup directory, never a target database URL.

```bash
python3 deploy/staging/recovery.py rehearse \
  amf-schema-YYYYMMDDTHHMMSSZ-012345abcdef.amfenc \
  --app-image amf-connect-staging:ae314f5 --pg-image postgres:17.12-bookworm
```

Successful output contains the encrypted backup filename and, for a rehearsal,
`"status":"passed"`, eight tables, total row count, the encrypted file's SHA-256,
and the exact image IDs. It contains no record contents, account UUIDs, email
addresses, database passwords, or encryption keys. Exit code zero from
`backup-and-rehearse` is the complete local recovery gate. A successful backup
line followed by a nonzero exit means the backup exists but the rehearsal failed.

## Storage and key custody

The first run creates `/opt/amf-connect-staging/backups` with mode `0700`, and
`amf-backup.key` inside it with mode `0600`. It uses a random 256-bit key with
Node's standard AES-256-GCM implementation and a fresh 96-bit nonce for every
snapshot. Completed `.amfenc` files and rehearsal `.json` receipts have mode
`0600`. File and directory contents are flushed to disk before completion.
The protected key and encrypted backups must stay outside the repository,
container image, chat attachments, and ordinary logs. No plaintext archive is
written to host disk; temporary plaintext exists in process memory, and the
disposable restored database uses container tmpfs.

The script refuses symbolic links, extra hard links, inappropriate ownership or
permissions, and replacing a missing key when backup files already exist. It
does not rotate keys or delete old backups automatically. An interrupted write
may leave an encrypted `.partial` file, which is never treated as a valid backup.

**This local copy does not protect against loss or compromise of the VPS.** Before
using this as a production recovery policy, choose an authorised off-host
destination and retention schedule, copy encrypted snapshots there, and escrow
the key separately in a protected location. Verify recovery with that copied
snapshot and escrowed key. The local receipt deliberately records
`offHostCopyVerified: false`; this workflow cannot claim off-host recovery.

## What the gate verifies

The source connection is the approved AMF runtime identity over `verify-full`
TLS with the existing official Supabase CA. Connection values reach Docker over
an input pipe, so the noninteractive `sudo` boundary cannot strip them and they
never enter command arguments. The dump password reaches a mode-0600 pgpass file
inside a tiny container tmpfs. Source errors are deliberately redacted.

Before export, the helper checks PostgreSQL version 17.12 or newer within major 17, the exact runtime
role, inherited `amf_app` access, absence of ownership or elevated role flags,
all eight expected tables, active RLS, and each table's sole permissive
`amf_backend` policy. Unexpected relations, custom AMF routines/types, user
triggers, nonbuilt-in column types, or foreign-key dependencies outside AMF stop
the run. A reduced row policy is rejected instead of silently making a partial
snapshot.

The helper keeps a read-only, repeatable-read exported snapshot open. Both its
manifest and `pg_dump --snapshot` read that same database state. The dump selects
`--schema=amf` (schema **and** data), uses `--enable-row-security`, and stores
column INSERT statements in a custom-format archive. Ownership and privilege
restoration are omitted. The encrypted manifest contains schema fingerprints,
table counts, and SHA-256 digests of all complete rows ordered by their primary
keys; database output uses UTC and deterministic text ordering.

Decryption authenticates the complete file before releasing any plaintext to
`pg_restore`. Restore always creates a fresh PostgreSQL container with
`--network none`, no published ports, no host mounts, no production environment,
no encryption key, and bounded memory, CPU and process counts. The verifier
joins only that container's isolated network namespace. Its short-lived reader
credentials exist solely for this rehearsal. Restore runs as the disposable
owner in one transaction with `--exit-on-error`, then applies the reviewed
`db/production-role.sql` inside that disposable database. It verifies the result
as a nonowner `amf_recovery_reader` inheriting `amf_app`, including RLS activity,
table counts, schema fingerprint and every row digest. New container IDs are
tracked and removed on ordinary success, errors, cancellation, and timeout.

Restore uses the complete authenticated AMF-only archive, making another schema
filter redundant. Failures identify a fixed
stage name and exit code. Restore errors are classified into fixed, allowlisted
categories inside the disposable container's bounded tmpfs; raw SQL, row values
and database diagnostics are never printed. The first `pg_restore` error header
can additionally be reported after a 1 KiB bound, removal of quoted values,
emails and UUIDs, and a fixed vocabulary filter that removes every unknown word.
`CONTEXT`, `DETAIL`, statement text and all following lines are discarded.
For an unrecognised SQL parameter, its identifier is reported only if it matches
`[a-z_][a-z0-9_]{0,63}`. A separate fixed statement category, such as `SET` or
`CREATE_TABLE`, can be reported without any statement arguments or values.

The VPS rehearsal diagnostics identified `pg_attver` in a `CREATE_TABLE` archive
entry. The cached PostgreSQL 17.10 image was older than the source server's November
2026 attribute-versioning update. Upstream documents that older `pg_dump` versions
can emit this internal attribute option and older restore servers reject it.
The version floor above addresses that compatibility requirement using current
official tools. Recovery does not strip internal options, rewrite archive DDL or
disable source security settings. Removing the redundant restore filter was not
the identified root-cause fix.

The current small-database gate fails safely above 100,000 rows per table,
16 MiB of canonical row content in total, a 32 MiB dump, or a five-minute overall
deadline. These are explicit bounds for the initial private rollout, not an
unbounded production backup service. The disposable database has 768 MiB of
memory and a 512 MiB tmpfs data directory; helpers have 512 MiB each. A host crash
or uncatchable process kill can prevent cleanup; any remaining container must
be identified by its unique ID and `org.almahdifoundation.purpose=recovery` label,
and removed individually after review. Never remove unrelated containers.

## Recovery scope

This snapshot includes the application account-to-authentication UUID link in
`amf.accounts.auth_subject`. It **does not** back up Supabase Auth users,
password hashes, MFA factors, authentication sessions, provider settings,
storage buckets, provider database roles, project configuration, or the VPS's
environment file and application code. A full recovery therefore needs a
separate verified Supabase recovery process that preserves the existing Auth
UUIDs, or a reviewed relinking process for deliberately recreated identities.
Do not rewrite those UUIDs or re-enable parent/staff deliveries as a side effect
of an application-schema restore. A provider backup that predates new accounts
or migrations does not cover those later changes.

The rehearsal never restores to Supabase or another existing database. An actual
production restore requires a separate reviewed plan, current provider recovery
evidence, delivery disabled, and checks of authentication linkage before service
resumes.

## Focused local checks

```bash
node --check deploy/staging/recovery-helper.mjs
python3 -m py_compile deploy/staging/recovery.py
python3 scripts/recovery_test.py
node --import tsx --test scripts/recovery.test.ts
```

The Node tests cover nonce freshness, authenticated round trips, corrupt files,
wrong keys, zero plaintext output on failed authentication, inherited RLS
validation and row/policy/schema change detection using synthetic fixtures. The
fixture database embeds a newer PostgreSQL engine and is not evidence of an
actual PostgreSQL 17 restore. The Python tests cover the `sudo`-safe stdin
configuration transport, injected-line rejection, pgpass escaping, protected
file permissions and links, and payload bounds. Only the actual Docker
`backup-and-rehearse` command supplies the PostgreSQL 17 restore evidence.

## Primary references

- [PostgreSQL 17: pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html):
  schema selection, restricted roles, row security, INSERT dumps and snapshots.
- [PostgreSQL 17: pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html):
  custom archives, role references, privileges, single-transaction restore and
  archive trust requirements.
- [PostgreSQL 17: snapshot synchronization](https://www.postgresql.org/docs/17/functions-admin.html#FUNCTIONS-SNAPSHOT-SYNCHRONIZATION):
  exported snapshot lifetime and sharing one snapshot between connections.
- [Node.js 24: crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html):
  AES-GCM cipher APIs, authenticated data, authentication tags and verification
  with `decipher.final()`.
- [PostgreSQL attribute-versioning compatibility change](https://www.postgresql.org/message-id/E1xQQFr-000000003OT-3txh%40gemulon.postgresql.org):
  why older dump clients emit `pg_attver` and older targets reject it.
