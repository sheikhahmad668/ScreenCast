import type { INestApplication } from '@nestjs/common';
import { api, connectDevice, eventually, pairDevice, registerOrg, startApp } from './helpers';
import { PrismaService } from '../src/prisma/prisma.service';
import { SchedulerService } from '../src/scheduler/scheduler.service';
import { totp } from '../src/auth/totp';

const URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const URL2 = 'https://youtu.be/9bZkp7q19f0';
const URL3 = 'https://www.youtube.com/watch?v=kJQP7kiw5Fk';

describe('Phases 2-4: groups, playlists, schedules, team, MFA, API keys, quotas', () => {
  let app: INestApplication;
  let base: string;
  let admin: { token: string; orgId: string; email: string };
  const auth = (t = admin.token) => ({ Authorization: `Bearer ${t}` });
  const db = () => app.get(PrismaService).client;

  beforeAll(async () => {
    ({ app, base } = await startApp());
    admin = await registerOrg(app, 'Advanced');
  });
  afterAll(() => app.close());

  it('targets nested groups and tags, and applies bulk actions to own screens only', async () => {
    const pk = (await api(app).post('/api/v1/groups').set(auth()).send({ name: 'Pakistan', kind: 'COUNTRY' }).expect(201)).body;
    const lhr = (await api(app).post('/api/v1/groups').set(auth()).send({ name: 'Lahore', kind: 'CITY', parentId: pk.id }).expect(201)).body;
    const a = await pairDevice(app, admin.token, 'Lahore lobby');
    const b = await pairDevice(app, admin.token, 'Karachi lobby');
    const other = await registerOrg(app, 'Other');
    const foreign = await pairDevice(app, other.token, 'Not yours');

    const bulk = await api(app).post('/api/v1/devices/bulk').set(auth()).send({ action: 'ADD_TO_GROUP', groupId: lhr.id, deviceIds: [a.deviceId, foreign.deviceId] }).expect(200);
    expect(bulk.body).toMatchObject({ matched: 1, affected: 1, ignored: 1 });
    // Cycle protection
    await api(app).patch(`/api/v1/groups/${pk.id}`).set(auth()).send({ parentId: lhr.id }).expect(422);

    const tag = (await api(app).post('/api/v1/tags').set(auth()).send({ name: 'Reception', color: '#2563eb' }).expect(201)).body;
    await api(app).post('/api/v1/devices/bulk').set(auth()).send({ action: 'ADD_TAG', tagId: tag.id, deviceIds: [b.deviceId] }).expect(200);

    const groups = (await api(app).get('/api/v1/groups').set(auth()).expect(200)).body;
    expect(groups.find((g: any) => g.id === pk.id)).toMatchObject({ directScreens: 0, totalScreens: 1 });

    const byGroup = await api(app).post('/api/v1/broadcasts/preview-targets').set(auth()).send({ groupIds: [pk.id] }).expect(200);
    expect(byGroup.body.eligible).toBe(1);
    const both = await api(app).post('/api/v1/broadcasts/preview-targets').set(auth()).send({ groupIds: [pk.id], tagIds: [tag.id] }).expect(200);
    expect(both.body.eligible).toBe(2);
    // Another org's group id never resolves to screens here.
    const otherGroup = (await api(app).post('/api/v1/groups').set(auth(other.token)).send({ name: 'Theirs' }).expect(201)).body;
    const none = await api(app).post('/api/v1/broadcasts/preview-targets').set(auth()).send({ groupIds: [otherGroup.id] }).expect(200);
    expect(none.body.eligible).toBe(0);
  });

  it('sends playlists and fallback content in LOAD, validated against provider rules', async () => {
    const bad = await api(app).post('/api/v1/playlists').set(auth()).send({ name: 'Bad', urls: [URL, 'https://www.tiktok.com/@x/video/1'] }).expect(422);
    expect(bad.body.code).toBe('PLAYLIST_ITEM_INVALID');
    const pl = (await api(app).post('/api/v1/playlists').set(auth()).send({ name: 'Lobby loop', urls: [URL, URL2], loop: true }).expect(201)).body;
    expect(pl.items).toHaveLength(2);
    const d = await pairDevice(app, admin.token, 'Playlist screen');
    const p = await connectDevice(base, d.token);
    await p.hello;
    const bc = await api(app).post('/api/v1/broadcasts').set(auth()).send({ name: 'Loop', playlistId: pl.id, fallbackUrl: URL3, targets: { deviceIds: [d.deviceId] }, contentAuthorized: true }).expect(201);
    const load = await p.waitFor((c) => c.type === 'LOAD' && c.broadcastId === bc.body.id);
    expect(load.payload.playlist.map((m: any) => m.videoId)).toEqual(['dQw4w9WgXcQ', '9bZkp7q19f0']);
    expect(load.payload.config.loop).toBe(true);
    expect(load.payload.fallback.videoId).toBe('kJQP7kiw5Fk');
    p.state({ state: 'PLAYING', broadcastId: bc.body.id, positionSeconds: 3, itemIndex: 1, fallbackActive: false });
    await eventually(() => db().deviceLiveStatus.findUnique({ where: { deviceId: d.deviceId } }), (s) => s?.playlistIndex === 1 && s.playbackState === 'PLAYING');
    // A recoverable error (player switching to the next item or fallback) must not fail the delivery.
    p.state({ state: 'ERROR', broadcastId: bc.body.id, errorCode: 'EMBED_DISABLED', errorMessage: 'x', recovering: true });
    await eventually(() => db().deviceLiveStatus.findUnique({ where: { deviceId: d.deviceId } }), (s) => s?.lastErrorCode === 'EMBED_DISABLED');
    const t1 = await db().broadcastTarget.findFirstOrThrow({ where: { broadcastId: bc.body.id, deviceId: d.deviceId } });
    expect(t1.state).toBe('PLAYING');
    p.state({ state: 'PLAYING', broadcastId: bc.body.id, positionSeconds: 1, fallbackActive: true });
    await eventually(() => db().deviceLiveStatus.findUnique({ where: { deviceId: d.deviceId } }), (s) => s?.fallbackActive === true);
    await api(app).post('/api/v1/broadcasts').set(auth()).send({ name: 'Both', url: URL, playlistId: pl.id, targets: { deviceIds: [d.deviceId] }, contentAuthorized: true }).expect(400);
    await api(app).delete(`/api/v1/playlists/${pl.id}`).set(auth()).expect(409); // in use
    p.close();
  });

  it('starts each recurring-schedule occurrence exactly once', async () => {
    const d = await pairDevice(app, admin.token, 'Scheduled screen');
    const p = await connectDevice(base, d.token);
    await p.hello;
    const now = new Date();
    const hhmm = (x: Date) => `${String(x.getUTCHours()).padStart(2, '0')}:${String(x.getUTCMinutes()).padStart(2, '0')}`;
    const s = await api(app).post('/api/v1/schedules').set(auth()).send({
      name: 'Morning news', url: URL, timezone: 'UTC', recurrence: 'DAILY', startDate: now.toISOString().slice(0, 10),
      startTime: hhmm(new Date(now.getTime() - 60_000)), endTime: hhmm(new Date(now.getTime() + 30 * 60_000)),
      targets: { deviceIds: [d.deviceId] }, contentAuthorized: true,
    }).expect(201);
    expect(s.body.eligibleScreens).toBe(1);
    const sched = app.get(SchedulerService);
    const r1 = await sched.tick(new Date());
    expect(r1.recurring).toBe(1);
    const r2 = await sched.tick(new Date());
    expect(r2.recurring).toBe(0);
    const load = await p.waitFor((c) => c.type === 'LOAD');
    const b = await db().broadcast.findUniqueOrThrow({ where: { id: load.broadcastId } });
    expect(b.originScheduleId).toBe(s.body.id);
    expect(b.scheduledEndAt!.getTime()).toBeGreaterThan(Date.now());
    const cal = await api(app).get('/api/v1/schedules/calendar?days=3').set(auth()).expect(200);
    expect(cal.body.length).toBeGreaterThanOrEqual(3);
    await api(app).post(`/api/v1/schedules/${s.body.id}/pause`).set(auth()).expect(201);
    p.close();
  });

  it('invites a teammate with a role, and protects the last administrator', async () => {
    const inv = await api(app).post('/api/v1/team/invitations').set(auth()).send({ email: 'analyst@example.test', roleKey: 'ANALYST' }).expect(201);
    const token = new globalThis.URL(inv.body.inviteUrl).searchParams.get('token')!;
    const preview = await api(app).post('/api/v1/invitations/preview').send({ token }).expect(200);
    expect(preview.body).toMatchObject({ email: 'analyst@example.test', existingAccount: false });
    const joined = await api(app).post('/api/v1/invitations/accept').send({ token, name: 'Ana Lyst', password: 'An0therGoodPassw0rd' }).expect(200);
    await api(app).post('/api/v1/invitations/accept').send({ token, name: 'x', password: 'An0therGoodPassw0rd' }).expect(404); // single use
    const me = await api(app).get('/api/v1/auth/me').set(auth(joined.body.accessToken)).expect(200);
    expect(me.body.role.key).toBe('ANALYST');
    await api(app).post('/api/v1/team/invitations').set(auth(joined.body.accessToken)).send({ email: 'x@example.test', roleKey: 'VIEWER' }).expect(403);

    const members = (await api(app).get('/api/v1/team/members').set(auth()).expect(200)).body;
    const self = members.find((m: any) => m.user.email === admin.email);
    await api(app).patch(`/api/v1/team/members/${self.id}`).set(auth()).send({ roleKey: 'VIEWER' }).expect(409);
    const analyst = members.find((m: any) => m.user.email === 'analyst@example.test');
    await api(app).patch(`/api/v1/team/members/${analyst.id}`).set(auth()).send({ status: 'DISABLED' }).expect(200);
    await api(app).get('/api/v1/auth/me').set(auth(joined.body.accessToken)).expect(401); // signed out everywhere
  });

  it('requires the second factor once two-step sign-in is on', async () => {
    const u = await registerOrg(app, 'Mfa');
    const setup = await api(app).post('/api/v1/auth/mfa/setup').set(auth(u.token)).expect(200);
    expect(setup.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
    await api(app).post('/api/v1/auth/mfa/enable').set(auth(u.token)).send({ code: '000000' }).expect(422);
    const en = await api(app).post('/api/v1/auth/mfa/enable').set(auth(u.token)).send({ code: totp(setup.body.secret) }).expect(200);
    expect(en.body.recoveryCodes).toHaveLength(10);
    const step1 = await api(app).post('/api/v1/auth/login').send({ email: u.email, password: 'Sup3rSecretPassw0rd' }).expect(200);
    expect(step1.body).toMatchObject({ mfaRequired: true });
    expect(step1.body.accessToken).toBeUndefined();
    expect(step1.headers['set-cookie']).toBeUndefined();
    await api(app).post('/api/v1/auth/login/mfa').send({ mfaToken: step1.body.mfaToken, code: '123456' }).expect(401);
    const ok = await api(app).post('/api/v1/auth/login/mfa').send({ mfaToken: step1.body.mfaToken, code: totp(setup.body.secret) }).expect(200);
    expect(ok.body.accessToken).toBeTruthy();
    // Recovery codes work once.
    const s2 = await api(app).post('/api/v1/auth/login').send({ email: u.email, password: 'Sup3rSecretPassw0rd' }).expect(200);
    await api(app).post('/api/v1/auth/login/mfa').send({ mfaToken: s2.body.mfaToken, code: en.body.recoveryCodes[0] }).expect(200);
    const s3 = await api(app).post('/api/v1/auth/login').send({ email: u.email, password: 'Sup3rSecretPassw0rd' }).expect(200);
    await api(app).post('/api/v1/auth/login/mfa').send({ mfaToken: s3.body.mfaToken, code: en.body.recoveryCodes[0] }).expect(401);
    const sessions = await api(app).get('/api/v1/auth/sessions').set(auth(ok.body.accessToken)).expect(200);
    expect(sessions.body.length).toBeGreaterThan(0);
  });

  it('limits API keys to their scopes and to integration routes', async () => {
    const created = await api(app).post('/api/v1/api-keys').set(auth()).send({ name: 'Signage CMS', scopes: ['broadcasts:read', 'devices:read'] }).expect(201);
    const key = created.body.key as string;
    expect(key).toMatch(/^sgk_/);
    const listed = (await api(app).get('/api/v1/api-keys').set(auth()).expect(200)).body;
    expect(JSON.stringify(listed)).not.toContain(key);
    await api(app).get('/api/v1/broadcasts').set('x-api-key', key).expect(200);
    await api(app).get('/api/v1/devices').set('x-api-key', key).expect(200);
    await api(app).post('/api/v1/broadcasts').set('x-api-key', key).send({ name: 'x', url: URL, targets: { allDevices: true }, confirmOrgWide: true, contentAuthorized: true }).expect(403); // scope
    await api(app).get('/api/v1/team/members').set('x-api-key', key).expect(403); // not an integration route
    await api(app).delete(`/api/v1/api-keys/${created.body.id}`).set(auth()).expect(200);
    await api(app).get('/api/v1/broadcasts').set('x-api-key', key).expect(401);
  });

  it('enforces the plan screen quota at pairing time', async () => {
    const o = await registerOrg(app, 'Quota');
    const billing = await api(app).get('/api/v1/billing').set(auth(o.token)).expect(200);
    expect(billing.body).toMatchObject({ status: 'TRIALING', quota: 100, used: 0 });
    await db().subscription.updateMany({ where: { organizationId: o.orgId }, data: { screenQuotaOverride: 1 } });
    await pairDevice(app, o.token, 'First');
    const pr = await api(app).post('/api/v1/devices/pairing').send({ device: { deviceType: 'test-runner' } }).expect(201);
    const res = await api(app).post('/api/v1/devices/register').set(auth(o.token)).send({ pairingCode: pr.body.code, name: 'Second' }).expect(402);
    expect(res.body.code).toBe('PLAN_LIMIT_REACHED');
  });

  it('reports analytics, fleet health and CSV from stored data', async () => {
    const r = await api(app).get('/api/v1/analytics/report').set(auth()).expect(200);
    expect(r.body.days.length).toBeGreaterThanOrEqual(30);
    expect(r.body.totals.broadcasts).toBeGreaterThan(0);
    const csv = await api(app).get('/api/v1/analytics/report?format=csv').set(auth()).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.split('\n')[0]).toContain('confirmed_playback');
    const fleet = await api(app).get('/api/v1/analytics/fleet').set(auth()).expect(200);
    expect(fleet.body).toHaveProperty('online');
    await eventually(() => api(app).get('/api/v1/analytics/fleet').set(auth()), (x) => x.status === 200);
  });
});
