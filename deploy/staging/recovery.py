#!/usr/bin/env python3
"""AMF-only encrypted snapshots and disposable PostgreSQL 17 restore rehearsals.

Run as the owner of /opt/amf-connect-staging/.env.staging, not with sudo.
Docker alone is invoked through noninteractive sudo when necessary. No shell
interpolation, production write queries, public ports, or plaintext disk files.
"""
import argparse
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import signal
import stat
import struct
import subprocess
import sys
import time
from urllib.parse import parse_qsl, unquote, urlsplit

STAGE = Path('/opt/amf-connect-staging')
BACKUPS = STAGE / 'backups'
KEY = BACKUPS / 'amf-backup.key'
HELPER = Path(__file__).resolve().with_name('recovery-helper.mjs')
ROLE_SQL = Path(__file__).resolve().parents[2] / 'db/production-role.sql'
LEGACY_FORMAT = 'amf-schema-backup/v1'
CURRICULUM_FORMAT = 'amf-schema-backup/v2'
CURRENT_FORMAT = 'amf-schema-backup/v3'
LEGACY_TABLES = ('accounts', 'email_suppressions', 'entities', 'metadata', 'outbox',
                 'push_devices', 'push_tickets', 'webhook_events')
CURRICULUM_TABLES = tuple(sorted((*LEGACY_TABLES, 'lesson_files')))
MAIL_TABLES = ('mail_connections', 'mail_drafts', 'mail_send_attempts')
CURRENT_TABLES = tuple(sorted((*CURRICULUM_TABLES, *MAIL_TABLES)))
FORMAT_TABLES = {LEGACY_FORMAT: LEGACY_TABLES, CURRICULUM_FORMAT: CURRICULUM_TABLES,
                 CURRENT_FORMAT: CURRENT_TABLES}
ARCHIVE_LIMITS = {LEGACY_FORMAT: 32 * 1024 * 1024, CURRICULUM_FORMAT: 320 * 1024 * 1024,
                  CURRENT_FORMAT: 320 * 1024 * 1024}
