#!/usr/bin/env node
/**
 * ScreenCast Global Pro — one-click local launcher.
 *
 * Runs the whole platform on this computer with nothing but Node.js installed:
 *   - an embedded PostgreSQL 16 server (data kept in .screencast-local/pgdata)
 *   - the backend API (scheduler + realtime included, no Redis needed for one instance)
 *   - the admin dashboard (Next.js)
 *   - the screen player (static build)
 *   - a single-port gateway, so everything lives at http://localhost:8080
 *
 * Usage:  node tools/launcher/start.mjs [--rebuild] [--no-open] [--port 8080]
 * Stop:   press Ctrl+C in the launcher window (or close it).
 *
 * This is for local use, demos and small LAN deployments (a few screens). For production use
 * the Docker / Terraform deployment in docs/DEPLOYMENT.md (TLS, Redis, managed Postgres).
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertIfNeeded, copyData } from './utf8-db.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const STATE = join(ROOT, '.screencast-local');
const LOGS = join(STATE, 'logs');
const IS_WIN = process.platform === 'win32';
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };

const C = process.stdout.isTTY && !process.env.NO_COLOR
  ? { b: (s) => `\x1b[1m${s}\x1b[0m`, g: (s) => `\x1b[32m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m`, r: (s) => `\x1b[31m${s}\x1b[0m`, d: (s) => `\x1b[2m${s}\x1b[0m` }
  : { b: (s) => s, g: (s) => s, y: (s) => s, r: (s) => s, d: (s) => s };
const step = (msg) => console.log(`${C.b('›')} ${msg}`);
const ok = (msg) => console.log(`  ${C.g('✓')} ${msg}`);
const warn = (msg) => console.log(`  ${C.y('!')} ${msg}`);
function die(msg, hint) {
  console.error(`\n${C.r('✗ ' + msg)}`);
  if (hint) console.error(`  ${hint}`);
  shutdown(1);
  return new Promise(() => {}); // never resolves: the process is exiting
}

// ---------------------------------------------------------------------------------------------
// 0. Preconditions
// ---------------------------------------------------------------------------------------------
const [major] = process.versions.node.split('.').map(Number);
if (major < 22) {
  console.error(`ScreenCast needs Node.js 22 or newer (found ${process.version}). Install the LTS version from https://nodejs.org`);
  process.exit(1);
}
mkdirSync(LOGS, { recursive: true });

const children = [];
let pg = null;
let gateway = null;
let shuttingDown = false;

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${C.b('›')} Stopping ScreenCast...`);
  gateway?.close();
  for (const c of children) {
    if (c.exitCode === null && c.signalCode === null) {
      try { IS_WIN ? spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' }) : c.kill('SIGTERM'); } catch { /* already gone */ }
    }
  }
  await Promise.all(children.map((c) => new Promise((r) => {
    if (c.exitCode !== null || c.signalCode !== null) return r();
    const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch { /* ignore */ } r(); }, 8000);
    c.once('exit', () => { clearTimeout(t); r(); });
  })));
  if (pg) { try { await pg.stop(); ok('Database stopped'); } catch { /* ignore */ } }
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('SIGHUP', () => shutdown(0));

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------
function readJson(file, def) { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return def; } }

/** Run a command to completion, logging to a file; resolves on exit 0. */
function run(label, cmd, cmdArgs, { cwd = ROOT, env = {}, logName } = {}) {
  return new Promise((res, rej) => {
    const logFile = join(LOGS, `${logName ?? label.replace(/\W+/g, '-').toLowerCase()}.log`);
    const out = createWriteStream(logFile, { flags: 'w' });
    const child = spawn(cmd, cmdArgs, { cwd, env: { ...process.env, ...env }, shell: IS_WIN, windowsHide: true });
    children.push(child);
    let tail = '';
    const onData = (d) => { out.write(d); tail = (tail + d.toString()).slice(-4000); };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (e) => rej(new Error(`${label}: ${e.message}`)));
    child.on('exit', (code) => {
      out.end();
      children.splice(children.indexOf(child), 1);
      if (code === 0) res();
      else rej(Object.assign(new Error(`${label} failed (exit ${code}). Full log: ${logFile}`), { tail }));
    });
  });
}

