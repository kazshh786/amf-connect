import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
const children: ChildProcess[] = [];
const env = {
  ...process.env,
  NODE_ENV: 'development',
  AMF_DEMO_MODE: 'true',
  DATABASE_URL: '',
  SUPABASE_URL: '',
  SUPABASE_PUBLISHABLE_KEY: '',
  SUPABASE_SECRET_KEY: '',
  ALLOW_ACCOUNT_INVITES: 'false',
  ALLOW_LIVE_DELIVERY: 'false',
  AMF_DATA_DIR: process.env.AMF_DATA_DIR || '.data/demo',
  HOST: '127.0.0.1',
  PORT: process.env.PORT || '5100',
};
mkdirSync(path.dirname(path.resolve(env.AMF_DATA_DIR)), { recursive: true });
function run(args: string[]) {
  const child = spawn(process.execPath, args, { stdio: 'inherit', env });
  children.push(child);
  child.on('exit', (code) => {
    if (code && !stopping) shutdown(code);
  });
}
let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(code), 300).unref();
}
process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());
run(['--import', 'tsx', 'apps/api/src/server.ts']);
run(['node_modules/vite/bin/vite.js', '--config', 'apps/web/vite.config.ts']);