MAX_ARCHIVE = ARCHIVE_LIMITS[CURRENT_FORMAT]
MAX_LIBRARY_BYTES = 128 * 1024 * 1024
MAX_MAIL_BYTES = 128 * 1024 * 1024
MAX_ENVELOPE = MAX_ARCHIVE + 65576
RUN_SECONDS = 900
FILENAME = re.compile(r'amf-schema-\d{8}T\d{6}Z-[a-f0-9]{12}\.amfenc')
RESTORE_FAILURES = {
    b'AMF_RESTORE_SCHEMA_MISSING': 'missing-amf-schema',
    b'AMF_RESTORE_UNSUPPORTED_SETTING': 'unsupported-server-setting',
    b'AMF_RESTORE_UNSUPPORTED_ARCHIVE': 'unsupported-archive-version',
    b'AMF_RESTORE_UNSUPPORTED_OPTION': 'unsupported-client-option',
    b'AMF_RESTORE_PERMISSION': 'database-permission-denied',
    b'AMF_RESTORE_CONSTRAINT': 'database-constraint-failed',
    b'AMF_RESTORE_READ': 'archive-read-failed',
    b'AMF_RESTORE_SEEK': 'archive-seek-or-block-failed',
    b'AMF_RESTORE_FORMAT': 'archive-format-or-input-type-failed',
    b'AMF_RESTORE_COMPRESSION': 'archive-compression-failed',
    b'AMF_RESTORE_MISSING_OBJECT': 'database-object-missing',
    b'AMF_RESTORE_EXISTS': 'database-object-already-exists',
    b'AMF_RESTORE_UNKNOWN': 'unclassified-restore-error',
}
# Error text can contain row values. Keep it in the disposable container's
# bounded 1 MiB tmpfs, emit only an allowlisted constant, then remove it. Never
# print raw stderr or SQL to Docker logs or the operator. The first error header
# alone is transported to Python's private memory, bounded to 1 KiB, where only
# a fixed diagnostic vocabulary survives. All following lines are discarded.
RESTORE_COMMAND = r'''umask 077
errors=/tmp/amf-restore-errors
pg_restore "$@" 2>"$errors"
result=$?
if [ "$result" -ne 0 ]; then
  if grep -Fq 'schema "amf" does not exist' "$errors"; then
    printf '%s\n' AMF_RESTORE_SCHEMA_MISSING
  elif grep -Eq 'unrecognized (configuration )?parameter' "$errors"; then
    printf '%s\n' AMF_RESTORE_UNSUPPORTED_SETTING
  elif grep -Fq 'unsupported version' "$errors"; then
    printf '%s\n' AMF_RESTORE_UNSUPPORTED_ARCHIVE
  elif grep -Eq 'unrecognized option|invalid option' "$errors"; then
    printf '%s\n' AMF_RESTORE_UNSUPPORTED_OPTION
  elif grep -Fq 'permission denied' "$errors"; then
    printf '%s\n' AMF_RESTORE_PERMISSION
  elif grep -Fq 'violates' "$errors"; then
    printf '%s\n' AMF_RESTORE_CONSTRAINT
  elif grep -Eq 'could not seek|could not find block|not seekable' "$errors"; then
    printf '%s\n' AMF_RESTORE_SEEK
  elif grep -Eq 'could not read|end of file|input file is too short|unexpected end' "$errors"; then
    printf '%s\n' AMF_RESTORE_READ
  elif grep -Eq 'unsupported compression|could not uncompress|could not decompress|compression method' "$errors"; then
    printf '%s\n' AMF_RESTORE_COMPRESSION
  elif grep -Eq 'did not find magic|does not appear to be|not a valid archive|input file appears|not a directory|regular file' "$errors"; then
    printf '%s\n' AMF_RESTORE_FORMAT
  elif grep -Fq 'does not exist' "$errors"; then
    printf '%s\n' AMF_RESTORE_MISSING_OBJECT
  elif grep -Fq 'already exists' "$errors"; then
    printf '%s\n' AMF_RESTORE_EXISTS
  else
    printf '%s\n' AMF_RESTORE_UNKNOWN
  fi
  printf '%s' AMF_RESTORE_HEADER64=
  sed -n '/^pg_restore: error: /{p;q;}' "$errors" | head -c 1024 | base64 -w 0
  printf '\n'
  statement=$(sed -n 's/^Command was: *//p' "$errors" | head -c 256)
  case "$statement" in
    'SET '*) class=SET ;;
    'CREATE TABLE '*) class=CREATE_TABLE ;;
    'CREATE INDEX '*|'CREATE UNIQUE INDEX '*) class=CREATE_INDEX ;;
    'ALTER TABLE '*) class=ALTER_TABLE ;;
    'CREATE SCHEMA '*) class=CREATE_SCHEMA ;;
    'CREATE POLICY '*) class=CREATE_POLICY ;;
    'INSERT INTO '*) class=INSERT ;;
    'COMMENT ON '*) class=COMMENT ;;
    *) class=OTHER ;;
  esac
  printf 'AMF_RESTORE_STATEMENT=%s\n' "$class"
fi
rm -f "$errors"
exit "$result"
'''


class RecoveryError(Exception):
    pass


def restore_diagnostic(output):
    lines = output.splitlines()
    category = RESTORE_FAILURES.get(lines[0]) if lines else None
    if not category:
        return ''
    result = '; diagnostic=' + category
    if len(lines) == 3:
        statement = lines[2].removeprefix(b'AMF_RESTORE_STATEMENT=')
        if lines[2].startswith(b'AMF_RESTORE_STATEMENT=') and statement in {
                b'SET', b'CREATE_TABLE', b'CREATE_INDEX', b'ALTER_TABLE', b'CREATE_SCHEMA',
                b'CREATE_POLICY', b'INSERT', b'COMMENT', b'OTHER'}:
            result += '; statement=' + statement.decode('ascii')
    if len(lines) not in (2, 3) or not lines[1].startswith(b'AMF_RESTORE_HEADER64=') or len(lines[1]) > 2048:
        return result
    try:
        raw = base64.b64decode(lines[1].split(b'=', 1)[1], validate=True).decode('utf-8', 'replace')
    except (ValueError, UnicodeError):
        return result
    if len(raw.encode('utf-8')) > 1024 or not raw.startswith('pg_restore: error: '):
        return result
    header = raw.splitlines()[0]
    header = re.split(r'Command was:|CONTEXT:|DETAIL:|STATEMENT:|LINE \d+:', header, maxsplit=1)[0]
    parameter = re.search(r'\bunrecognized (?:configuration )?parameter "([a-z_][a-z0-9_]{0,63})"', header)
    if parameter:
        result += '; parameter=' + parameter.group(1)
    # Remove complete or truncated quoted strings before tokenizing. Neither
    # quoted record values nor unknown unquoted names can reach the operator.
    header = re.sub(r'"(?:[^"\\]|\\.)*(?:"|$)', '[redacted]', header)
    header = re.sub(r"'(?:[^'\\]|\\.)*(?:'|$)", '[redacted]', header)
    header = re.sub(r'\S+@\S+|(?:https?|postgresql)://\S+|\b[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\b', '[redacted]', header)
    vocabulary = set('pg_restore error could not read from input file seek find block in archive possibly corrupt '
                     'unsupported compression decompress uncompress version invalid magic header does appear to be '
                     'a valid format regular directory is too short unexpected end of at offset length byte bytes '
                     'permission denied execute query syntax or near configuration parameter role relation schema '
                     'exist exists already must database table duplicate key value violates unique check constraint '
                     'foreign connection failed function operator type language extension unrecognized server '
                     'owner eof compressed data entry return code library zstd gzip lz4 zlib incorrect checksum '
                     'out range cannot create set fatal warning while processing for with this the and no '
                     'redacted number'.split())
    header = re.sub(r'[A-Za-z_][A-Za-z_0-9.-]*',
                    lambda match: match.group() if match.group().lower() in vocabulary else '[redacted]', header)
    header = re.sub(r'\b\d+\b', '[number]', header)
    header = ''.join(char for char in header if char.isprintable())[:400]
    return result + '; header=' + header


