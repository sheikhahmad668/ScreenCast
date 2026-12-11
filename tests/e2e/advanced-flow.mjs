/**
 * Browser end-to-end test of the Phase 2-4 features, driving the real admin UI and a real /player tab:
 * groups and tags, bulk actions, playlists (advance on ENDED), fallback content, recurring schedules,
 * map coordinates, monitoring, analytics CSV, team invitation, API keys, two-step sign-in, billing.
 *
 * The player runs the DEVELOPMENT-ONLY test adapter: ?testAdapter=1&testDuration=4 makes every "video"
 * end after 4 s, and &testFail=<id> simulates an embed-disabled error for that video id.
 * No provider traffic is generated. Env as in full-flow.mjs.
 */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const ADMIN = process.env.ADMIN_URL ?? 'http://localhost:3000';
const PLAYER = process.env.PLAYER_URL ?? 'http://localhost:5173/player/';
const SHOTS = process.env.SHOTS_DIR;
const shot = async (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });
const FAIL_ID = 'kJQP7kiw5Fk';

function totp(secret, t = Date.now()) {
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secret.replace(/=+$/, '')) bits += alpha.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = createHmac('sha1', key).update(ctr).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
try {
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const admin = await adminCtx.newPage();
  const playerCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const player = await playerCtx.newPage();
  for (const [n, pg] of [['admin', admin], ['player', player]]) {
    pg.on('pageerror', (e) => console.log(`[${n} pageerror]`, e.message));
    pg.on('console', (m) => m.type() === 'error' && console.log(`[${n} console]`, m.text().slice(0, 200)));
  }
  const endBroadcast = async () => {
    admin.once('dialog', (d) => d.accept());
    await admin.getByRole('button', { name: 'End broadcast' }).click();
    await player.getByText('Ready. Waiting for a broadcast.').waitFor({ timeout: 15_000 });
  };

  // Register and pair one screen
  const email = `adv-${Date.now()}@example.test`;
  const password = 'Sup3rSecretPassw0rd';
  await admin.goto(`${ADMIN}/register`);
  await admin.fill('#name', 'Advanced Admin');
  await admin.fill('#org', 'Advanced Retail');
  await admin.fill('#email', email);
  await admin.fill('#password', password);
  await admin.click('button[type=submit]');
  await admin.waitForURL('**/dashboard');
  await player.goto(`${PLAYER}?testAdapter=1&testDuration=4&testFail=${FAIL_ID}`);
  const code = (await player.getByTestId('pairing-code').textContent()).trim();
  await admin.goto(`${ADMIN}/screens/pair?code=${code}`);
  await admin.fill('#name', 'Mall atrium');
  await admin.fill('#country', 'Pakistan');
  await admin.fill('#city', 'Lahore');
  await admin.getByRole('button', { name: 'Register screen' }).click();
  await player.getByRole('button', { name: 'Allow' }).click({ timeout: 10_000 });
  await player.getByText('Ready. Waiting for a broadcast.').waitFor({ timeout: 10_000 });
  console.log('✓ screen paired');

  // Groups (nested) and a tag
  await admin.goto(`${ADMIN}/groups`);
  await admin.fill('#gname', 'Pakistan');
  await admin.selectOption('#gkind', 'COUNTRY');
  await admin.getByRole('button', { name: 'Add group' }).click();
  await admin.locator('li', { hasText: 'Pakistan' }).first().waitFor();
  await admin.fill('#gname', 'Lahore');
  await admin.selectOption('#gkind', 'CITY');
  await admin.selectOption('#gparent', { label: 'Pakistan' });
  await admin.getByRole('button', { name: 'Add group' }).click();
  await admin.locator('li', { hasText: 'Lahore' }).first().waitFor();
  await admin.fill('#tname', 'Window');
  await admin.getByRole('button', { name: 'Add', exact: true }).click();
  await admin.getByText('Window').waitFor();
  console.log('✓ nested groups and tag created');

  // Bulk action: add the screen to Lahore
  await admin.goto(`${ADMIN}/screens`);
  await admin.getByLabel('Select Mall atrium').check();
  await admin.getByLabel('Bulk action', { exact: true }).selectOption('ADD_TO_GROUP');
  await admin.getByLabel('Target group').selectOption({ label: 'Lahore' });
  await shot(admin, 'a01-bulk-actions');
  await admin.getByRole('button', { name: 'Apply' }).click();
  await admin.getByText(/Bulk action applied to 1 of 1/).waitFor();
  await admin.goto(`${ADMIN}/groups`);
  await admin.locator('li', { hasText: 'Pakistan' }).first().getByText('0 direct · 1 total').waitFor();
  await shot(admin, 'a02-groups');
  console.log('✓ bulk add to group; parent group counts the nested screen');

  // Playlist
  await admin.goto(`${ADMIN}/playlists`);
  await admin.getByRole('button', { name: 'New playlist' }).click();
  await admin.fill('#pn', 'Atrium loop');
  await admin.fill('#pu', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://youtu.be/9bZkp7q19f0');
  await admin.getByRole('button', { name: 'Validate and save' }).click();
  await admin.getByText('2 videos').waitFor({ timeout: 15_000 });
  await shot(admin, 'a03-playlists');
  console.log('✓ playlist validated and saved');

  // Broadcast the playlist to the Pakistan group via the wizard
  await admin.getByRole('button', { name: 'Broadcast' }).click();
  await admin.getByRole('radio', { name: 'Playlist' }).waitFor();
  await admin.getByRole('button', { name: /Atrium loop/ }).click();
  await admin.getByRole('button', { name: 'Next' }).click();
  await admin.getByRole('radio', { name: 'Groups and tags' }).click();
  await admin.locator('fieldset label', { hasText: 'Pakistan' }).locator('input').check();
  await admin.getByText(/1\s*online/).first().waitFor();
  await shot(admin, 'a04-wizard-groups');
  await admin.getByRole('button', { name: 'Next' }).click();
  await admin.getByRole('button', { name: 'Next' }).click();
  await admin.getByText(/I confirm my organization is authorized/).click();
  await admin.getByRole('button', { name: 'Start broadcast' }).click();
  await admin.waitForURL(/\/broadcasts\/[0-9a-f-]{36}$/);
  await player.getByTestId('playlist-pos').filter({ hasText: 'Item 1 of 2' }).waitFor({ timeout: 10_000 });
  await player.getByTestId('playlist-pos').filter({ hasText: 'Item 2 of 2' }).waitFor({ timeout: 15_000 });
  await shot(player, 'a05-player-playlist-item2');
  await player.getByTestId('playlist-pos').filter({ hasText: 'Item 1 of 2' }).waitFor({ timeout: 15_000 }); // loops
  console.log('✓ playlist targeted by group plays, advances on ENDED and loops');
  await endBroadcast();

  // Fallback content
  await admin.goto(`${ADMIN}/broadcasts/new`);
  await admin.fill('input[aria-label="Video URL"]', `https://www.youtube.com/watch?v=${FAIL_ID}`);
  await admin.fill('#fb', 'https://youtu.be/9bZkp7q19f0');
  await admin.getByRole('button', { name: 'Validate' }).click();
  await admin.getByText('Can be broadcast').waitFor();
  await admin.getByRole('button', { name: 'Next' }).click();
  await admin.getByText('Mall atrium').click();
  await admin.getByText(/1\s*online/).first().waitFor();
  await admin.getByRole('button', { name: 'Next' }).click();
  await admin.fill('#n', 'Fallback check');
  await admin.getByRole('button', { name: 'Next' }).click();
  await admin.getByText(/I confirm my organization is authorized/).click();
  await admin.getByRole('button', { name: 'Start broadcast' }).click();
  await admin.waitForURL(/\/broadcasts\/[0-9a-f-]{36}$/);
  const bcUrl = admin.url();
  await player.getByTestId('fallback').waitFor({ timeout: 15_000 });
  await player.getByText(/9bZkp7q19f0 · PLAYING/).waitFor();
  await shot(player, 'a06-player-fallback');
  await admin.goto(`${ADMIN}/screens`);
  await admin.getByRole('link', { name: 'Mall atrium' }).click();
  await admin.getByText('Showing fallback content').waitFor({ timeout: 15_000 });
  console.log('✓ embed-disabled video switched to fallback content; dashboard shows it');

  // Location for the map (administrator-entered)
  await admin.getByLabel('Latitude').fill('31.5204');
  await admin.getByLabel('Longitude').fill('74.3587');
  await admin.getByRole('button', { name: 'Save location' }).click();
  await admin.getByText('Saved.').waitFor();
  await admin.goto(bcUrl);
  await endBroadcast();
  await admin.goto(`${ADMIN}/map`);
  await admin.locator('svg circle[fill="#22C55E"]').first().waitFor({ timeout: 10_000 });
  await shot(admin, 'a07-map');
  console.log('✓ map shows the screen at its entered coordinates');

  // Recurring schedule: a window that is open now, in UTC
  const now = new Date();
  const hhmm = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  await admin.goto(`${ADMIN}/scheduler`);
  await admin.getByRole('button', { name: 'New schedule' }).click();
  await admin.fill('#sn', 'Atrium daily');
  await admin.fill('input[aria-label="Video link"]', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await admin.selectOption('#tz', 'UTC');
  await admin.fill('#sd', now.toISOString().slice(0, 10));
  await admin.fill('#st', hhmm(new Date(now.getTime() - 60_000)));
  await admin.fill('#et', hhmm(new Date(now.getTime() + 30 * 60_000)));
  await admin.getByRole('button', { name: /^Pakistan/ }).click();
  await admin.getByText(/I confirm my organization is authorized/).click();
  await admin.getByRole('button', { name: 'Save schedule' }).click();
  await admin.locator('td', { hasText: 'Atrium daily' }).waitFor();
  await player.getByText(/dQw4w9WgXcQ · PLAYING/).waitFor({ timeout: 30_000 });
  await admin.reload();
  await admin.getByText('Atrium daily').first().waitFor();
  await shot(admin, 'a08-scheduler');
  console.log('✓ recurring schedule started its occurrence automatically');
  await admin.getByRole('button', { name: 'Pause schedule' }).click();
  await admin.getByText('Paused', { exact: true }).waitFor();
  await admin.locator('td a[href^="/broadcasts/"]').first().click();
  await endBroadcast();

  // Monitoring and analytics
  await admin.goto(`${ADMIN}/monitoring`);
  await admin.getByText('Connection quality (online screens)').waitFor();
  await shot(admin, 'a09-monitoring');
  await admin.goto(`${ADMIN}/analytics`);
  await admin.getByText('Screen deliveries per day').waitFor();
  const dl = admin.waitForEvent('download');
  await admin.getByRole('button', { name: 'Export CSV' }).click();
  const csv = await (await dl).createReadStream();
  let text = '';
  for await (const c of csv) text += c;
  assert.match(text.split('\n')[0], /confirmed_playback/);
  await shot(admin, 'a10-analytics');
  console.log('✓ monitoring and analytics pages load; CSV export works');

  // API key
  await admin.goto(`${ADMIN}/api-keys`);
  await admin.fill('#kn', 'E2E integration');
  await admin.getByRole('button', { name: 'Create key' }).click();
  const key = (await admin.locator('code', { hasText: /^sgk_/ }).textContent()).trim();
  const r1 = await fetch(`${ADMIN}/api/v1/devices`, { headers: { 'x-api-key': key } });
  assert.equal(r1.status, 200);
  assert.equal((await r1.json()).total, 1);
  const r2 = await fetch(`${ADMIN}/api/v1/team/members`, { headers: { 'x-api-key': key } });
  assert.equal(r2.status, 403);
  await shot(admin, 'a11-api-keys');
  console.log('✓ API key works on integration routes only');

  // Team invitation accepted in a separate browser
  await admin.goto(`${ADMIN}/users`);
  await admin.fill('#ie', `analyst-${Date.now()}@example.test`);
  await admin.selectOption('#ir', 'ANALYST');
  await admin.getByRole('button', { name: 'Create invitation' }).click();
  const link = (await admin.locator('code', { hasText: '/invite?token=' }).textContent()).trim();
  await shot(admin, 'a12-users');
  const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const guest = await guestCtx.newPage();
  await guest.goto(link);
  await guest.getByText(/as Analyst/).waitFor();
  await guest.fill('#n', 'Ana Lyst');
  await guest.fill('#p', 'An0therGoodPassw0rd');
  await guest.getByRole('button', { name: 'Join organization' }).click();
  await guest.waitForURL('**/dashboard');
  await guest.getByText('Analyst', { exact: true }).waitFor();
  assert.equal(await guest.getByRole('link', { name: 'New Broadcast' }).count(), 0);
  await guestCtx.close();
  console.log('✓ invited analyst joined with the right role and limited navigation');

  // Billing and organizations
  await admin.goto(`${ADMIN}/billing`);
  await admin.getByText(/of 100 screens used/).waitFor();
  await shot(admin, 'a13-billing');
  await admin.goto(`${ADMIN}/organizations`);
  await admin.getByText('Current').waitFor();

  // Two-step sign-in
  await admin.goto(`${ADMIN}/settings`);
  await admin.getByRole('button', { name: 'Set up two-step sign-in' }).click();
  const secret = (await admin.locator('code.break-all').textContent()).trim();
  await shot(admin, 'a14-mfa-setup');
  await admin.fill('#c1', totp(secret));
  await admin.getByRole('button', { name: 'Turn on' }).click();
  await admin.getByText('Save these recovery codes now.', { exact: false }).waitFor();
  await admin.getByRole('button', { name: 'Sign out' }).click();
  await admin.waitForURL('**/login**');
  await admin.fill('#email', email);
  await admin.fill('#password', password);
  await admin.click('button[type=submit]');
  await admin.fill('#code', totp(secret));
  await shot(admin, 'a15-login-mfa');
  await admin.getByRole('button', { name: 'Verify and sign in' }).click();
  await admin.waitForURL('**/dashboard');
  console.log('✓ two-step sign-in enabled and enforced at login');
  console.log('ALL ADVANCED E2E CHECKS PASSED');
} catch (e) {
  for (const ctx of browser.contexts()) for (const [i, pg] of ctx.pages().entries()) await pg.screenshot({ path: `${SHOTS ?? '/tmp'}/FAIL-adv-${browser.contexts().indexOf(ctx)}-${i}.png` }).catch(() => {});
  throw e;
} finally {
  await browser.close();
}
