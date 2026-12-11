#!/usr/bin/env node
/**
 * One-click LIVE test on this computer.
 *
 * You give a video link and a number of screens (at most 4). The tool then, once:
 *   1. opens a dashboard window (sign in once with your own account; Edge remembers it),
 *   2. opens that many player windows, tiled across your display, and pairs each one to YOUR
 *      organization through the normal flow (code -> Register screen -> Allow on the screen),
 *   3. starts a broadcast of the video to exactly those screens (it plays once),
 *   4. when every screen has finished the video, closes the player windows and removes
 *      (revokes) the temporary screens, so nothing is left behind in your screen list.
 *
 *   node tools/live-test/live-test.mjs [videoUrl] [screens]
 * Without arguments it asks for both. Needs the ScreenCast server running (Start ScreenCast.bat).
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.BASE_URL ?? `http://localhost:${process.env.SCREENCAST_PORT ?? 8080}`;
/**
 * Real-video preview windows on ONE computer are capped (same limit as the dashboard's
 * "Preview on this Computer"): more windows would only inflate the provider's view counts.
 * Scale testing uses simulated screens instead (tests/load/device-simulator.mjs).
 * The tool runs once per start and never repeats itself.
 */
const MAX_SCREENS = 4;
const now = () => new Date().toLocaleTimeString();
const log = (m) => console.log(`[${now()}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const candidates = [
    process.env.BROWSER_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium',
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Microsoft Edge or Google Chrome was not found. Set BROWSER_PATH to the browser .exe');
  return found;
}

// ── inputs ──────────────────────────────────────────────────────────────────────────────────────
let [videoUrl, count] = process.argv.slice(2);
if (!videoUrl || !count) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  videoUrl ||= (await rl.question('Video link (YouTube etc.): ')).trim();
  count ||= (await rl.question(`Number of screens (1-${MAX_SCREENS}): `)).trim();
  rl.close();
}
const asked = Math.floor(Number(count));
if (!videoUrl || !Number.isFinite(asked) || asked < 1) {
  console.error('Please give a video link and a number of screens (1 or more).');
  process.exit(1);
}
const N = Math.min(asked, MAX_SCREENS);
if (asked > MAX_SCREENS) {
  log(`Using ${MAX_SCREENS} screens, not ${asked}: each window plays the real video, and many windows on one computer playing it once and closing would count as artificial views (against YouTube's terms and this project's rules). For large numbers use the simulated-screen load test, which sends no video traffic: tests/load/device-simulator.mjs`);
}

try {
  const r = await fetch(`${BASE}/api/v1/system/health`);
  if (!r.ok) throw new Error(String(r.status));
} catch {
  console.error(`The ScreenCast server is not running at ${BASE}. Start it first with "Start ScreenCast.bat".`);
  process.exit(1);
}

// ── browsers ────────────────────────────────────────────────────────────────────────────────────
const exe = findBrowser();
const args = ['--autoplay-policy=no-user-gesture-required', '--disable-features=Translate', '--no-first-run', '--no-default-browser-check'];
const profile = process.env.LIVE_TEST_PROFILE ?? join(ROOT, '.screencast-local', 'live-test-profile');
mkdirSync(profile, { recursive: true });
// Dashboard window: a persistent profile, so you only sign in once.
const adminCtx = await chromium.launchPersistentContext(profile, { executablePath: exe, headless: false, args, viewport: null });
const admin = adminCtx.pages()[0] ?? (await adminCtx.newPage());
// Player windows: a separate browser; every window has its own storage, so each is its own screen.
const playerBrowser = await chromium.launch({ executablePath: exe, headless: false, args });

let cleaningUp = false;
const created = []; // device ids created by this run
const runTag = `Live test ${new Date().toTimeString().slice(0, 5)}`;

// The dashboard's own short-lived access token, picked up from its API requests. The tool never
// refreshes the session itself (refresh tokens rotate; a second refresher would sign you out).
// No password ever leaves the browser.
let bearer = null;
admin.on('request', (r) => {
  const a = r.headers().authorization;
  if (a && r.url().includes('/api/v1/')) bearer = a;
});
async function api(method, path, body) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!bearer || attempt > 0) {
      bearer = attempt > 0 ? null : bearer;
      await admin.reload().catch(() => {}); // the dashboard renews its token and calls the API
      for (let i = 0; i < 40 && !bearer; i++) await sleep(250);
    }
    const r = await fetch(`${BASE}/api/v1${path}`, {
      method, headers: { 'content-type': 'application/json', ...(bearer ? { authorization: bearer } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401) continue;
    const text = await r.text();
    try { return { status: r.status, data: JSON.parse(text) }; } catch { return { status: r.status, data: text }; }
  }
  throw new Error('Your dashboard session ended. Sign in again in the dashboard window and re-run the test.');
}

async function cleanup(reason) {
  if (cleaningUp) return;
  cleaningUp = true;
  log(`${reason} Turning the screens off...`);
  await playerBrowser.close().catch(() => {});
  let removed = 0;
  for (const id of created) {
    const r = await api('POST', `/devices/${id}/revoke`).catch(() => null);
    if (r && r.status < 300) removed++;
  }
  if (created.length) log(`Removed ${removed} of ${created.length} temporary screens from your screen list.`);
}

async function findDeviceId(name) {
  for (let i = 0; i < 10; i++) {
    const r = await api('GET', `/devices?search=${encodeURIComponent(name)}&pageSize=50`);
    const items = r.data?.items ?? r.data?.data ?? (Array.isArray(r.data) ? r.data : []);
    const d = items.find((x) => x.name === name);
    if (d) return d.id;
    await sleep(1000);
  }
  return null;
}

process.on('SIGINT', async () => {
  await cleanup('Stopped (Ctrl+C).');
  await adminCtx.close().catch(() => {});
  process.exit(0);
});

try {
  // 1. Sign in (once)
  await admin.goto(`${BASE}/dashboard`);
  await sleep(2500);
  if (/\/login/.test(admin.url()) && process.env.LIVE_TEST_LOGIN) {
    // Automated runs only: a JSON file with a TEST account's { email, password }.
    const { email, password } = JSON.parse(readFileSync(process.env.LIVE_TEST_LOGIN, 'utf8'));
    await admin.fill('input[type=email]', email);
    await admin.fill('input[type=password]', password);
    await admin.click('button[type=submit]');
  }
  if (/\/login/.test(admin.url())) {
    log('Please SIGN IN with your own ScreenCast account in the Edge window that just opened. Waiting...');
    await admin.waitForURL((u) => !/\/(login|register)/.test(u.pathname), { timeout: 15 * 60_000 });
  }
  log('Signed in.');

  // Window layout: dashboard keeps its own window; players are tiled in a grid.
  const scr = await admin.evaluate(() => ({ w: window.screen.availWidth, h: window.screen.availHeight }));
  const cols = Math.ceil(Math.sqrt(N * (16 / 9) * (scr.h / scr.w)));
  const rows = Math.ceil(N / cols);
  const cw = Math.max(320, Math.floor(scr.w / cols));
  const ch = Math.max(200, Math.floor(scr.h / rows));

  // 2. Create and pair the screens
  const players = [];
  for (let i = 0; i < N; i++) {
    const ctx = await playerBrowser.newContext({ viewport: null });
    const p = await ctx.newPage();
    try {
      const cdp = await ctx.newCDPSession(p);
      const { windowId } = await cdp.send('Browser.getWindowForTarget');
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { left: (i % cols) * cw, top: Math.floor(i / cols) * ch, width: cw, height: ch, windowState: 'normal' } });
    } catch { /* layout is best effort */ }
    players.push(p);
  }
  for (let i = 0; i < N; i++) {
    const p = players[i];
    const name = `${runTag} - screen ${i + 1}`;
    await p.goto(`${BASE}/player/?screen=livetest${i + 1}`);
    // The server allows a limited number of new pairing codes per minute; the player retries.
    const codeEl = p.getByTestId('pairing-code');
    await codeEl.waitFor({ timeout: 180_000 });
    const code = (await codeEl.textContent()).trim();
    for (let attempt = 0; ; attempt++) {
      await admin.goto(`${BASE}/screens/pair?code=${code}`);
      await admin.fill('#name', name);
      await admin.getByRole('button', { name: 'Register screen' }).click();
      const done = await Promise.race([
        admin.getByText('Waiting for approval on the screen').waitFor({ timeout: 15_000 }).then(() => true),
        p.getByRole('button', { name: 'Allow' }).waitFor({ timeout: 15_000 }).then(() => true),
      ]).catch(() => false);
      if (done) break;
      if (attempt >= 4) throw new Error(`Could not register screen ${i + 1}`);
      log(`Waiting a moment before registering screen ${i + 1} (server rate limit)...`);
      await sleep(15_000);
    }
    await p.getByRole('button', { name: 'Allow' }).click({ timeout: 30_000 });
    await p.getByText('Ready. Waiting for a broadcast.').waitFor({ timeout: 30_000 });
    const id = await findDeviceId(name);
    if (id) created.push(id);
    log(`Screen ${i + 1} of ${N} created and online.`);
  }

  // 3. Broadcast to exactly these screens; a single video plays once
  const started = Date.now();
  const bc = await api('POST', '/broadcasts', {
    name: `${runTag} (${N} screens)`,
    url: videoUrl,
    targets: { deviceIds: created },
    contentAuthorized: true,
  });
  if (!bc.data?.id) throw new Error(`The broadcast could not be started: ${JSON.stringify(bc.data)}`);
  const id = bc.data.id;
  log(`Broadcast started. Watch the ${N} screen windows.`);
  await admin.goto(`${BASE}/broadcasts/${id}`).catch(() => {});

  // 4. Wait for the video to end on every screen
  let reportedPlaying = false;
  let last = '';
  for (;;) {
    await sleep(2000);
    const s = (await api('GET', `/broadcasts/${id}/status`)).data ?? {};
    const sum = s.summary ?? {};
    const status = s.status ?? s.broadcast?.status;
    if (!reportedPlaying && (sum.confirmedPlayback ?? 0) >= created.length) {
      reportedPlaying = true;
      log(`All ${created.length} screens are PLAYING (${((Date.now() - started) / 1000).toFixed(1)} s after start).`);
    }
    const line = `playing ${sum.playing ?? 0}, finished ${sum.completed ?? 0}, failed ${(sum.failed ?? 0) + (sum.unsupported ?? 0)}, offline ${sum.offline ?? 0}`;
    if (line !== last) { log(line); last = line; }
    const finished = (sum.completed ?? 0) + (sum.failed ?? 0) + (sum.unsupported ?? 0) + (sum.stopped ?? 0) + (sum.removed ?? 0);
    if (['COMPLETED', 'FAILED', 'STOPPED', 'CANCELLED'].includes(status) || (created.length && finished >= created.length)) {
      log(`Video finished. Broadcast ${status ?? 'ended'}.`);
      break;
    }
    if (playerBrowser.contexts().every((c) => c.pages().length === 0)) {
      await api('POST', `/broadcasts/${id}/stop`, {});
      log('All screen windows were closed, broadcast stopped.');
      break;
    }
  }
  await cleanup('Done.');
  log('Test complete. The dashboard window stays open with the broadcast report; close it when you are done.');
  await new Promise((r) => adminCtx.on('close', r));
} catch (e) {
  console.error(`\nLive test failed: ${e?.message ?? e}`);
  await cleanup('Cleaning up after the error.');
  await adminCtx.close().catch(() => {});
  process.exitCode = 1;
}