def require(condition, message):
    if not condition:
        raise RecoveryError(message)


def safe_path(path, mode=None):
    require(path.is_absolute(), 'An absolute protected path is required.')
    for part in list(path.parents)[::-1] + [path]:
        info = part.lstat()
        require(not stat.S_ISLNK(info.st_mode), 'Protected paths must not contain symbolic links.')
        require(info.st_uid in (0, os.geteuid()), 'A protected path has an unexpected owner.')
        require(not (info.st_mode & 0o022) or (stat.S_ISDIR(info.st_mode) and info.st_mode & stat.S_ISVTX),
                'A protected path is writable by another user.')
    info = path.lstat()
    if mode is not None:
        require(info.st_uid == os.geteuid() and stat.S_IMODE(info.st_mode) == mode,
                'Run as the protected file owner; required permissions are missing.')
    if path.is_file():
        require(info.st_nlink == 1, 'Protected files must not have hard links.')
    return info


def read_protected(path, maximum, mode=0o600):
    before = safe_path(path, mode)
    require(stat.S_ISREG(before.st_mode) and before.st_size <= maximum, 'A protected file is invalid or too large.')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as stream:
        after = os.fstat(stream.fileno())
        require((before.st_dev, before.st_ino) == (after.st_dev, after.st_ino), 'A protected file changed.')
        value = stream.read(maximum + 1)
    require(len(value) <= maximum, 'A protected file is too large.')
    return value


