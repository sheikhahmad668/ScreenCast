import type { INestApplication } from '@nestjs/common';
import { api, connectDevice, eventually, pairDevice, registerOrg, sleep, startApp } from './helpers';
import { PrismaService } from '../src/prisma/prisma.service';
import { SchedulerService } from '../src/scheduler/scheduler.service';
import { PresenceService } from '../src/realtime/presence.service';

const URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

describe('Realtime control plane (end-to-end with mock players)', () => {
  let app: INestApplication;
  let base: string;
  let admin: { token: string; orgId: string };
  const auth = () => ({ Authorization: `Bearer ${admin.token}` });
  const db = () => app.get(PrismaService).client;

  beforeAll(async () => {
    ({ app, base } = await startApp());
    admin = await registerOrg(app, 'Realtime');
  });
  afterAll(() => app.close());

  it('rejects devices without a valid credential', async () => {
    await expect(connectDevice(base, 'scd_' + 'x'.repeat(43))).rejects.toThrow(/CREDENTIAL_REVOKED|UNAUTHENTICATED/);
    await expect(connectDevice(base, '')).rejects.toThrow();
  });

  it('runs the full broadcast lifecycle using real acknowledgements', async () => {
    const d1 = await pairDevice(app, admin.token, 'Lobby');
    const d2 = await pairDevice(app, admin.token, 'Cafeteria');
    const offline = await pairDevice(app, admin.token, 'Warehouse (offline)');
    const p1 = await connectDevice(base, d1.token);
    const p2 = await connectDevice(base, d2.token);
    const hello = await p1.hello;
    expect(hello).toMatchObject({ deviceId: d1.deviceId, organizationId: admin.orgId, screenCode: d1.screenCode });
    await eventually(() => api(app).get(`/api/v1/devices/${d1.deviceId}/status`).set(auth()), (r) => r.body.connection === 'ONLINE');

    const created = await api(app).post('/api/v1/broadcasts').set(auth())
      .send({ name: 'Town hall', url: URL, targets: { deviceIds: [d1.deviceId, d2.deviceId, offline.deviceId] }, contentAuthorized: true, config: { muted: true } })
      .expect(201);
    const bid = created.body.id;
    expect(created.body.status).toBe('ACTIVE');
    // Nothing is "playing" until devices say so.
    expect(created.body.summary).toMatchObject({ total: 3, offline: 1, pending: 2, confirmedPlayback: 0 });

    const load1 = await p1.waitFor((c) => c.type === 'LOAD' && c.broadcastId === bid);
    expect(load1).toMatchObject({ version: 1, deviceId: d1.deviceId, organizationId: admin.orgId, payload: { media: { provider: 'YOUTUBE', videoId: 'dQw4w9WgXcQ' } } });
    expect(new Date(load1.expiresAt).getTime()).toBeGreaterThan(Date.now());
    const load2 = await p2.waitFor((c) => c.type === 'LOAD' && c.broadcastId === bid);
    expect(load2.messageId).toBe(load1.messageId); // one logical command, fanned out
    expect(load2.deviceId).toBe(d2.deviceId);

    await p1.ack(load1.messageId, 'RECEIVED');
    await p1.ack(load1.messageId, 'RECEIVED'); // duplicate ack is idempotent
    await p1.ack(load1.messageId, 'EXECUTED');
    await p1.state({ state: 'PLAYING', broadcastId: bid, positionSeconds: 1 });
    await p2.ack(load2.messageId, 'RECEIVED');
    await p2.ack(load2.messageId, 'FAILED', { errorCode: 'EMBED_DISABLED', errorMessage: 'Embedding disabled by owner' });

    const s = await eventually(() => api(app).get(`/api/v1/broadcasts/${bid}/status`).set(auth()), (r) => r.body.summary.playing === 1 && r.body.summary.failed === 1);
    expect(s.body.summary).toMatchObject({ delivered: 2, confirmedPlayback: 1, playing: 1, failed: 1, offline: 1 });
    const acks = await db().commandAcknowledgement.count({ where: { commandId: load1.messageId, deviceId: d1.deviceId } });
    expect(acks).toBe(2); // RECEIVED once (deduped) + EXECUTED

    const dash = await api(app).get('/api/v1/analytics').set(auth()).expect(200);
    expect(dash.body.screens).toMatchObject({ total: 3, online: 2, offline: 1, playing: 1 });
    expect(dash.body.broadcasts.active).toBe(1);

    // Pause -> every live target receives PAUSE.
    await api(app).post(`/api/v1/broadcasts/${bid}/pause`).set(auth()).send({}).expect(200);
    const pause = await p1.waitFor((c) => c.type === 'PAUSE');
    await p1.ack(pause.messageId, 'EXECUTED');
    await p1.state({ state: 'PAUSED', broadcastId: bid, positionSeconds: 5 });
    await eventually(() => api(app).get(`/api/v1/broadcasts/${bid}`).set(auth()), (r) => r.body.status === 'PAUSED' && r.body.summary.paused === 1);
    // The failed device is not sent further commands.
    await sleep(150);
    expect(p2.commands.find((c) => c.type === 'PAUSE')).toBeUndefined();

    // Individual screen control.
    await api(app).post(`/api/v1/devices/${d1.deviceId}/control`).set(auth()).send({ action: 'SET_VOLUME', volume: 40 }).expect(200);
    const vol = await p1.waitFor((c) => c.type === 'SET_VOLUME');
    expect(vol.payload.volume).toBe(40);
    const offlineCtl = await api(app).post(`/api/v1/devices/${offline.deviceId}/control`).set(auth()).send({ action: 'PLAY' }).expect(409);
    expect(offlineCtl.body.code).toBe('DEVICE_OFFLINE');

    // Stop -> STOP delivered, broadcast STOPPED, targets STOPPED.
    await api(app).post(`/api/v1/broadcasts/${bid}/stop`).set(auth()).expect(200);
    const stop = await p1.waitFor((c) => c.type === 'STOP');
    await p1.ack(stop.messageId, 'EXECUTED');
    await p1.state({ state: 'IDLE', broadcastId: null });
    const ended = await api(app).get(`/api/v1/broadcasts/${bid}`).set(auth()).expect(200);
    expect(ended.body.status).toBe('STOPPED');
    expect(ended.body.summary.stopped).toBe(2); // playing device + offline device
    await api(app).post(`/api/v1/broadcasts/${bid}/play`).set(auth()).send({}).expect(409);

    p1.close();
    p2.close();
  });

  it('re-syncs a reconnecting device with a FRESH command and never replays ended broadcasts', async () => {
    const d = await pairDevice(app, admin.token, 'Reconnect test');
    const bc = await api(app).post('/api/v1/broadcasts').set(auth()).send({ name: 'Resync', url: URL, targets: { deviceIds: [d.deviceId] }, contentAuthorized: true }).expect(201);
    const bid = bc.body.id;
    expect(bc.body.summary.offline).toBe(1);

    // Device comes online later: receives a freshly-issued LOAD for its current assignment.
    const p = await connectDevice(base, d.token);
    const first = await p.waitFor((c) => c.type === 'LOAD' && c.broadcastId === bid);
    expect(first.payload.reason).toBe('reconnect_sync');
    await p.ack(first.messageId, 'RECEIVED');
    await p.state({ state: 'PLAYING', broadcastId: bid });
    p.close();
    await eventually(() => api(app).get(`/api/v1/devices/${d.deviceId}/status`).set(auth()), (r) => r.body.connection === 'OFFLINE');

    // Reconnect while still active: new message id (not a replay of the old one).
    const p2 = await connectDevice(base, d.token);
    const second = await p2.waitFor((c) => c.type === 'LOAD' && c.broadcastId === bid);
    expect(second.messageId).not.toBe(first.messageId);
    p2.close();
    await eventually(() => api(app).get(`/api/v1/devices/${d.deviceId}/status`).set(auth()), (r) => r.body.connection === 'OFFLINE');

    // Broadcast ends while the device is offline (it may keep playing locally).
    await api(app).post(`/api/v1/broadcasts/${bid}/stop`).set(auth()).expect(200);
    const p3 = await connectDevice(base, d.token);
    await p3.hello;
    await sleep(300);
    expect(p3.commands.find((c) => c.type === 'LOAD')).toBeUndefined();
    // Device reports it is still showing the ended broadcast -> server tells it to stop.
    await p3.state({ state: 'PLAYING', broadcastId: bid });
    const stop = await p3.waitFor((c) => c.type === 'STOP' && c.broadcastId === bid);
    expect(stop.payload.reason).toMatch(/no longer active/);
    p3.close();
  });

  it('revoking a device disconnects it and blocks reconnection', async () => {
    const d = await pairDevice(app, admin.token, 'To revoke');
    const p = await connectDevice(base, d.token);
    await p.hello;
    const disconnected = new Promise((r) => p.socket.on('disconnect', r));
    await api(app).post(`/api/v1/devices/${d.deviceId}/revoke`).set(auth()).expect(200);
    const revoke = await p.waitFor((c) => c.type === 'REVOKE');
    expect(revoke.deviceId).toBe(d.deviceId);
    await disconnected;
    await expect(connectDevice(base, d.token)).rejects.toThrow(/CREDENTIAL_REVOKED/);
  });

  it('a newer connection replaces an older one and presence stays correct', async () => {
    const d = await pairDevice(app, admin.token, 'Dual');
    const a = await connectDevice(base, d.token);
    await a.hello;
    const aGone = new Promise((r) => a.socket.on('disconnect', r));
    const b = await connectDevice(base, d.token);
    await b.hello;
    await aGone;
    await sleep(200);
    const st = await api(app).get(`/api/v1/devices/${d.deviceId}/status`).set(auth()).expect(200);
    expect(st.body.connection).toBe('ONLINE');
    b.close();
  });

  it('applies priority conflict handling between broadcasts', async () => {
    const d = await pairDevice(app, admin.token, 'Priority');
    const p = await connectDevice(base, d.token);
    await p.hello;
    const high = await api(app).post('/api/v1/broadcasts').set(auth()).send({ name: 'Emergency notice', url: URL, priority: 90, targets: { deviceIds: [d.deviceId] }, contentAuthorized: true }).expect(201);
    const low = await api(app).post('/api/v1/broadcasts').set(auth()).send({ name: 'Ad loop', url: 'https://youtu.be/aaaaaaaaaaa', priority: 10, targets: { deviceIds: [d.deviceId] }, contentAuthorized: true }).expect(201);
    expect(low.body.summary.failed).toBe(1);
    const t = await db().broadcastTarget.findFirstOrThrow({ where: { broadcastId: low.body.id, deviceId: d.deviceId } });
    expect(t.lastErrorCode).toBe('BUSY_HIGHER_PRIORITY');
    const higher = await api(app).post('/api/v1/broadcasts').set(auth()).send({ name: 'CEO address', url: URL, priority: 95, targets: { deviceIds: [d.deviceId] }, contentAuthorized: true }).expect(201);
    expect(higher.body.summary.pending).toBe(1);
    const old = await db().broadcastTarget.findFirstOrThrow({ where: { broadcastId: high.body.id, deviceId: d.deviceId } });
    expect(old.state).toBe('REMOVED');
    expect(old.lastErrorCode).toBe('PREEMPTED');
    await api(app).post('/api/v1/broadcasts/emergency-stop').set(auth()).expect(200);
    await p.waitFor((c) => c.type === 'EMERGENCY_STOP');
    const live = await api(app).get('/api/v1/broadcasts?status=live').set(auth()).expect(200);
    expect(live.body.total).toBe(0);
    p.close();
  });

  it('scheduler starts due broadcasts and refuses to start expired ones after an outage', async () => {
    const d = await pairDevice(app, admin.token, 'Scheduled');
    const p = await connectDevice(base, d.token);
    await p.hello;
    const start = new Date(Date.now() + 60_000).toISOString();
    const sch = await api(app).post('/api/v1/broadcasts').set(auth())
      .send({ name: 'Morning news', url: URL, startImmediately: false, scheduledStartAt: start, scheduledEndAt: new Date(Date.now() + 120_000).toISOString(), targets: { deviceIds: [d.deviceId] }, contentAuthorized: true })
      .expect(201);
    expect(sch.body.status).toBe('SCHEDULED');
    const scheduler = app.get(SchedulerService);
    expect((await scheduler.tick(new Date())).started).toBe(0);
    expect((await scheduler.tick(new Date(Date.now() + 61_000))).started).toBe(1);
    await p.waitFor((c) => c.type === 'LOAD' && c.broadcastId === sch.body.id);
    // Scheduled end reached -> completed and STOP sent.
    expect((await scheduler.tick(new Date(Date.now() + 121_000))).ended).toBe(1);
    await p.waitFor((c) => c.type === 'STOP' && c.broadcastId === sch.body.id);
    expect((await api(app).get(`/api/v1/broadcasts/${sch.body.id}`).set(auth())).body.status).toBe('COMPLETED');

    // A broadcast whose window passed while the system was down is cancelled, never started.
    const missed = await api(app).post('/api/v1/broadcasts').set(auth())
      .send({ name: 'Missed', url: URL, startImmediately: false, scheduledStartAt: new Date(Date.now() + 1000).toISOString(), scheduledEndAt: new Date(Date.now() + 2000).toISOString(), targets: { deviceIds: [d.deviceId] }, contentAuthorized: true })
      .expect(201);
    const r = await scheduler.tick(new Date(Date.now() + 10_000));
    expect(r.expired).toBe(1);
    expect((await api(app).get(`/api/v1/broadcasts/${missed.body.id}`).set(auth())).body.status).toBe('CANCELLED');
    p.close();
  });

  it('sweeps devices whose heartbeat stopped (crashed connection)', async () => {
    const d = await pairDevice(app, admin.token, 'Stale');
    await db().deviceLiveStatus.update({ where: { deviceId: d.deviceId }, data: { connection: 'ONLINE', lastHeartbeatAt: new Date(Date.now() - 10 * 60_000) } });
    const n = await app.get(PresenceService).sweep();
    expect(n).toBeGreaterThanOrEqual(1);
    const st = await api(app).get(`/api/v1/devices/${d.deviceId}/status`).set(auth()).expect(200);
    expect(st.body.connection).toBe('OFFLINE');
  });

  it('records heartbeats and requires org-wide confirmation', async () => {
    const d = await pairDevice(app, admin.token, 'Heartbeat');
    const p = await connectDevice(base, d.token);
    await p.hello;
    const r: any = await new Promise((res) => p.socket.emit('hb', { playerVersion: '0.1.0', rttMs: 42, resolution: '3840x2160' }, res));
    expect(r.ok).toBe(true);
    const bad: any = await new Promise((res) => p.socket.emit('hb', { rttMs: 'fast' }, res));
    expect(bad.error).toBe('INVALID_PAYLOAD');
    const st = await api(app).get(`/api/v1/devices/${d.deviceId}/status`).set(auth()).expect(200);
    expect(st.body).toMatchObject({ rttMs: 42, connectionQuality: 'good' });
    await api(app).post('/api/v1/broadcasts').set(auth()).send({ name: 'All', url: URL, targets: { allDevices: true }, contentAuthorized: true }).expect(400);
    p.close();
  });
});
