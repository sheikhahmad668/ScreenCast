import type { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { api, pairDevice, registerOrg, startApp } from './helpers';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Authorization and organization isolation', () => {
  let app: INestApplication;
  beforeAll(async () => ({ app } = await startApp()));
  afterAll(() => app.close());

  async function addMember(orgId: string, roleKey: string) {
    const db = app.get(PrismaService).client;
    const email = `${roleKey.toLowerCase()}-${Date.now()}@example.test`;
    const user = await db.user.create({ data: { email, name: roleKey, passwordHash: await hash('Sup3rSecretPassw0rd') } });
    const role = await db.role.findFirstOrThrow({ where: { key: roleKey, organizationId: null } });
    await db.organizationMember.create({ data: { organizationId: orgId, userId: user.id, roleId: role.id } });
    const login = await api(app).post('/api/v1/auth/login').send({ email, password: 'Sup3rSecretPassw0rd' }).expect(200);
    return login.body.accessToken as string;
  }

  it('enforces role permissions on the server', async () => {
    const a = await registerOrg(app, 'Roles');
    const { deviceId } = await pairDevice(app, a.token);
    const viewer = await addMember(a.orgId, 'VIEWER');
    const analyst = await addMember(a.orgId, 'ANALYST');
    const deviceMgr = await addMember(a.orgId, 'DEVICE_MANAGER');

    await api(app).get('/api/v1/devices').set('Authorization', `Bearer ${viewer}`).expect(200);
    const denied = await api(app).post('/api/v1/broadcasts').set('Authorization', `Bearer ${viewer}`)
      .send({ name: 'x', url: 'https://youtu.be/dQw4w9WgXcQ', targets: { deviceIds: [deviceId] }, contentAuthorized: true }).expect(403);
    expect(denied.body.code).toBe('INSUFFICIENT_PERMISSIONS');
    await api(app).post(`/api/v1/devices/${deviceId}/revoke`).set('Authorization', `Bearer ${viewer}`).expect(403);
    await api(app).patch(`/api/v1/devices/${deviceId}`).set('Authorization', `Bearer ${analyst}`).send({ name: 'nope' }).expect(403);
    await api(app).get('/api/v1/audit-logs').set('Authorization', `Bearer ${analyst}`).expect(403);
    await api(app).patch(`/api/v1/devices/${deviceId}`).set('Authorization', `Bearer ${deviceMgr}`).send({ name: 'Renamed' }).expect(200);
    await api(app).post('/api/v1/broadcasts/emergency-stop').set('Authorization', `Bearer ${deviceMgr}`).expect(403);
  });

  it('prevents one organization from reading or controlling another organization\'s screens and broadcasts', async () => {
    const a = await registerOrg(app, 'Alpha');
    const b = await registerOrg(app, 'Beta');
    const { deviceId } = await pairDevice(app, a.token, 'Alpha lobby');
    const bc = await api(app).post('/api/v1/broadcasts').set('Authorization', `Bearer ${a.token}`)
      .send({ name: 'Alpha news', url: 'https://youtu.be/dQw4w9WgXcQ', targets: { deviceIds: [deviceId] }, contentAuthorized: true }).expect(201);

    const listB = await api(app).get('/api/v1/devices').set('Authorization', `Bearer ${b.token}`).expect(200);
    expect(listB.body.items.find((d: any) => d.id === deviceId)).toBeUndefined();
    await api(app).get(`/api/v1/devices/${deviceId}`).set('Authorization', `Bearer ${b.token}`).expect(404);
    await api(app).patch(`/api/v1/devices/${deviceId}`).set('Authorization', `Bearer ${b.token}`).send({ name: 'pwned' }).expect(404);
    await api(app).post(`/api/v1/devices/${deviceId}/revoke`).set('Authorization', `Bearer ${b.token}`).expect(404);
    await api(app).post(`/api/v1/devices/${deviceId}/control`).set('Authorization', `Bearer ${b.token}`).send({ action: 'STOP' }).expect(404);
    await api(app).get(`/api/v1/broadcasts/${bc.body.id}`).set('Authorization', `Bearer ${b.token}`).expect(404);
    await api(app).post(`/api/v1/broadcasts/${bc.body.id}/stop`).set('Authorization', `Bearer ${b.token}`).expect(404);
    // Targeting another org's device by id is rejected, not silently accepted.
    const cross = await api(app).post('/api/v1/broadcasts').set('Authorization', `Bearer ${b.token}`)
      .send({ name: 'hijack', url: 'https://youtu.be/dQw4w9WgXcQ', targets: { deviceIds: [deviceId] }, contentAuthorized: true }).expect(422);
    expect(['INVALID_TARGETS', 'NO_TARGETS']).toContain(cross.body.code);
    // Org-wide broadcast from B never includes A's device.
    const ow = await api(app).post('/api/v1/broadcasts/preview-targets').set('Authorization', `Bearer ${b.token}`).send({ allDevices: true }).expect(200);
    expect(ow.body.eligible).toBe(0);
    // Device still unchanged.
    const d = await api(app).get(`/api/v1/devices/${deviceId}`).set('Authorization', `Bearer ${a.token}`).expect(200);
    expect(d.body.name).toBe('Alpha lobby');
    expect(d.body.status).toBe('ACTIVE');
  });
});