def save_new(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    sync_directory(path.parent)


def sync_directory(path):
    directory = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def connection():
    text = read_protected(STAGE / '.env.staging', 65536).decode('utf-8')
    require('\r' not in text and '\0' not in text, 'The staging environment is not Docker-compatible.')
    values = {}
    for line in text.splitlines():
        if not line or line.startswith('#'):
            continue
        key, separator, value = line.partition('=')
        require(separator and re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', key) and key not in values,
                'The staging environment is malformed or contains duplicate keys.')
        values[key] = value
    require('AMF_DATABASE_PASSWORD' not in values and values.get('NODE_TLS_REJECT_UNAUTHORIZED') != '0',
            'The staging environment must be prepared with verified TLS.')
    raw = values.get('DATABASE_URL', '')
    url = urlsplit(raw)
    require(url.scheme == 'postgresql' and url.hostname == 'aws-1-eu-west-2.pooler.supabase.com'
            and url.port == 5432 and url.path == '/postgres'
            and url.username == 'amf_staging_runtime.qasgliawnpetgdxmevch' and url.password
            and not url.fragment and sorted(parse_qsl(url.query)) == [
                ('sslmode', 'verify-full'), ('sslrootcert', '/run/amf/supabase-ca.crt')],
            'The database configuration does not identify the approved AMF runtime connection.')
    ca = safe_path(STAGE / 'supabase-ca.crt')
    require(stat.S_ISREG(ca.st_mode), 'The official Supabase CA certificate is missing.')
    password = unquote(url.password)
    require(not any(c in password for c in '\r\n\0'), 'The database password cannot be safely transported.')
    return raw, {'PGHOST': url.hostname, 'PGPORT': str(url.port), 'PGUSER': unquote(url.username),
                 'PGDATABASE': 'postgres'}, password


def pgpass(config, password):
    def escape(value):
        return value.replace('\\', '\\\\').replace(':', '\\:')
    return (':'.join(escape(config[key]) for key in ('PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER'))
            + ':' + escape(password) + '\n').encode()


def check_postgres_version(output, program):
    version = re.fullmatch(re.escape(program) + r' \(PostgreSQL\) 17\.([0-9]+)(?:\s.*)?', output)
    require(version is not None and int(version.group(1)) >= 12,
            'Recovery requires PostgreSQL 17.12 or newer within major 17 for ' + program + '.')


def check_available_memory(text):
    available = re.search(r'^MemAvailable:\s+(\d+) kB$', text, re.MULTILINE)
    require(available is not None and int(available.group(1)) >= 3 * 1024 * 1024,
            'Recovery requires at least 3 GiB of currently available memory for its bounded helpers.')


def validate_manifest(manifest):
    require(isinstance(manifest, dict) and set(manifest) == {'format', 'pgMajor', 'schema', 'tables'},
            'The authenticated backup manifest is invalid.')
    version = manifest['format']
    require(isinstance(version, str) and version in FORMAT_TABLES and manifest['pgMajor'] == 17,
            'The authenticated backup format is unsupported.')
    require(isinstance(manifest['schema'], str) and re.fullmatch(r'[a-f0-9]{64}', manifest['schema']),
            'The authenticated schema fingerprint is invalid.')
    tables = manifest['tables']
    require(isinstance(tables, list) and all(isinstance(table, dict) for table in tables)
            and tuple(table.get('name') for table in tables) == FORMAT_TABLES[version],
            'The authenticated manifest does not contain the exact tables for its format.')
    mail_bytes = 0
    for table in tables:
        files = table['name'] == 'lesson_files'
        mail = table['name'] in MAIL_TABLES
        require(set(table) == ({'name', 'rows', 'sha256', 'bytes'} if files or mail else {'name', 'rows', 'sha256'})
                and type(table['rows']) is int and 0 <= table['rows'] <= 100000
                and isinstance(table['sha256'], str) and re.fullmatch(r'[a-f0-9]{64}', table['sha256']),
                'The authenticated table manifest is invalid.')
        if files:
            require(type(table['bytes']) is int and table['rows'] <= table['bytes'] <= MAX_LIBRARY_BYTES
                    and table['bytes'] <= table['rows'] * 8 * 1024 * 1024,
                    'The authenticated curriculum file totals exceed the supported limits.')
        if mail:
            require(type(table['bytes']) is int and table['rows'] <= table['bytes'] <= MAX_MAIL_BYTES
                    and (table['rows'] > 0 or table['bytes'] == 0),
                    'The authenticated encrypted-mail totals exceed the supported limits.')
            mail_bytes += table['bytes']
    require(mail_bytes <= MAX_MAIL_BYTES,
            'The combined encrypted-mail totals exceed the supported limits.')
    return version


class Docker:
    def __init__(self):
        self.command = ['docker'] if os.geteuid() == 0 else ['sudo', '--non-interactive', 'docker']
        self.containers = []
        self.processes = []
        self.pending_names = []
        self.run_token = secrets.token_hex(12)

    def popen(self, args, env=None):
        process = subprocess.Popen(self.command + args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                   stderr=subprocess.DEVNULL, env=env)
        self.processes.append(process)
        return process

    def run(self, args, data=b'', limit=65536, env=None, stage='container-operation'):
        require(re.fullmatch(r'[a-z0-9-]+', stage), 'A fixed safe recovery stage name is required.')
        process = self.popen(args, env)
        try:
            process.stdin.write(data)
            process.stdin.close()
            output = process.stdout.read(limit + 1)
            require(len(output) <= limit, 'Recovery stage ' + stage + ' exceeded its bounded output size.')
            code = process.wait(timeout=RUN_SECONDS)
            suffix = restore_diagnostic(output) if stage == 'restore-amf-archive' else ''
            require(code == 0, 'Recovery stage ' + stage + ' failed (exit ' + str(code) + ')' + suffix
                    + '; sensitive diagnostics were suppressed.')
            return output
        except (OSError, subprocess.TimeoutExpired):
            raise RecoveryError('Recovery stage ' + stage + ' failed; sensitive diagnostics were suppressed.') from None
        finally:
            if process.poll() is None:
                try:
                    process.kill()
                except (OSError, PermissionError):
                    pass  # The daemon-side container is still tracked for cleanup.
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass
            process.stdout.close()

    def image(self, name):
        require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:/@-]*', name), 'An existing image tag or digest is required.')
        result = self.run(['image', 'inspect', '--format', '{{.Id}}', name], stage='inspect-local-image').decode().strip()
        require(re.fullmatch(r'sha256:[a-f0-9]{64}', result), 'Pull or build the required image before recovery.')
        return result

    def create(self, image, args, *, network='none', mounts=(), env=None, extra=(), user=None,
               entrypoint='node', memory='512m', interactive=True, stage='create-container'):
        name = 'amf-recovery-' + secrets.token_hex(10)
        command = ['create', '--rm', '--pull', 'never', '--name', name,
                   '--label', 'org.almahdifoundation.purpose=recovery', '--network', network,
                   '--label', 'org.almahdifoundation.recovery-run=' + self.run_token,
                   '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
                   '--memory', memory, '--memory-swap', memory, '--cpus', '0.5', '--pids-limit', '64',
                   '--log-driver', 'none', '--user', user or f'{os.geteuid()}:{os.getegid()}']
        if interactive:
            command.append('--interactive')
        if entrypoint:
            command += ['--entrypoint', entrypoint]
        environment = bytearray()
        for key, value in (env or {}).items():
            require(re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', key) and not any(c in value for c in '\r\n\0'),
                    'Container configuration must contain valid single-line values.')
            environment.extend((key + '=' + value + '\n').encode())
        if environment:
            # sudo normally strips environment variables. Docker's client reads
            # this protected pipe directly; no sudo policy expansion is needed.
            command += ['--env-file', '/dev/stdin']
        for source, destination in mounts:
            command += ['--mount', f'type=bind,src={source},dst={destination},readonly']
        # Register before creation: a signal may arrive after Docker creates the
        # container but before its ID reaches this process. Cleanup checks the
        # unique run label before touching an interrupted creation by name.
        self.pending_names.append(name)
        result = self.run(command + list(extra) + [image] + list(args), data=environment, stage=stage).decode().strip()
        require(re.fullmatch(r'[a-f0-9]{64}', result), 'The recovery container identifier is invalid.')
        self.containers.append(result)
        self.pending_names.remove(name)
        return result

    def helper(self, image, operation, *, network='none', env=None, key=False):
        mounts = [(HELPER, '/run/amf-recovery/helper.mjs')]
        if key:
            mounts.append((KEY, '/run/amf-recovery/key'))
        if operation == 'source':
            mounts.append((STAGE / 'supabase-ca.crt', '/run/amf/supabase-ca.crt'))
        return self.create(image, ['/run/amf-recovery/helper.mjs', operation], network=network,
                           mounts=mounts, env=env, stage='create-' + operation + '-helper',
                           memory='1g' if operation in ('encrypt', 'decrypt') else '512m')

    def cleanup(self):
        failed = False

        def remove(identifier):
            nonlocal failed
            try:
                for attempt in range(3):
                    result = subprocess.run(self.command + ['rm', '--force', identifier], stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=15, check=False)
                    if result.returncode == 0 or b'No such container' in result.stderr:
                        return
                    if b'already in progress' not in result.stderr or attempt == 2:
                        break
                    time.sleep(0.2)
                if result.returncode and b'No such container' not in result.stderr:
                    failed = True
            except (OSError, subprocess.TimeoutExpired):
                failed = True

        # Daemon-side removal ends the attached client, even if sudo owns that
        # client process and the calling user cannot signal it directly.
        for identifier in reversed(self.containers):
            remove(identifier)
        for process in self.processes:
            try:
                if process.poll() is None:
                    try:
                        process.kill()
                    except (OSError, PermissionError):
                        pass
                    process.wait(timeout=5)
            except (OSError, subprocess.TimeoutExpired):
                failed = True
        for name in self.pending_names:
            try:
                result = subprocess.run(self.command + ['container', 'inspect', '--format',
                    '{{.Id}} {{index .Config.Labels "org.almahdifoundation.recovery-run"}}', name],
                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15, check=False)
                if result.returncode == 0:
                    fields = result.stdout.decode().strip().split()
                    if len(fields) == 2 and re.fullmatch(r'[a-f0-9]{64}', fields[0]) and fields[1] == self.run_token:
                        remove(fields[0])
                elif b'No such' not in result.stderr:
                    failed = True
            except (OSError, UnicodeError, subprocess.TimeoutExpired):
                failed = True
        require(not failed, 'Recovery cleanup was incomplete. Review containers bearing this recovery run label: ' + self.run_token)


