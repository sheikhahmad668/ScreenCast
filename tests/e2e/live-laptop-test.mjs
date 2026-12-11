/**
 * LIVE, VISIBLE test on this computer with a real YouTube video (no test adapter).
 *
 * Opens Microsoft Edge (headed) with one dashboard window and N player windows, registers a
 * separate "[LIVE TEST]" organization, pairs each player through the real flow (code ->
 * Register screen -> Allow on the screen), starts a broadcast of VIDEO_URL to those screens and
 * waits until the API reports device-confirmed playback. The windows stay open afterwards.
 *
 * The test admin's login is written to .screencast-local/live-test-login.json (git-ignored).
 *
 *   node tests/e2e/live-laptop-test.mjs [videoUrl] [screens]
 */
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const BASE = process.env.BASE_URL ?? 'http://localhost:8080';
const VIDEO = process.argv[2] ?? 'https://youtu.be/BXLGMg3_8jA';
// Real-video windows on one computer are capped at 4 (see tools/live-test/live-test.mjs).
const N = Math.min(4, Number(process.argv[3] ?? 2));
const EDGE = process.env.EDGE_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const t = () => new Date().toLocaleTimeString();
const log = (m) => console.log(`[${t()}] ${m}`);

const email = `live-test-${Date.now()}@example.test`;
const password = `Live-${randomBytes(9).toString('base64url')}9a`;
writeFileSync('.screencast-local/live-test-login.json', JSON.stringify({ dashboard: `${BASE}/login`, email, password }, null, 2));

const browser = await chromium.launch({ executablePath: EDGE, headless: false, args: ['--autoplay-policy=no-user-gesture-required'] });
const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const admin = await adminCtx.newPage();
const players = [];
for (let i = 1; i <= N; i++) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const p = await ctx.newPage();
  p.on('console', (m) => m.type() === 'error' && log(`[screen ${i} console] ${m.text().slice(0, 200)}`));
  p.on('pageerror', (e) => log(`[screen ${i} error] ${e.message}`));
  players.push(p);
}

// 1. Separate test organization (the user's own organization is not touched)
await admin.goto(`${BASE}/register`);
await admin.fill('#name', 'Live Test Admin');
await admin.fill('#org', '[LIVE TEST] Laptop');
await admin.fill('#email', email);
await admin.fill('#password', password);
await admin.click('button[type=submit]');
await admin.waitForURL('**/dashboard', { timeout: 60_000 });
log('test organization registered, dashboard open');

// 2. Pair every player window through the real flow
for (let i = 0; i < N; i++) {
  const p = players[i];
  await p.goto(`${BASE}/player/?screen=live${i + 1}`);
  const codeEl = p.getByTestId('pairing-code');
  await codeEl.waitFor({ timeout: 30_000 });
  const code = (await codeEl.textContent()).trim();
  await admin.goto(`${BASE}/screens/pair?code=${code}`);
  await admin.fill('#name', `Laptop screen ${i + 1}`);
  await admin.fill('#country', 'Pakistan');
  await admin.fill('#city', 'Lahore');
  await admin.getByRole('button', { name: 'Register screen' }).click();
  await p.getByRole('button', { name: 'Allow' }).click({ timeout: 20_000 });
  await p.getByText('Ready. Waiting for a broadcast.').waitFor({ timeout: 20_000 });
  log(`screen ${i + 1} paired (${code})`);
}

// 3. Broadcast wizard with the real video
await admin.goto(`${BASE}/broadcasts/new`);
await admin.fill('input[aria-label="Video URL"]', VIDEO);
await admin.getByRole('button', { name: 'Validate' }).click();
await admin.getByText('Can be broadcast').waitFor({ timeout: 30_000 });
await admin.getByRole('button', { name: 'Next' }).click();
for (let i = 0; i < N; i++) await admin.getByText(`Laptop screen ${i + 1}`).click();
await admin.getByText(new RegExp(`${N}\\s*online`)).first().waitFor({ timeout: 20_000 });
await admin.getByRole('button', { name: 'Next' }).click();
await admin.fill('#n', 'Live laptop test');
await admin.getByRole('button', { name: 'Next' }).click();
await admin.getByText(/I confirm my organization is authorized/).click();
const started = Date.now();
await admin.getByRole('button', { name: 'Start broadcast' }).click();
await admin.waitForURL(/\/broadcasts\/[0-9a-f-]{36}$/, { timeout: 30_000 });
const broadcastId = admin.url().split('/').pop();
log(`broadcast ${broadcastId} started`);

// 4. Device-confirmed playback, read from the API
const login = await (await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
let summary = {};
while (Date.now() - started < 120_000) {
  const s = await (await fetch(`${BASE}/api/v1/broadcasts/${broadcastId}/status`, { headers: { authorization: `Bearer ${login.accessToken}` } })).json();
  summary = s.summary ?? s;
  if ((summary.confirmedPlayback ?? 0) >= N) break;
  await new Promise((r) => setTimeout(r, 500));
}
log(`RESULT ${JSON.stringify({ screens: N, confirmedPlayback: summary.confirmedPlayback, secondsToPlaying: +((Date.now() - started) / 1000).toFixed(1), summary })}`);
for (let i = 0; i < N; i++) await players[i].screenshot({ path: `.screencast-local/live-screen-${i + 1}.png` }).catch(() => {});
log('windows stay open; close the Edge windows (or this console) to end the test');
await new Promise(() => {}); // keep the browser open
