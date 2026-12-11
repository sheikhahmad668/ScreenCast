/**
 * End-to-end browser test of the Phase 1 workflow:
 * register org -> pair a /player screen (on-device approval) -> broadcast wizard -> screen plays
 * -> control center shows device-confirmed playback -> pause -> stop -> screen idle.
 *
 * Uses the player's DEVELOPMENT-ONLY test adapter (?testAdapter=1) so no YouTube traffic is generated.
 * Real YouTube playback must be validated separately on physical screens (docs/TESTING.md).
 *
 * Env: ADMIN_URL (http://localhost:3000), PLAYER_URL (http://localhost:5173/player/), CHROME_PATH, SHOTS_DIR.
 */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const ADMIN = process.env.ADMIN_URL ?? 'http://localhost:3000';
const PLAYER = process.env.PLAYER_URL ?? 'http://localhost:5173/player/';
const SHOTS = process.env.SHOTS_DIR;
const shot = async (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
try {
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const admin = await adminCtx.newPage();
  const playerCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const player = await playerCtx.newPage();
  for (const [n, pg] of [['admin', admin], ['player', player]]) {
    pg.on('pageerror', (e) => console.log(`[${n} pageerror]`, e.message));
    pg.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.log(`[${n} console]`, m.text().slice(0, 200)));
  }

  // Landing page
  await admin.goto(ADMIN);
  await admin.getByRole('heading', { level: 1 }).waitFor();
  await shot(admin, '01-landing');

  // Register organization
  const email = `e2e-${Date.now()}@example.test`;
  await admin.goto(`${ADMIN}/register`);
  await admin.fill('#name', 'E2E Admin');
  await admin.fill('#org', 'E2E Retail Group');
  await admin.fill('#email', email);
  await admin.fill('#password', 'Sup3rSecretPassw0rd');
  await admin.click('button[type=submit]');
  await admin.waitForURL('**/dashboard');
  await admin.getByText('Total screens').waitFor();
  console.log('✓ organization registered, dashboard loaded');

  // Player shows pairing code
  await player.goto(`${PLAYER}?testAdapter=1`);
  const codeEl = player.getByTestId('pairing-code');
  await codeEl.waitFor();
  const code = (await codeEl.textContent()).trim();
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await shot(player, '02-player-pairing');
  console.log(`✓ player shows pairing code ${code}`);

  // Admin registers the code
  await admin.goto(`${ADMIN}/screens/pair?code=${code}`);
  await admin.fill('#name', 'Flagship store window');
  await admin.fill('#country', 'Pakistan');
  await admin.fill('#city', 'Lahore');
  await admin.getByRole('button', { name: 'Register screen' }).click();
  await admin.getByText('Waiting for approval on the screen').waitFor();

  // On-device approval
  await player.getByRole('button', { name: 'Allow' }).waitFor({ timeout: 10_000 });
  await shot(player, '03-player-consent');
  await player.getByRole('button', { name: 'Allow' }).click();
  await player.getByText('Ready. Waiting for a broadcast.').waitFor({ timeout: 10_000 });
  await admin.getByText('Screen paired').waitFor({ timeout: 10_000 });
  await shot(player, '04-player-waiting');
  console.log('✓ screen paired after on-device approval and connected');

  // Screens list shows it online
  await admin.goto(`${ADMIN}/screens`);
  await admin.getByText('Flagship store window').waitFor();
  await admin.locator('tbody').getByText('Online', { exact: true }).first().waitFor();
  await shot(admin, '05-screens');

  // Broadcast wizard
  await admin.goto(`${ADMIN}/broadcasts/new`);
  await admin.fill('input[aria-label="Video URL"]', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await admin.getByRole('button', { name: 'Validate' }).click();
  await admin.getByText('Can be broadcast').waitFor();
  await shot(admin, '06-wizard-validate');
  await admin.getByRole('button', { name: 'Next' }).click();
  await admin.getByText('Flagship store window').click();
  await admin.getByText('1 online').or(admin.getByText(/1\s*online/)).first().waitFor();
  await admin.getByRole('button', { name: 'Next' }).click();
  await admin.fill('#n', 'E2E launch video');
  await admin.getByRole('button', { name: 'Next' }).click();
  await admin.getByText(/I confirm my organization is authorized/).click();
  await shot(admin, '07-wizard-review');
  await admin.getByRole('button', { name: 'Start broadcast' }).click();
  await admin.waitForURL(/\/broadcasts\/[0-9a-f-]{36}$/);
  console.log('✓ broadcast created from wizard');

  // Player plays (test adapter), control center shows device-confirmed playback
  await player.getByTestId('test-adapter').waitFor({ timeout: 10_000 });
  await player.getByText(/PLAYING/).waitFor();
  await shot(player, '08-player-playing');
  const playingCell = admin.locator('td').filter({ hasText: /^Playing$/ });
  await playingCell.first().waitFor({ timeout: 15_000 });
  await shot(admin, '09-control-center-playing');
  console.log('✓ device-confirmed PLAYING visible in control center');

  // Pause
  await admin.getByRole('button', { name: 'Pause' }).click();
  await player.getByText(/PAUSED/).waitFor({ timeout: 10_000 });
  await admin.locator('td').filter({ hasText: /^Paused$/ }).first().waitFor({ timeout: 15_000 });
  console.log('✓ pause delivered and confirmed');

  // Stop
  admin.once('dialog', (d) => d.accept());
  await admin.getByRole('button', { name: 'End broadcast' }).click();
  await player.getByText('Ready. Waiting for a broadcast.').waitFor({ timeout: 10_000 });
  await admin.getByText('This broadcast has ended').waitFor({ timeout: 10_000 });
  await shot(admin, '10-control-center-stopped');
  console.log('✓ stop delivered; screen returned to waiting state');

  // Dashboard reflects real data
  await admin.goto(`${ADMIN}/dashboard`);
  await admin.getByText('E2E launch video').waitFor();
  await shot(admin, '11-dashboard');

  // Light mode + mobile layout
  await admin.getByRole('button', { name: 'Switch to light mode' }).click();
  await shot(admin, '12-dashboard-light');
  await admin.setViewportSize({ width: 390, height: 844 });
  await shot(admin, '13-dashboard-mobile');
  console.log('✓ light mode and mobile layout render');
  console.log('ALL E2E CHECKS PASSED');
} catch (e) {
  for (const ctx of browser.contexts()) for (const [i, pg] of ctx.pages().entries()) await pg.screenshot({ path: `${SHOTS ?? '/tmp'}/FAIL-${browser.contexts().indexOf(ctx)}-${i}.png` }).catch(() => {});
  throw e;
} finally {
  await browser.close();
}