def backup(docker, app_image, pg_image):
    raw, config, password = connection()
    keeper_id = docker.helper(app_image, 'source', network='bridge', env={'DATABASE_URL': raw})
    keeper = docker.popen(['start', '--attach', '--interactive', keeper_id])
    try:
        value = keeper.stdout.readline(65537)
        require(value.endswith(b'\n') and len(value) <= 65536,
                'The source schema, runtime role, RLS policies, or snapshot could not be verified.')
        check = json.loads(value)
        require(validate_manifest(check['manifest']) == CURRENT_FORMAT,
                'New backups require the complete twelve-table application schema.')
        snapshot = check['snapshot']
        require(re.fullmatch(r'[A-Fa-f0-9]+-[A-Fa-f0-9]+-[0-9]+', snapshot), 'The exported snapshot identifier is invalid.')
        environment = {**config, 'PGPASSFILE': '/tmp/pgpass', 'PGSSLMODE': 'verify-full',
                       'PGSSLROOTCERT': '/run/amf/supabase-ca.crt', 'PGCONNECT_TIMEOUT': '10',
                       'PGAPPNAME': 'amf-recovery-dump',
                       'PGOPTIONS': '-c default_transaction_read_only=on -c statement_timeout=300000'}
        flags = ['--format=custom', '--schema=amf', '--strict-names', '--enable-row-security',
                 '--column-inserts', '--no-privileges', '--no-comments', '--no-security-labels',
                 '--no-publications', '--no-subscriptions', '--no-password', '--lock-wait-timeout=10000',
                 '--snapshot=' + snapshot]
        dump_id = docker.create(pg_image, ['-c', 'umask 077; cat > /tmp/pgpass; exec pg_dump "$@"', 'pg_dump'] + flags,
            network='bridge', env=environment, entrypoint='/bin/sh', stage='create-source-dump-helper', memory='1g',
            mounts=[(STAGE / 'supabase-ca.crt', '/run/amf/supabase-ca.crt')],
            extra=['--tmpfs', f'/tmp:rw,nosuid,nodev,noexec,size=1m,mode=0700,uid={os.geteuid()},gid={os.getegid()}'])
        archive = docker.run(['start', '--attach', '--interactive', dump_id], pgpass(config, password), MAX_ARCHIVE,
                             stage='export-amf-archive')
        require(archive.startswith(b'PGDMP'), 'PostgreSQL did not produce a complete custom-format archive.')
    finally:
        keeper.stdin.close()
        if keeper.poll() is None:
            try:
                keeper.wait(timeout=10)
            except subprocess.TimeoutExpired:
                keeper.kill()
        keeper.stdout.close()
    require(keeper.wait() == 0, 'The source snapshot keeper did not complete cleanly.')
    manifest = json.dumps(check['manifest'], sort_keys=True, separators=(',', ':')).encode()
    require(len(manifest) <= 65536, 'The backup manifest is too large.')
    payload = struct.pack('>I', len(manifest)) + manifest + archive
    del archive
    encryption = docker.helper(app_image, 'encrypt', key=True)
    envelope = docker.run(['start', '--attach', '--interactive', encryption], payload, MAX_ENVELOPE, stage='encrypt-backup')
    del payload
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    name = f'amf-schema-{stamp}-{secrets.token_hex(6)}.amfenc'
    temporary = BACKUPS / (name + '.partial')
    save_new(temporary, envelope)
    os.rename(temporary, BACKUPS / name)
    sync_directory(BACKUPS)
    return name


