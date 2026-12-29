"""Focused host-orchestration tests; no Docker daemon or real credentials."""
import importlib.util
import base64
import io
import json
import os
from pathlib import Path
import struct
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / 'deploy/staging/recovery.py'
spec = importlib.util.spec_from_file_location('amf_recovery', SCRIPT)
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)


def fixture_manifest(version):
    return {'format': version, 'pgMajor': 17, 'schema': 'a' * 64,
            'tables': [{'name': name, 'rows': 0, 'sha256': 'b' * 64,
                        **({'bytes': 0} if name == 'lesson_files' or name in recovery.MAIL_TABLES else {})}
                       for name in recovery.FORMAT_TABLES[version]]}


class RecoveryTests(unittest.TestCase):
    def test_available_memory_admission_bound(self):
        recovery.check_available_memory('MemAvailable:    3145728 kB\n')
        for text in ['MemAvailable: 3145727 kB\n', 'MemFree: 99999999 kB\n']:
            with self.assertRaises(recovery.RecoveryError):
                recovery.check_available_memory(text)

    def test_postgres_clients_and_server_require_17_12_or_later_within_major_17(self):
        for program in ['pg_dump', 'pg_restore', 'postgres']:
            for version in ['17.12', '17.13 (Debian 17.13-1)']:
                recovery.check_postgres_version(f'{program} (PostgreSQL) {version}', program)
            for version in ['17.1', '17.11', '16.12', '18.12', '17.12beta1', '17.invalid']:
                with self.assertRaises(recovery.RecoveryError):
                    recovery.check_postgres_version(f'{program} (PostgreSQL) {version}', program)

    def test_docker_environment_uses_stdin_even_under_sudo(self):
        docker = recovery.Docker()
        calls = []

        def run(args, data=b'', **kwargs):
            calls.append((args, data, kwargs))
            return (64 * 'a' + '\n').encode()

        with patch.object(docker, 'run', side_effect=run), patch.object(recovery.os, 'geteuid', return_value=983):
            docker.create('sha256:' + 64 * 'b', ['helper.mjs'], env={
                'DATABASE_URL': 'postgresql://synthetic:password@localhost/test',
                'POSTGRES_PASSWORD': 'synthetic-password',
                'PGHOST': 'localhost',
            })
        args, data, kwargs = calls[0]
        self.assertIn('--env-file', args)
        self.assertEqual(args[args.index('--env-file') + 1], '/dev/stdin')
        self.assertNotIn('--env', args)
        self.assertNotIn('password', ' '.join(args))
        self.assertEqual(kwargs, {'stage': 'create-container'})
        self.assertIn(b'DATABASE_URL=postgresql://synthetic:password@localhost/test\n', data)
        self.assertIn(b'POSTGRES_PASSWORD=synthetic-password\n', data)
        self.assertIn(b'PGHOST=localhost\n', data)
        self.assertEqual(args[args.index('--network') + 1], 'none')
        self.assertNotIn('--publish', args)
        self.assertNotIn('/var/run/docker.sock', ' '.join(args))

    def test_container_configuration_rejects_injected_lines(self):
        docker = recovery.Docker()
        with patch.object(docker, 'run') as run:
            for value in ['safe\nOTHER=unsafe', 'safe\runsafe', 'safe\0unsafe']:
                with self.assertRaises(recovery.RecoveryError):
                    docker.create('fixture', [], env={'DATABASE_URL': value})
            run.assert_not_called()

    def test_failure_identifies_stage_without_printing_child_output(self):
        docker = recovery.Docker()
        process = SimpleNamespace(stdin=io.BytesIO(), stdout=io.BytesIO(b'synthetic private diagnostic'),
                                  wait=lambda **_kwargs: 37, poll=lambda: 37)
        with patch.object(docker, 'popen', return_value=process):
            with self.assertRaisesRegex(recovery.RecoveryError, r'restore-amf-archive failed \(exit 37\)') as error:
                docker.run(['fixture'], stage='restore-amf-archive')
        self.assertNotIn('private', str(error.exception))

    def test_restore_diagnostics_are_exact_allowlisted_constants(self):
        docker = recovery.Docker()
        for output, expected in [(b'AMF_RESTORE_SCHEMA_MISSING\n', 'diagnostic=missing-amf-schema'),
                                 (b'private value AMF_RESTORE_SCHEMA_MISSING\n', None)]:
            process = SimpleNamespace(stdin=io.BytesIO(), stdout=io.BytesIO(output),
                                      wait=lambda **_kwargs: 1, poll=lambda: 1)
            with patch.object(docker, 'popen', return_value=process):
                with self.assertRaises(recovery.RecoveryError) as error:
                    docker.run(['fixture'], stage='restore-amf-archive')
            if expected:
                self.assertIn(expected, str(error.exception))
            else:
                self.assertNotIn('diagnostic=', str(error.exception))
            self.assertNotIn('private value', str(error.exception))

    def test_restore_header_redacts_records_and_ignores_following_sql_lines(self):
        header = ('pg_restore: error: could not read from input file: unexpected end of file '
                  '"synthetic private record" guardian@example.invalid '
                  '123e4567-e89b-12d3-a456-426614174000 secret_unquoted_name '
                  'CONTEXT: INSERT INTO amf.accounts VALUES (private);\nDETAIL: private\n')
        output = b'AMF_RESTORE_READ\nAMF_RESTORE_HEADER64=' + base64.b64encode(header.encode()) + b'\n'
        diagnostic = recovery.restore_diagnostic(output)
        self.assertIn('archive-read-failed', diagnostic)
        self.assertIn('could not read from input file: unexpected end of file', diagnostic)
        for private in ['synthetic', 'guardian', '123e4567', 'secret_unquoted_name', 'CONTEXT', 'INSERT', 'DETAIL']:
            self.assertNotIn(private, diagnostic)

    def test_parameter_identifier_and_statement_class_are_narrow_metadata(self):
        for phrase in ['unrecognized parameter', 'unrecognized configuration parameter']:
            header = f'pg_restore: error: could not execute query: ERROR: {phrase} "synthetic_setting"\n'
            output = (b'AMF_RESTORE_UNSUPPORTED_SETTING\nAMF_RESTORE_HEADER64='
                      + base64.b64encode(header.encode()) + b'\nAMF_RESTORE_STATEMENT=SET\n')
            diagnostic = recovery.restore_diagnostic(output)
            self.assertIn('; parameter=synthetic_setting', diagnostic)
            self.assertIn('; statement=SET', diagnostic)
        for unsafe in ['guardian@example.invalid', 'contains spaces', 'identifier;DROP', 'a' * 65]:
            header = f'pg_restore: error: unrecognized parameter "{unsafe}"\n'
            output = (b'AMF_RESTORE_UNSUPPORTED_SETTING\nAMF_RESTORE_HEADER64='
                      + base64.b64encode(header.encode()) + b'\nAMF_RESTORE_STATEMENT=SET secret\n')
            diagnostic = recovery.restore_diagnostic(output)
            self.assertNotIn('; parameter=', diagnostic)
            self.assertNotIn('; statement=', diagnostic)
            self.assertNotIn(unsafe, diagnostic)

    def test_pgpass_escapes_password_without_echoing_it(self):
        config = {'PGHOST': 'host', 'PGPORT': '5432', 'PGDATABASE': 'database', 'PGUSER': 'user'}
        self.assertEqual(recovery.pgpass(config, 'a:b\\c'), b'host:5432:database:user:a\\:b\\\\c\n')

    def test_protected_file_permissions_and_links(self):
        with tempfile.TemporaryDirectory(prefix='amf-recovery-test-') as directory:
            key = Path(directory) / 'key'
            recovery.save_new(key, b'k' * 32)
            self.assertEqual(recovery.read_protected(key, 32), b'k' * 32)
            key.chmod(0o644)
            with self.assertRaises(recovery.RecoveryError):
                recovery.read_protected(key, 32)
            key.chmod(0o600)
            link = Path(directory) / 'link'
            link.symlink_to(key)
            with self.assertRaises(recovery.RecoveryError):
                recovery.read_protected(link, 32)
            link.unlink()
            os.link(key, link)
            with self.assertRaises(recovery.RecoveryError):
                recovery.read_protected(key, 32)

    def test_payload_limits_and_archive_format(self):
        manifest = fixture_manifest(recovery.LEGACY_FORMAT)
        body = json.dumps(manifest).encode()
        payload = struct.pack('>I', len(body)) + body + b'PGDMP synthetic archive'
        self.assertEqual(recovery.unpack(payload), (manifest, b'PGDMP synthetic archive'))
        for invalid in [b'', struct.pack('>I', 65537), payload[:-23] + b'not a pg archive']:
            with self.assertRaises((recovery.RecoveryError, ValueError)):
                recovery.unpack(invalid)

    def test_explicit_manifest_versions_reject_missing_or_extra_tables(self):
        for version in [recovery.LEGACY_FORMAT, recovery.CURRICULUM_FORMAT, recovery.CURRENT_FORMAT]:
            self.assertEqual(recovery.validate_manifest(fixture_manifest(version)), version)
        invalid = fixture_manifest(recovery.CURRENT_FORMAT)
        invalid['format'] = recovery.LEGACY_FORMAT
        with self.assertRaises(recovery.RecoveryError):
            recovery.validate_manifest(invalid)
        invalid = fixture_manifest(recovery.LEGACY_FORMAT)
        invalid['format'] = recovery.CURRENT_FORMAT
        with self.assertRaises(recovery.RecoveryError):
            recovery.validate_manifest(invalid)
        invalid['format'] = 'amf-schema-backup/v4'
        with self.assertRaises(recovery.RecoveryError):
            recovery.validate_manifest(invalid)

    def test_current_binary_archive_bound_preserves_legacy_cap_without_copying(self):
        archive = b'PGDMP' + bytes(33 * 1024 * 1024)
        for version in [recovery.LEGACY_FORMAT, recovery.CURRICULUM_FORMAT, recovery.CURRENT_FORMAT]:
            body = json.dumps(fixture_manifest(version)).encode()
            payload = struct.pack('>I', len(body)) + body + archive
            if version == recovery.LEGACY_FORMAT:
                with self.assertRaises(recovery.RecoveryError):
                    recovery.unpack(payload)
            else:
                manifest, restored = recovery.unpack(payload)
                self.assertEqual(manifest['format'], version)
                self.assertIsInstance(restored, memoryview)
                self.assertIs(restored.obj, payload)
                self.assertEqual(restored, archive)

    def test_file_manifest_bounds_match_full_library_capacity(self):
        manifest = fixture_manifest(recovery.CURRENT_FORMAT)
        files = next(table for table in manifest['tables'] if table['name'] == 'lesson_files')
        files.update(rows=16, bytes=128 * 1024 * 1024)
        recovery.validate_manifest(manifest)
        for rows, size in [(16, 128 * 1024 * 1024 + 1), (1, 8 * 1024 * 1024 + 1), (1, 0)]:
            files.update(rows=rows, bytes=size)
            with self.assertRaises(recovery.RecoveryError):
                recovery.validate_manifest(manifest)

    def test_v3_requires_all_mail_tables_and_preserves_v2_shape(self):
        current = fixture_manifest(recovery.CURRENT_FORMAT)
        curriculum = fixture_manifest(recovery.CURRICULUM_FORMAT)
        self.assertEqual(len(current['tables']), 12)
        self.assertEqual(len(curriculum['tables']), 9)
        current['tables'] = curriculum['tables']
        with self.assertRaises(recovery.RecoveryError):
            recovery.validate_manifest(current)
        curriculum['tables'] = fixture_manifest(recovery.CURRENT_FORMAT)['tables']
        with self.assertRaises(recovery.RecoveryError):
            recovery.validate_manifest(curriculum)

    def test_mail_ciphertext_limit_is_combined_and_requires_explicit_byte_totals(self):
        manifest = fixture_manifest(recovery.CURRENT_FORMAT)
        mail = [table for table in manifest['tables'] if table['name'] in recovery.MAIL_TABLES]
        mail[0].update(rows=1, bytes=32 * 1024 * 1024)
        mail[1].update(rows=1, bytes=96 * 1024 * 1024)
        recovery.validate_manifest(manifest)
        mail[2].update(rows=1, bytes=1)
        with self.assertRaises(recovery.RecoveryError):
            recovery.validate_manifest(manifest)
        mail[2].update(rows=0, bytes=0)
        for invalid in [True, -1, 0, '128', None]:
            mail[0]['bytes'] = invalid
            with self.assertRaises(recovery.RecoveryError):
                recovery.validate_manifest(manifest)
        mail[0].update(rows=0, bytes=1)
        with self.assertRaises(recovery.RecoveryError):
            recovery.validate_manifest(manifest)
        del mail[0]['bytes']
        with self.assertRaises(recovery.RecoveryError):
            recovery.validate_manifest(manifest)

    def test_cleanup_attempts_all_containers_after_a_removal_failure(self):
        docker = recovery.Docker()
        docker.containers = ['a' * 64, 'b' * 64]
        calls = []

        def run(args, **_kwargs):
            calls.append(args)
            if len(calls) == 1:
                raise recovery.subprocess.TimeoutExpired(args, 15)
            return SimpleNamespace(returncode=0, stderr=b'')

        with patch.object(recovery.subprocess, 'run', side_effect=run):
            with self.assertRaisesRegex(recovery.RecoveryError, 'cleanup was incomplete'):
                docker.cleanup()
        self.assertEqual([args[-1] for args in calls], ['b' * 64, 'a' * 64])

    def test_interrupted_creation_is_tracked_and_only_same_run_is_removed(self):
        docker = recovery.Docker()
        with patch.object(docker, 'run', side_effect=recovery.RecoveryError('Interrupted')):
            with self.assertRaises(recovery.RecoveryError):
                docker.create('fixture', [])
        self.assertEqual(len(docker.pending_names), 1)
        calls = []

        def run(args, **_kwargs):
            calls.append(args)
            return SimpleNamespace(returncode=0, stderr=b'', stdout=('c' * 64 + ' ' + docker.run_token).encode())

        with patch.object(recovery.subprocess, 'run', side_effect=run):
            docker.cleanup()
        self.assertEqual(calls[0][-1], docker.pending_names[0])
        self.assertEqual(calls[1][-3:], ['rm', '--force', 'c' * 64])
        calls.clear()
        with patch.object(recovery.subprocess, 'run', return_value=SimpleNamespace(
                returncode=0, stderr=b'', stdout=('c' * 64 + ' another-run').encode())) as run_foreign:
            docker.cleanup()
        self.assertEqual(run_foreign.call_count, 1)


if __name__ == '__main__':
    unittest.main()