/** Start a long-running service; its output goes to .screencast-local/logs/<name>.log. */
function service(name, cmd, cmdArgs, { cwd, env }) {
  const logFile = join(LOGS, `${name}.log`);
  const out = createWriteStream(logFile, { flags: 'a' });
  out.write(`\n----- ${new Date().toISOString()} starting ${name} -----\n`);
  const child = spawn(cmd, cmdArgs, { cwd, env: { ...process.env, ...env }, windowsHide: true });
  children.push(child);
  let tail = '';
  const onData = (d) => { out.write(d); tail = (tail + d.toString()).slice(-4000); };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`\n${C.r(`✗ ${name} stopped unexpectedly (${signal ?? 'exit ' + code}).`)} Last output:\n${C.d(tail.trim().split('\n').slice(-25).join('\n'))}\n  Full log: ${logFile}`);
    shutdown(1);
  });
  return child;
}

function portFree(port, host = '0.0.0.0') {
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => res(false));
    s.listen(port, host, () => s.close(() => res(true)));
  });
}
function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
  });
}
async function waitFor(url, label, timeoutMs = 180_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (shuttingDown) return;
    const status = await new Promise((r) => {
      const req = http.get(url, (res) => { res.resume(); r(res.statusCode); });
      req.on('error', () => r(0));
      req.setTimeout(3000, () => { req.destroy(); r(0); });
    });
    if (status && status < 500) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  return die(`${label} did not become ready in time.`, `See the logs in ${LOGS}`);
}
function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => i.address);
}
function openBrowser(url) {
  try {
    if (IS_WIN) spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  } catch { /* the URL is printed anyway */ }
}