def unpack(payload):
    require(len(payload) >= 9, 'The authenticated backup is incomplete.')
    size = struct.unpack('>I', payload[:4])[0]
    require(0 < size <= 65536 and 4 + size < len(payload), 'The authenticated backup manifest is invalid.')
    manifest = json.loads(payload[4:4 + size])
    version = validate_manifest(manifest)
    # Keep one plaintext backing buffer instead of copying a large binary
    # archive again. subprocess stdin accepts this read-only memory view.
    archive = memoryview(payload)[4 + size:]
    require(archive[:5] == b'PGDMP' and len(archive) <= ARCHIVE_LIMITS[version],
            'The authenticated backup format is unsupported.')
    return manifest, archive


def rehearse(docker, name, app_image, pg_image, pg_uid, pg_gid):
    require(FILENAME.fullmatch(name), 'Supply the backup filename from the protected backup directory.')
    envelope = read_protected(BACKUPS / name, MAX_ENVELOPE)
    envelope_digest = hashlib.sha256(envelope).hexdigest()
    decryptor = docker.helper(app_image, 'decrypt', key=True)
    # Authentication completes in the helper before it emits any plaintext.
    payload = docker.run(['start', '--attach', '--interactive', decryptor], envelope, MAX_ENVELOPE, stage='decrypt-backup')
    del envelope
    expected, archive = unpack(payload)
    del payload
    password = secrets.token_hex(32)
    target = docker.create(pg_image,
        ['postgres', '-c', 'listen_addresses=127.0.0.1', '-c', 'shared_buffers=32MB', '-c', 'max_connections=10',
         '-c', 'unix_socket_permissions=0700', '-c', 'log_statement=none', '-c', 'log_min_error_statement=panic',
         '-c', 'max_wal_size=256MB', '-c', 'min_wal_size=64MB', '-c', 'checkpoint_timeout=60s'],
        entrypoint=None, user='postgres', interactive=False, memory='1536m', stage='create-rehearsal-database',
        env={'POSTGRES_DB': 'amf_recovery', 'POSTGRES_PASSWORD': password,
             'POSTGRES_INITDB_ARGS': '--auth-local=trust --auth-host=scram-sha-256'},
        extra=['--tmpfs', f'/var/lib/postgresql/data:rw,nosuid,nodev,size=1024m,mode=0700,uid={pg_uid},gid={pg_gid}',
               '--tmpfs', f'/var/run/postgresql:rw,nosuid,nodev,size=1m,mode=0700,uid={pg_uid},gid={pg_gid}',
               '--tmpfs', f'/tmp:rw,nosuid,nodev,noexec,size=1m,mode=0700,uid={pg_uid},gid={pg_gid}'])
    docker.run(['start', target], stage='start-rehearsal-database')
    for attempt in range(30):
        ready = subprocess.run(docker.command + ['exec', target, 'pg_isready', '--host=127.0.0.1',
            '--username=postgres', '--dbname=amf_recovery'], stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, timeout=5, check=False)
        if ready.returncode == 0:
            break
        time.sleep(1)
    else:
        raise RecoveryError('The isolated PostgreSQL rehearsal did not become ready.')
    sql = ['exec', '--interactive', target, 'psql', '--no-psqlrc', '--no-password',
           '--set', 'ON_ERROR_STOP=1', '--username=postgres', '--dbname=amf_recovery']
    docker.run(sql, b'CREATE ROLE amf_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;',
               stage='create-rehearsal-role')
    # The authenticated archive was already limited to AMF at export; restoring
    # the complete AMF-only archive makes a second schema filter redundant.
    docker.run(['exec', '--interactive', target, '/bin/sh', '-c', RESTORE_COMMAND, 'pg_restore',
                '--username=postgres', '--dbname=amf_recovery', '--no-owner', '--no-privileges', '--no-tablespaces',
                '--no-publications', '--no-subscriptions', '--single-transaction', '--exit-on-error', '--no-password'], archive,
               stage='restore-amf-archive')
    del archive
    # The SQL is trusted repository code, not a migration that could seed or
    # transform recovered records. It is only applied inside the new container.
    role_sql = read_protected(ROLE_SQL, 65536, mode=None)
    docker.run(sql, role_sql, stage='restore-app-privileges')
    reader = ('CREATE ROLE amf_recovery_reader LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB '
              "NOCREATEROLE NOREPLICATION PASSWORD '" + password + "'; GRANT amf_app TO amf_recovery_reader;").encode()
    docker.run(sql, reader, stage='create-verification-role')
    verifier = docker.helper(app_image, 'verify', network='container:' + target,
        env={'DATABASE_URL': 'postgresql://amf_recovery_reader:' + password + '@127.0.0.1:5432/amf_recovery?sslmode=disable',
             'AMF_RECOVERY_FORMAT': expected['format']})
    actual = json.loads(docker.run(['start', '--attach', '--interactive', verifier], stage='verify-restored-manifest'))['manifest']
    validate_manifest(actual)
    require(expected == actual, 'Restored schema or row contents differ from the source snapshot.')
    files = next((table for table in actual['tables'] if table['name'] == 'lesson_files'), None)
    mail = [table for table in actual['tables'] if table['name'] in MAIL_TABLES]
    report = {'status': 'passed', 'scope': 'amf schema and data only', 'backup': name,
              'backupSha256': envelope_digest, 'format': actual['format'],
              'checkedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'tables': len(actual['tables']), 'rows': sum(t['rows'] for t in actual['tables']),
              'appImageId': app_image, 'postgresImageId': pg_image,
              'restrictedRoleAndRlsVerified': True, 'offHostCopyVerified': False,
              'supabaseAuthRecoveryVerified': False,
              'mailEncryptionKeyRecoveryVerified': False,
              'mailProviderRecoveryVerified': False,
              'staffMail': {'included': len(mail) == len(MAIL_TABLES),
                            'rows': sum(table['rows'] for table in mail),
                            'encryptedBytes': sum(table['bytes'] for table in mail)},
              'curriculumFiles': {'included': files is not None, 'count': files['rows'] if files else 0,
                                  'bytes': files['bytes'] if files else 0}}
    report_name = name + '.restore-' + secrets.token_hex(4) + '.json'
    save_new(BACKUPS / report_name, (json.dumps(report, indent=2) + '\n').encode())
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['backup', 'rehearse', 'backup-and-rehearse'])
    parser.add_argument('filename', nargs='?')
    parser.add_argument('--app-image', required=True)
    parser.add_argument('--pg-image', default='postgres:17.12-bookworm')
    args = parser.parse_args()
    require((args.operation == 'rehearse') == bool(args.filename), 'Only rehearse accepts and requires a backup filename.')
    check_available_memory(Path('/proc/meminfo').read_text())
    safe_path(STAGE)
    safe_path(HELPER)
    safe_path(ROLE_SQL)
    if not BACKUPS.exists():
        BACKUPS.mkdir(mode=0o700)
    require(stat.S_ISDIR(safe_path(BACKUPS, 0o700).st_mode), 'The backup directory must be private.')
    # Missing keys are never silently replaced when any existing backup is present.
    if not KEY.exists():
        require(args.operation != 'rehearse' and not any(BACKUPS.iterdir()),
                'The existing backup key is missing. Restore it from its protected escrow before continuing.')
        save_new(KEY, secrets.token_bytes(32))
    require(len(read_protected(KEY, 32)) == 32, 'The backup key must be exactly 32 bytes.')
    docker = Docker()
    try:
        app_image = docker.image(args.app_image)
        pg_image = docker.image(args.pg_image)
        probe = docker.create(pg_image, ['-c', 'id -u postgres; id -g postgres; pg_dump --version; pg_restore --version; postgres --version'],
                              entrypoint='/bin/sh', user='postgres', stage='create-postgres-tool-probe')
        details = docker.run(['start', '--attach', '--interactive', probe], stage='probe-postgres-tools').decode().splitlines()
        require(len(details) == 5 and details[0].isdigit() and details[1].isdigit(), 'PostgreSQL tool probing failed.')
        for program, output in zip(('pg_dump', 'pg_restore', 'postgres'), details[2:]):
            check_postgres_version(output, program)
        name = args.filename if args.operation == 'rehearse' else backup(docker, app_image, pg_image)
        print(json.dumps({'encryptedBackup': name}), flush=True)
        if args.operation != 'backup':
            print(json.dumps(rehearse(docker, name, app_image, pg_image, details[0], details[1])), flush=True)
    finally:
        docker.cleanup()


if __name__ == '__main__':
    os.umask(0o077)
    def cancel(_signum, _frame):
        raise RecoveryError('Recovery was interrupted or exceeded its fifteen-minute deadline.')
    signal.signal(signal.SIGALRM, cancel)
    signal.signal(signal.SIGTERM, cancel)
    signal.signal(signal.SIGINT, cancel)
    signal.alarm(RUN_SECONDS)
    try:
        main()
    except RecoveryError as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
    except Exception:
        print('Recovery failed safely; private configuration and database diagnostics were not printed.', file=sys.stderr)
        sys.exit(1)
    finally:
        signal.alarm(0)
