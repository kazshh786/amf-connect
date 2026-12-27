# Private AMF backup and restore rehearsal

This workflow saves an authenticated, encrypted snapshot of the **AMF application
schema and all nine AMF tables, including complete private curriculum files**,
then can prove it restores into a disposable PostgreSQL 17 database. It does not
restart the application, change the live database, start delivery workers, or
publish a port. Previously completed eight-table snapshots remain restorable.

## Run on the authorised VPS

Run as the owner of `/opt/amf-connect-staging/.env.staging`, from a reviewed AMF
checkout. Do not run the Python command itself with `sudo`. It uses
`sudo --non-interactive docker` for Docker only. Python 3 and the existing Node 24
application image are required. No Compose or host PostgreSQL installation is
needed. Both image tags must already be local; the script never pulls an image.
The Linux host must report at least 3 GiB of currently available memory before
the bounded recovery workload can start.

The examples pin the reviewed curriculum-capable image, `4f23128`, which includes
the v2 helper. Do not substitute a pre-curriculum image for a nine-table backup.
The latest application rollout is recorded in its release pull request. Earlier
eight-table and later nine-table rehearsals remain documented in the
[recovery evidence](../../docs/verification.md#backup-and-recovery-evidence).

```bash
python3 deploy/staging/recovery.py backup-and-rehearse \
  --app-image amf-connect-staging:4f23128 --pg-image postgres:17.12-bookworm
```

The `pg_dump`, `pg_restore` and `postgres` binaries must all be version 17.12 or
newer within major 17. The source and restored server versions are also checked.
Both image tags are resolved to immutable local image IDs for the run. The
default image is `postgres:17.12-bookworm`; an older locally cached `postgres:17`
image is rejected. The operator must pull the approved image separately before
running recovery. Run only a backup with:

```bash
python3 deploy/staging/recovery.py backup \
  --app-image amf-connect-staging:4f23128 --pg-image postgres:17.12-bookworm
```

To rehearse an earlier snapshot, replace the example filename with the exact
`encryptedBackup` value from a successful backup. The script accepts only a
filename in the protected backup directory, never a target database URL.

```bash
python3 deploy/staging/recovery.py rehearse \
  amf-schema-YYYYMMDDTHHMMSSZ-012345abcdef.amfenc \
  --app-image amf-connect-staging:4f23128 --pg-image postgres:17.12-bookworm
```

Successful output contains the encrypted backup filename and, for a rehearsal,
`"status":"passed"`, the manifest format, table and row counts, curriculum file
count and byte total, the encrypted file's SHA-256, and the exact image IDs.
It contains no record contents, filenames, account UUIDs, email
addresses, database passwords, or encryption keys. Exit code zero from
`backup-and-rehearse` is the complete local recovery gate. A successful backup
line followed by a nonzero exit means the backup exists but the rehearsal failed.

## Manifest formats and migration boundary

| Format                 | Required tables                           | Private curriculum files                   | Archive cap |
| ---------------------- | ----------------------------------------- | ------------------------------------------ | ----------- |
| `amf-schema-backup/v1` | The original eight tables                 | Not present in that schema                 | 32 MiB      |
| `amf-schema-backup/v2` | All nine tables, including `lesson_files` | Full binary contents and verified metadata | 320 MiB     |

New exports require the complete v2 curriculum schema and permissions. Before
that migration, use the previous reviewed v1 exporter for the pre-migration
snapshot. The new verifier accepts both formats: it reads the version only
after authenticating the encrypted file and then requires exactly the table
set declared by that version. It never silently drops a ninth table to make an
older manifest pass. Unknown formats, omitted tables and extra tables fail.

Rehearsing a v1 snapshot preserves its original eight-table schema. Recovery
does not run `db/curriculum.sql`, seed records, or upgrade the restored data.
The AES-GCM envelope and existing protected key are unchanged, so earlier
completed snapshots do not need re-encryption. A legacy receipt explicitly
reports `curriculumFiles.included: false`; a successful v2 receipt reports true,
even when the private library currently contains zero files.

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
the exact table set for its manifest format, active RLS, and each table's sole permissive
`amf_backend` policy. Unexpected relations, custom AMF routines/types, user
triggers, nonbuilt-in column types, or foreign-key dependencies outside AMF stop
the run. A reduced row policy is rejected instead of silently making a partial
snapshot.

The helper keeps a read-only, repeatable-read exported snapshot open. Both its
manifest and `pg_dump --snapshot` read that same database state. The dump selects
`--schema=amf` (schema **and** data), uses `--enable-row-security`, and stores
column INSERT statements in a custom-format archive. Ownership and privilege
restoration are omitted. The encrypted manifest contains schema fingerprints,
table counts, and SHA-256 digests of complete records ordered by their primary
keys; database output uses UTC and deterministic text ordering.

For `lesson_files`, PostgreSQL returns only the metadata columns (`id`,
`plan_kind`, `plan_id`, `name`, `mime_type`, `size_bytes`, `sha256`, `created_at`),
plus freshly computed `encode(sha256(contents),'hex')` and
`octet_length(contents)`. The verifier checks these recomputed values against
the stored SHA-256 and size, and hashes the complete compact projection. It
does not convert the binary file to JSON or pull a giant hex value into the
manifest. A byte change fails verification even when the stored SHA is left
unchanged; changing metadata or updating that SHA also changes the manifest
fingerprint. Every expected metadata column is checked, and an unhandled new
column stops backup. The archive itself still contains the **complete binary
files**, together with their lesson-plan foreign-key relationships. The source
snapshot and restored restricted reader both perform these checks.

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

## Capacity and resource bounds

| Bound                                                | Value        |
| ---------------------------------------------------- | ------------ |
| One curriculum file                                  | 8 MiB        |
| Total curriculum binary contents                     | 128 MiB      |
| Canonical nonbinary rows and projected file metadata | 16 MiB total |
| Rows in any one table                                | 100,000      |
| Current custom-format archive                        | 320 MiB      |
| Overall operation deadline                           | 15 minutes   |
| Source statement timeout                             | 300 seconds  |
| Exported-snapshot idle timeout                       | 600 seconds  |

The archive allowance covers the SQL representation of the 128 MiB library,
its metadata and the other application records. Any bound being exceeded stops
the operation; the script never truncates or skips a file to fit. These are
explicit limits for this private deployment, not an unbounded backup service.

Source/verification helpers have 512 MiB memory; the dump client and crypto
helpers have 1 GiB each. The disposable PostgreSQL container has 1.5 GiB memory,
a 1 GiB tmpfs data directory, a 256 MiB WAL-size target and a 60-second checkpoint
interval. Each container has a 0.5 CPU cap and no extra swap allocation. Crypto
helpers finish before the restored database starts. AES-GCM updates use 64 KiB
chunks to avoid an archive-sized intermediate cipher buffer, and the host uses
a memory view of the authenticated archive instead of making another plaintext
copy. Complete authentication still precedes all plaintext output.

The 3 GiB available-memory admission check provides headroom for the bounded
helpers and host buffers. Actual completion still depends on available resources
and workload within the deadline; a failed run is never reported as a verified
restore. A host crash or uncatchable process kill can prevent cleanup; any remaining container must
be identified by its unique ID and `org.almahdifoundation.purpose=recovery` label,
and removed individually after review. Never remove unrelated containers.

## Recovery scope

This snapshot includes the application account-to-authentication UUID link in
`amf.accounts.auth_subject` and, for v2, the private database-backed curriculum
file library. It **does not** back up Supabase Auth users,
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

The Node tests cover nonce freshness, authenticated round trips, interoperability
with the original envelope, larger archives, corrupt files, wrong keys and zero
plaintext output on failed authentication. Explicit fixtures test both eight-table
and nine-table manifests. A maximum-size 8 MiB synthetic binary file is restored
into a separate in-memory database and verified under the restricted reader;
byte tampering and metadata changes are detected. A separate 128 MiB logical
library fixture verifies the complete quota through compact file projections and
rejects one extra byte. No fixture records or files are uploaded to AMF.

The fixture database embeds a newer PostgreSQL engine and uses its own database
snapshot format; these tests are not evidence of an actual PostgreSQL 17
`pg_dump`/`pg_restore` file round trip. The Python tests cover the `sudo`-safe stdin
configuration transport, injected-line rejection, pgpass escaping, protected
file permissions and links, explicit manifest versions, memory admission and
version-specific payload bounds. Only the actual Docker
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
- [PostgreSQL 17 binary string functions](https://www.postgresql.org/docs/17/functions-binarystring.html):
  built-in SHA-256, byte counts and hexadecimal encoding for compact file verification.