/** pnpm via corepack (bundled with Node 22-24) or, failing that, npx. */
let pnpmCmd = null;
function pnpm() {
  if (pnpmCmd) return pnpmCmd;
  const env = { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' };
  const tryCmd = (cmd, a) => spawnSync(cmd, [...a, '--version'], { cwd: ROOT, env, shell: IS_WIN, stdio: 'pipe', timeout: 180_000 }).status === 0;
  if (tryCmd('pnpm', [])) pnpmCmd = ['pnpm', []];
  else if (tryCmd('corepack', ['pnpm'])) pnpmCmd = ['corepack', ['pnpm']];
  else if (tryCmd('npx', ['--yes', 'pnpm@10.28.0'])) pnpmCmd = ['npx', ['--yes', 'pnpm@10.28.0']];
  else throw new Error('Could not run pnpm (the package manager this project uses). Check your internet connection, then run: npm install -g pnpm@10');
  return pnpmCmd;
}
const runPnpm = (label, a, o = {}) => { const [cmd, pre] = pnpm(); return run(label, cmd, [...pre, ...a], { ...o, env: { COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', ...(o.env ?? {}) } }); };

async function guarded(label, fn) {
  try { await fn(); }
  catch (e) {
    if (e.tail) console.error(C.d(e.tail.trim().split('\n').slice(-30).join('\n')));
    return die(e.message);
  }
}

// ---------------------------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------------------------
async function main() {
  console.log(`\n${C.b('ScreenCast Global Pro')} — local launcher ${C.d(`(${ROOT})`)}\n`);

  // Already running? Just open it.
  const wantPort = Number(opt('--port', process.env.SCREENCAST_PORT ?? 8080));
  const existing = await new Promise((r) => {
    const req = http.get({ host: '127.0.0.1', port: wantPort, path: '/__screencast_gateway' }, (res) => { res.resume(); r(res.headers['x-screencast-gateway'] === '1'); });
    req.on('error', () => r(false));
    req.setTimeout(1500, () => { req.destroy(); r(false); });
  });
  if (existing) {
    ok(`ScreenCast is already running at http://localhost:${wantPort}`);
    if (!flag('--no-open')) openBrowser(`http://localhost:${wantPort}`);
    process.exit(0);
  }

  // 1. Dependencies -------------------------------------------------------------------------
  const depsReady = existsSync(join(ROOT, 'node_modules', '.pnpm')) && existsSync(join(ROOT, 'tools', 'launcher', 'node_modules', 'embedded-postgres'));
  if (!depsReady) {
    step('Installing dependencies (first run only, needs internet, a few minutes)...');
    await guarded('install', () => runPnpm('install', ['install', '--frozen-lockfile'], { logName: 'install' }));
    ok('Dependencies installed');
  }

  // 2. Local secrets (random, generated once, never leave this computer) ------------------
  const secretsFile = join(STATE, 'secrets.json');
  let secrets = readJson(secretsFile, null);
  if (!secrets) {
    const rnd = () => randomBytes(32).toString('base64url');
    secrets = { jwtAccessSecret: rnd(), tokenPepper: rnd(), mfaEncryptionKey: rnd(), dbPassword: randomBytes(18).toString('base64url') };
    writeFileSync(secretsFile, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  }

  // 3. Database ----------------------------------------------------------------------------
  step('Starting the database...');
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const pgDir = join(STATE, 'pgdata');
  const pgPort = await freePort();
  let utf8Backup = null;
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  pg = new EmbeddedPostgres({
    databaseDir: pgDir, port: pgPort, user: 'screencast', password: secrets.dbPassword,
    persistent: true, createPostgresUser: isRoot, authMethod: 'scram-sha-256',
    // UTF-8 regardless of the system code page, so titles with emoji or non-Latin text can be stored.
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: (m) => { try { writeFileSync(join(LOGS, 'postgres.log'), m, { flag: 'a' }); } catch { /* ignore */ } },
    onError: (m) => { try { writeFileSync(join(LOGS, 'postgres.log'), `[ERROR] ${m}\n`, { flag: 'a' }); } catch { /* ignore */ } },
  });
  await guarded('database', async () => {
    if (!existsSync(join(pgDir, 'PG_VERSION'))) await pg.initialise();
    await pg.start();
    // A conversion whose copy did not finish last time is resumed from the recorded backup.
    const pendingFile = join(STATE, 'utf8-pending.json');
    utf8Backup = readJson(pendingFile, {}).backup ?? await convertIfNeeded({ root: ROOT, port: pgPort, password: secrets.dbPassword });
    if (utf8Backup) writeFileSync(pendingFile, JSON.stringify({ backup: utf8Backup }));
    try { await pg.createDatabase('screencast'); } catch (e) { if (!/already exists/i.test(String(e?.message ?? e))) throw e; }
  });
  if (utf8Backup) warn(`Database converted to UTF-8; the previous copy is kept as "${utf8Backup}"`);
  const DATABASE_URL = `postgresql://screencast:${encodeURIComponent(secrets.dbPassword)}@127.0.0.1:${pgPort}/screencast`;
  ok(`Database ready ${C.d(`(data in ${pgDir})`)}`);

  // 4. Build ---------------------------------------------------------------------------------
  const stampFile = join(STATE, 'build.json');
  const stamp = readJson(stampFile, {});
  const built = stamp.launcherBuild === 1
    && existsSync(join(ROOT, 'apps/backend-api/dist/main.js'))
    && existsSync(join(ROOT, 'apps/admin-web/.next/BUILD_ID'))
    && existsSync(join(ROOT, 'apps/player-web/dist/index.html'))
    && existsSync(join(ROOT, 'packages/database/dist'));
  const buildEnv = { DATABASE_URL, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' };
  if (!built || flag('--rebuild')) {
    step('Building the app (first run only, about 2-5 minutes)...');
    await guarded('build', async () => {
      await runPnpm('build shared packages', ['build:packages'], { env: buildEnv, logName: 'build-packages' });
      ok('Shared packages');
      await runPnpm('build API', ['--filter', '@screencast/backend-api', 'run', 'build'], { env: buildEnv, logName: 'build-api' });
      ok('API');
      // Empty NEXT_PUBLIC_API_URL = dashboard talks to the API on its own origin (through the gateway).
      await runPnpm('build dashboard', ['--filter', '@screencast/admin-web', 'run', 'build'], { env: { ...buildEnv, NEXT_PUBLIC_API_URL: '' }, logName: 'build-admin' });
      ok('Dashboard');
      await runPnpm('build player', ['--filter', '@screencast/player-web', 'run', 'build'], { env: { ...buildEnv, VITE_ENABLE_TEST_ADAPTER: 'false' }, logName: 'build-player' });
      ok('Screen player');
    });
    writeFileSync(stampFile, JSON.stringify({ launcherBuild: 1, builtAt: new Date().toISOString() }, null, 2));
  }

  // 5. Schema + reference data ---------------------------------------------------------------
  step('Preparing the database schema...');
  await guarded('migrate', async () => {
    await runPnpm('database migrations', ['--filter', '@screencast/database', 'run', 'migrate:deploy'], { env: { DATABASE_URL }, logName: 'migrate' });
    if (utf8Backup) {
      const n = await copyData({ root: ROOT, port: pgPort, password: secrets.dbPassword, backup: utf8Backup });
      rmSync(join(STATE, 'utf8-pending.json'), { force: true });
      ok(`Copied ${n} rows into the UTF-8 database`);
    }
    await runPnpm('reference data', ['--filter', '@screencast/database', 'run', 'seed'], { env: { DATABASE_URL }, logName: 'seed' });
  });
  ok('Schema up to date (roles, permissions and plans seeded; no demo data)');

  // 6. Services ------------------------------------------------------------------------------
  let port = wantPort;
  if (!(await portFree(port))) {
    for (port = wantPort + 1; port < wantPort + 20 && !(await portFree(port)); port++);
    warn(`Port ${wantPort} is busy, using ${port} instead`);
  }
  const lan = lanAddresses();
  const origins = ['localhost', '127.0.0.1', ...lan].map((h) => `http://${h}:${port}`);
  const publicUrl = lan[0] ? `http://${lan[0]}:${port}` : `http://localhost:${port}`;
  const apiPort = await freePort();
  const adminPort = await freePort();

  step('Starting the API and dashboard...');
  service('api', process.execPath, [join(ROOT, 'apps/backend-api/dist/main.js')], {
    cwd: STATE, // keeps any developer .env files out of the launcher's configuration
    env: {
      NODE_ENV: 'production', PORT: String(apiPort), DATABASE_URL,
      JWT_ACCESS_SECRET: secrets.jwtAccessSecret, TOKEN_PEPPER: secrets.tokenPepper, MFA_ENCRYPTION_KEY: secrets.mfaEncryptionKey,
      CORS_ORIGINS: origins.join(','), ADMIN_PUBLIC_URL: publicUrl,
      COOKIE_SECURE: 'false', // plain http on localhost / LAN; use HTTPS + COOKIE_SECURE=true for anything public
      TRUST_PROXY: '1', SCHEDULER_ENABLED: 'true', REDIS_URL: '', INSTANCE_ID: 'local-1',
      LOCAL_SCREENS_ENABLED: 'true', // "Preview on this computer" (up to 4 local player windows)
    },
  });
  const nextBin = join(ROOT, 'apps/admin-web/node_modules/next/dist/bin/next');
  service('dashboard', process.execPath, [nextBin, 'start', '-p', String(adminPort), '-H', '127.0.0.1'], {
    cwd: join(ROOT, 'apps/admin-web'),
    env: { NODE_ENV: 'production', API_INTERNAL_URL: `http://127.0.0.1:${apiPort}`, NEXT_TELEMETRY_DISABLED: '1' },
  });
  await waitFor(`http://127.0.0.1:${apiPort}/api/v1/system/health`, 'The API');
  ok('API ready');
  await waitFor(`http://127.0.0.1:${adminPort}/login`, 'The dashboard');
  ok('Dashboard ready');

  // 7. Gateway -------------------------------------------------------------------------------
  gateway = startGateway({ port, apiPort, adminPort, playerDir: join(ROOT, 'apps/player-web/dist') });
  await new Promise((r, j) => { gateway.once('listening', r); gateway.once('error', j); }).catch((e) => die(`Could not open port ${port}: ${e.message}`));
  if (shuttingDown) return;

  const local = `http://localhost:${port}`;
  console.log(`
${C.g(C.b('ScreenCast is running.'))}

  Dashboard (this computer):   ${C.b(local)}
  Screen player (this computer): ${local}/player/
${lan.map((ip) => `  Screen player (other devices on your network): ${C.b(`http://${ip}:${port}/player/`)}`).join('\n')}

  First time? Click "Create account" to register your organization (stored only on this computer).
  Logs: ${LOGS}
  ${C.y('IMPORTANT: keep this window open (you can minimize it). Closing it or pressing Ctrl+C stops the website.')}
  If the browser did not open, open ${local} yourself.
`);
  if (!flag('--no-open')) openBrowser(local);
}

// ---------------------------------------------------------------------------------------------
// Single-port gateway: /api + /realtime -> API, /player -> static player, everything else -> dashboard
// ---------------------------------------------------------------------------------------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.map': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

function startGateway({ port, apiPort, adminPort, playerDir }) {
  const target = (url) => (url.startsWith('/api/') || url.startsWith('/realtime') ? apiPort : adminPort);
  const fwdHeaders = (req) => ({
    ...req.headers,
    'x-forwarded-for': [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', '),
    'x-forwarded-proto': 'http',
    'x-forwarded-host': req.headers.host ?? '',
  });

  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    if (url === '/__screencast_gateway') { res.writeHead(204, { 'x-screencast-gateway': '1' }); return res.end(); }
    if (url === '/player' ) { res.writeHead(301, { location: '/player/' }); return res.end(); }
    if (url.startsWith('/player/')) return servePlayer(req, res, playerDir);
    const up = http.request({ host: '127.0.0.1', port: target(url), method: req.method, path: url, headers: fwdHeaders(req) }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }); res.end('ScreenCast is starting or a service stopped. Check the launcher window.'); });
    req.pipe(up);
  });

  // WebSocket upgrade (Socket.IO realtime channel)
  server.on('upgrade', (req, socket, head) => {
    const up = net.connect(target(req.url ?? '/'), '127.0.0.1', () => {
      const h = fwdHeaders(req);
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (const [k, v] of Object.entries(h)) for (const vv of [].concat(v)) lines.push(`${k}: ${vv}`);
      up.write(lines.join('\r\n') + '\r\n\r\n');
      if (head?.length) up.write(head);
      up.pipe(socket).pipe(up);
    });
    const close = () => { socket.destroy(); up.destroy(); };
    up.on('error', close);
    socket.on('error', close);
  });
  server.listen(port, '0.0.0.0');
  return server;
}

function servePlayer(req, res, playerDir) {
  const rel = decodeURIComponent((req.url ?? '/').split('?')[0]).replace(/^\/player\/?/, '');
  let file = normalize(join(playerDir, rel));
  if (!file.startsWith(playerDir + sep) && file !== playerDir) { res.writeHead(400); return res.end(); }
  let isFile = false;
  try { isFile = statSync(file).isFile(); } catch { /* fall through */ }
  if (!isFile) file = join(playerDir, 'index.html'); // SPA fallback
  const immutable = rel.startsWith('assets/');
  res.writeHead(200, {
    'content-type': MIME[extname(file)] ?? 'application/octet-stream',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

main().catch((e) => die(e?.message ?? String(e)));
