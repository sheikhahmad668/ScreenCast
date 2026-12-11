import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';

export function setTestEnv() {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://screencast:screencast@localhost:5432/screencast_test',
    REDIS_URL: '',
    JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef0123456789',
    TOKEN_PEPPER: 'test-token-pepper-0123456789abcdef0123456789',
    PROVIDER_METADATA_FETCH: 'false',
    SCHEDULER_ENABLED: 'false',
    COMMAND_TTL_SECONDS: '60',
    HEARTBEAT_INTERVAL_SECONDS: '30',
    DISABLE_RATE_LIMIT: 'true',
  });
  // Set TEST_REDIS_URL to run the suite through the Redis adapter (multi-instance mode).
  if (process.env.TEST_REDIS_URL) process.env.REDIS_URL = process.env.TEST_REDIS_URL;
  else delete process.env.REDIS_URL;
}

export async function startApp() {
  setTestEnv();
  const { createApp } = await import('../src/bootstrap');
  const app = await createApp();
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as AddressInfo).port;
  return { app, base: `http://127.0.0.1:${port}` };
}

export const api = (app: INestApplication) => request(app.getHttpServer());

export async function registerOrg(app: INestApplication, label = 'Org') {
  const email = `admin-${randomUUID().slice(0, 8)}@example.test`;
  const res = await api(app)
    .post('/api/v1/auth/register')
    .send({ name: `${label} Admin`, email, password: 'Sup3rSecretPassw0rd', organizationName: `${label} ${randomUUID().slice(0, 4)}` })
    .expect(201);
  return { token: res.body.accessToken as string, orgId: res.body.organizationId as string, email, cookie: res.headers['set-cookie'] as unknown as string[] };
}

/** Full pairing flow: player requests code, admin registers it, device approves. Returns the device credential. */
export async function pairDevice(app: INestApplication, adminToken: string, name = 'Lobby screen', extra: Record<string, unknown> = {}) {
  const pr = await api(app).post('/api/v1/devices/pairing').send({ device: { deviceType: 'test-runner', playerVersion: '0.1.0', resolution: '1920x1080', orientation: 'landscape' } }).expect(201);
  await api(app).post('/api/v1/devices/register').set('Authorization', `Bearer ${adminToken}`).send({ pairingCode: pr.body.code, name, ...extra }).expect(201);
  const claim = await api(app).post('/api/v1/devices/pairing/claim').send({ pairingId: pr.body.pairingId, claimSecret: pr.body.claimSecret, approve: true }).expect(200);
  return { deviceId: claim.body.deviceId as string, token: claim.body.deviceToken as string, screenCode: claim.body.screenCode as string, pairing: pr.body };
}

export interface TestDevice {
  socket: Socket;
  commands: any[];
  hello: Promise<any>;
  waitFor(pred: (c: any) => boolean, ms?: number): Promise<any>;
  ack(messageId: string, status: string, extra?: Record<string, unknown>): Promise<any>;
  state(report: Record<string, unknown>): Promise<any>;
  close(): void;
}

/** A mock player that speaks the real realtime protocol (no video provider traffic). */
export function connectDevice(base: string, token: string): Promise<TestDevice> {
  return new Promise((resolve, reject) => {
    const socket = io(`${base}/device`, { path: '/realtime', transports: ['websocket'], auth: { token }, reconnection: false, forceNew: true });
    const commands: any[] = [];
    const waiters: Array<{ pred: (c: any) => boolean; res: (c: any) => void }> = [];
    let helloRes: (v: any) => void;
    const hello = new Promise((r) => (helloRes = r));
    socket.on('hello', (h) => helloRes(h));
    socket.on('cmd', (c) => {
      commands.push(c);
      for (const w of [...waiters]) if (w.pred(c)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.res(c);
      }
    });
    const emit = (ev: string, payload: unknown) => new Promise((r) => socket.emit(ev, payload, r));
    const dev: TestDevice = {
      socket,
      commands,
      hello,
      waitFor(pred, ms = 5000) {
        const found = commands.find(pred);
        if (found) return Promise.resolve(found);
        return new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('Timed out waiting for command')), ms);
          waiters.push({ pred, res: (c) => (clearTimeout(t), res(c)) });
        });
      },
      ack: (messageId, status, extra = {}) => emit('ack', { messageId, status, ...extra }),
      state: (report) => emit('state', report),
      close: () => socket.close(),
    };
    socket.on('connect', () => resolve(dev));
    socket.on('connect_error', (e) => reject(e));
  });
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function eventually<T>(fn: () => Promise<T>, check: (v: T) => boolean, ms = 4000): Promise<T> {
  const end = Date.now() + ms;
  let last: T;
  do {
    last = await fn();
    if (check(last)) return last;
    await sleep(100);
  } while (Date.now() < end);
  return last!;
}
