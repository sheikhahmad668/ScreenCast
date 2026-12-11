/**
 * End-to-end test of "Preview on this computer" (one-click launcher only):
 * type a link + number of screens -> screens are created and connect automatically in one window
 * -> the video plays on every screen -> when it ends every screen switches off and the window closes.
 *
 * Run against the launcher (single origin): ADMIN_URL=http://localhost:8080.
 * The screen window is re-opened with the DEVELOPMENT-ONLY test adapter (player built with
 * VITE_ENABLE_TEST_ADAPTER=true) so no YouTube traffic is generated.
 */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const ADMIN = process.env.ADMIN_URL ?? 'http://localhost:8080';
const COUNT = Number(process.env.SCREENS ?? 3);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const admin = await ctx.newPage();
  admin.on('pageerror', (e) => console.log('[admin pageerror]', e.message));

  await admin.goto(`${ADMIN}/register`);
  await admin.fill('#name', 'Preview Admin');
  await admin.fill('#org', 'Preview Test Org');
  await admin.fill('#email', `preview-${Date.now()}@example.test`);
  await admin.fill('#password', 'Sup3rSecretPassw0rd');
  await admin.click('button[type=submit]');
  await admin.waitForURL('**/dashboard');
  await admin.getByRole('link', { name: 'Preview on this Computer' }).click();
  await admin.waitForURL('**/preview');
  console.log('✓ "Preview on this Computer" is in the menu');

  await admin.fill('#pv-url', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await admin.fill('#pv-count', String(COUNT));
  await admin.getByLabel('I am authorized to display this content.').check();
  const popupP = ctx.waitForEvent('page');
  await admin.getByRole('button', { name: 'Create screens and play' }).click();
  const wall = await popupP;
  wall.on('pageerror', (e) => console.log('[wall pageerror]', e.message));
  await wall.waitForURL(/wall=/);
  // Swap in the test adapter (no YouTube traffic); credentials are already stored for this origin.
  await wall.goto(`${ADMIN}/player/?wall=${COUNT}&testAdapter=1&testDuration=8`);
  assert.equal(await wall.locator('iframe').count(), COUNT);
  console.log(`✓ one window opened with ${COUNT} screens`);

  try {
    await admin.getByText('Broadcast started').waitFor({ timeout: 90_000 });
  } catch (e) {
    console.log('admin page:', (await admin.locator('main').innerText()).slice(0, 1500));
    for (const f of wall.frames()) console.log('frame', f.url(), (await f.locator('body').innerText().catch(() => '')).slice(0, 200));
    throw e;
  }
  console.log('✓ screens connected automatically and the broadcast started');

  const href = await admin.getByRole('link', { name: 'Open the broadcast' }).getAttribute('href');
  const detail = await ctx.newPage();
  await detail.goto(`${ADMIN}${href}`);
  await detail.getByText('Confirmed playback').waitFor();
  for (let i = 0; i < 40; i++) {
    const playing = await detail.locator('td', { hasText: 'PLAYING' }).count();
    if (playing >= COUNT) break;
    await detail.waitForTimeout(1000);
    await detail.reload();
  }
  assert.ok((await detail.locator('td', { hasText: 'PLAYING' }).count()) >= COUNT, 'every screen confirmed PLAYING');
  console.log(`✓ all ${COUNT} screens confirmed playing`);

  const closed = await Promise.race([wall.waitForEvent('close').then(() => 'closed'), wall.getByTestId('wall-off').waitFor({ timeout: 60_000 }).then(() => 'off')]);
  console.log(`✓ video ended: every screen switched off (window ${closed})`);
  console.log('ALL PREVIEW CHECKS PASSED');
} finally {
  await browser.close();
}
