#!/usr/bin/env node
import { constants } from 'node:fs';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { parseEnv } from 'node:util';

class PreparationError extends Error {}
const fail = (message) => {
  throw new PreparationError(message);
};

async function checkPath(filename) {
  if (!path.isAbsolute(filename) || path.normalize(filename) !== filename)
    fail('Supply one absolute, normalized environment file path.');
  let current = path.parse(filename).root;
  const parts = filename.slice(current.length).split(path.sep);
  for (const part of parts.slice(0, -1)) {
    current = path.join(current, part);
    const stat = await lstat(current);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      fail('The environment path must not contain symbolic links.');
    // A sticky system temporary directory is safe above an owned private directory.
    if ((stat.mode & 0o022) && !(stat.mode & 0o1000))
      fail('The environment path has a writable, unprotected parent directory.');
    if (stat.uid !== 0 && stat.uid !== process.geteuid())
      fail('The environment path has a parent owned by another user.');
  }
  const stat = await lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1)
    fail('The environment file must be a regular file with no links.');
  if (stat.uid !== process.geteuid() || (stat.mode & 0o7777) !== 0o600)
    fail('Run as the environment file owner and require file mode 0600.');
  return stat;
}

async function prepare(filename) {
  const original = await checkPath(filename);
  let source;
  let temporary;
  let output;
  try {
    source = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
    const opened = await source.stat();
    if (opened.ino !== original.ino || opened.dev !== original.dev)
      fail('The environment file changed during preparation.');
    if (opened.size > 65536) fail('The environment file is unexpectedly large.');
    const text = await source.readFile('utf8');
    if (text.includes('\r') || text.includes('\0'))
      fail('Use LF line endings and remove carriage returns or NUL characters.');
    const values = parseEnv(text);
    const password = values.AMF_DATABASE_PASSWORD;
    if (typeof password !== 'string' || !password.trim())
      fail('AMF_DATABASE_PASSWORD is missing or blank.');
    for (const [key, value] of Object.entries(values)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || /[\r\n\0]/.test(value))
        fail('Environment keys must be valid and values must be single-line text.');
    }
    const encoded = encodeURIComponent(password).replace(/[!'()*]/g, (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    values.DATABASE_URL =
      `postgresql://amf_staging_runtime.qasgliawnpetgdxmevch:${encoded}` +
      '@aws-1-eu-west-2.pooler.supabase.com:5432/postgres' +
      '?sslmode=verify-full&sslrootcert=/run/amf/supabase-ca.crt';
    delete values.AMF_DATABASE_PASSWORD;
    // Docker --env-file takes literal values: dotenv quoting/comments have already
    // been interpreted by parseEnv. Do not add shell or JSON quotes here.
    const serialized = Object.entries(values)
      .map(([key, value]) => `${key}=${value}\n`)
      .join('');
    const directory = path.dirname(filename);
    temporary = path.join(directory, `.amf-env-${randomUUID()}.tmp`);
    output = await open(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    await output.chmod(0o600);
    await output.writeFile(serialized, 'utf8');
    await output.sync();
    await output.close();
    output = undefined;
    const latest = await checkPath(filename);
    if (
      latest.ino !== original.ino ||
      latest.dev !== original.dev ||
      latest.size !== opened.size ||
      latest.mtimeMs !== opened.mtimeMs ||
      latest.ctimeMs !== opened.ctimeMs
    )
      fail('The environment file changed during preparation.');
    await rename(temporary, filename);
    temporary = undefined;
    const directoryHandle = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      await directoryHandle.sync();
    } finally {
      await directoryHandle.close();
    }
  } finally {
    await output?.close().catch(() => {});
    if (temporary) await unlink(temporary).catch(() => {});
    await source?.close().catch(() => {});
  }
}

try {
  if (Number(process.versions.node.split('.')[0]) < 24)
    fail('Node.js 24 or newer is required.');
  if (process.argv.length !== 3) fail('Supply exactly one environment file path.');
  await prepare(process.argv[2]);
  console.log('Staging environment prepared.');
} catch (error) {
  console.error(
    error instanceof PreparationError
      ? error.message
      : 'Unable to prepare the staging environment safely.',
  );
  process.exitCode = 1;
}
