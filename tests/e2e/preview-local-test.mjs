/**
 * One VISIBLE run of "Preview on this Computer" in Microsoft Edge, signed in as the
 * "[LIVE TEST] Laptop" account (.screencast-local/live-test-login.json, never printed).
 *
 *   node tests/e2e/preview-local-test.mjs [videoUrl] [screens]
 *
 * Checks /system/features, the menu item, then creates the screens from the dashboard page and
 * waits until every screen reports PLAYING. Afterwards it keeps watching (up to 20 min) until the
 * screens switch themselves off at the end of the video.
 */
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE_URL ?? 'http://localhost:8080';
const VIDEO = process.argv[2] ?? 'https://youtu.be/BXLGMg3_8jA';
const N = Math.min(4, Number(process.argv[3] ?? 2));
const EDGE = process.env.EDGE_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const log = (m) => console.log(`[${new Date().toLocaleTimeString()}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { email, password } = JSON.parse(readFileSync('.screencast-local/live-test-login.json', 'utf8'));

const login = await (await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
if (!login.accessToken) throw new Error('API sign-in with the test account failed');
const get = async (p) => (await fetch(`${BASE}/api/v1${p}`, { headers: { authorization: `Bearer ${login.accessToken}` } })).json();

const features = await get('/system/features');
log(`CHECK features ${JSON.stringify(features)}`);

const browser = await chromium.launch({ executablePath: EDGE, headless: false, args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const admin = await ctx.newPage();
await admin.goto(`${BASE}/login`);
await admin.fill('#email', email);
await admin.fill('#password', password);
await admin.getByRole('button', { name: 'Sign in' }).click();
await admin.waitForURL('**/dashboard', { timeout: 60_000 });
const navItem = admin.getByRole('link', { name: 'Preview on this Computer' }).first();
await navItem.waitFor({ timeout: 20_000 });
log('CHECK menu item "Preview on this Computer" is visible');
await navItem.click();
await admin.waitForURL('**/preview');

await admin.fill('#pv-url', VIDEO);
await admin.fill('#pv-count', String(N));
await admin.getByText('I am authorized to display this content.').click();
const popupP = admin.waitForEvent('popup');
const started = Date.now();
await admin.getByRole('button', { name: 'Create screens and play' }).click();
const wall = await popupP;
wall.on('pageerror', (e) => log(`[wall error] ${e.message}`));
log('screen window opened');

const link = admin.getByRole('link', { name: 'broadcast page' });
const err = admin.getByText('Preview stopped');
await Promise.race([link.waitFor({ timeout: 120_000 }), err.waitFor({ timeout: 120_000 }).then(async () => { throw new Error(await admin.locator('[role=alert]').last().innerText()); })]);
const broadcastId = (await link.getAttribute('href')).split('/').pop();
log(`broadcast ${broadcastId} created`);

let states = [];
while (Date.now() - started < 120_000) {
  const s = await get(`/broadcasts/${broadcastId}/status`);
  const targets = s.targets ?? s.items ?? [];
  const summary = s.summary ?? s;
  states = targets.map?.((t) => t.playbackState ?? t.state ?? t.device?.liveStatus?.playbackState) ?? [];
  if ((summary.confirmedPlayback ?? 0) >= N) {
    log(`RESULT ${JSON.stringify({ screens: N, confirmedPlayback: summary.confirmedPlayback, secondsToPlaying: +((Date.now() - started) / 1000).toFixed(1) })}`);
    break;
  }
  await sleep(1000);
}
const devs = await get('/devices?pageSize=50&search=This%20computer');
for (const d of devs.items ?? []) log(`DEVICE ${d.screenCode} "${d.name}" connection=${d.liveStatus?.connection} playback=${d.liveStatus?.playbackState}`);
await wall.screenshot({ path: '.screencast-local/preview-wall.png' }).catch(() => {});

// Keep watching until the screens switch off by themselves (the window closes) or 20 min pass.
const closed = await Promise.race([wall.waitForEvent('close', { timeout: 20 * 60_000 }).then(() => true).catch(() => false)]);
log(closed ? 'END screens switched off and the screen window closed by itself' : 'END stopped watching after 20 minutes');
const after = await get('/devices?pageSize=50&search=This%20computer');
for (const d of after.items ?? []) log(`DEVICE ${d.screenCode} connection=${d.liveStatus?.connection} playback=${d.liveStatus?.playbackState}`);
await browser.close();
