import type { INestApplication } from '@nestjs/common';
import { api, pairDevice, registerOrg, startApp } from './helpers';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Device enrollment (pairing)', () => {
  let app: INestApplication;
  beforeAll(async () => ({ app } = await startApp()));
  afterAll(() => app.close());

  it('pairs a device through code -> admin registration -> on-device approval', async () => {
    const a = await registerOrg(app);
    const pr = await api(app).post('/api/v1/devices/pairing').send({ device: { deviceType: 'tv' } }).expect(201);
    expect(pr.body.code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(pr.body.pairUrl).toContain('/screens/pair?code=');
    let st = await api(app).post('/api/v1/devices/pairing/status').send({ pairingId: pr.body.pairingId, claimSecret: pr.body.claimSecret }).expect(200);
    expect(st.body.status).toBe('PENDING');
    expect(st.body.organizationName).toBeUndefined();

    // Claim before registration is refused.
    await api(app).post('/api/v1/devices/pairing/claim').send({ pairingId: pr.body.pairingId, claimSecret: pr.body.claimSecret, approve: true }).expect(409);

    const reg = await api(app).post('/api/v1/devices/register').set('Authorization', `Bearer ${a.token}`).send({ pairingCode: pr.body.code.toLowerCase(), name: 'Reception', country: 'Pakistan', city: 'Lahore' }).expect(201);
    expect(reg.body.status).toBe('AWAITING_DEVICE_APPROVAL');
    st = await api(app).post('/api/v1/devices/pairing/status').send({ pairingId: pr.body.pairingId, claimSecret: pr.body.claimSecret }).expect(200);
    expect(st.body.status).toBe('REGISTERED');
    expect(st.body.deviceName).toBe('Reception');

    // Wrong claim secret cannot hijack the credential.
    await api(app).post('/api/v1/devices/pairing/claim').send({ pairingId: pr.body.pairingId, claimSecret: 'x'.repeat(43), approve: true }).expect(404);

    const claim = await api(app).post('/api/v1/devices/pairing/claim').send({ pairingId: pr.body.pairingId, claimSecret: pr.body.claimSecret, approve: true }).expect(200);
    expect(claim.body.deviceToken).toMatch(/^scd_/);
    expect(claim.body.screenCode).toMatch(/^SCR-\d{8}$/);

    const admin = await api(app).get(`/api/v1/devices/pairing/${pr.body.pairingId}`).set('Authorization', `Bearer ${a.token}`).expect(200);
    expect(admin.body).toMatchObject({ status: 'CLAIMED', deviceId: claim.body.deviceId });
    const dev = await api(app).get(`/api/v1/devices/${claim.body.deviceId}`).set('Authorization', `Bearer ${a.token}`).expect(200);
    expect(dev.body).toMatchObject({ name: 'Reception', city: 'Lahore', status: 'ACTIVE' });

    // Codes are single use.
    await api(app).post('/api/v1/devices/pairing/claim').send({ pairingId: pr.body.pairingId, claimSecret: pr.body.claimSecret, approve: true }).expect(409);
    await api(app).post('/api/v1/devices/register').set('Authorization', `Bearer ${a.token}`).send({ pairingCode: pr.body.code, name: 'Again' }).expect(404);
    // Credential secret is never stored in plaintext.
    const creds = await app.get(PrismaService).client.deviceCredential.findMany({ where: { deviceId: claim.body.deviceId } });
    expect(creds[0].tokenHash).not.toContain(claim.body.deviceToken);
  });

  it('rejects expired codes', async () => {
    const a = await registerOrg(app);
    const pr = await api(app).post('/api/v1/devices/pairing').send({}).expect(201);
    await app.get(PrismaService).client.devicePairingCode.update({ where: { id: pr.body.pairingId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const r = await api(app).post('/api/v1/devices/register').set('Authorization', `Bearer ${a.token}`).send({ pairingCode: pr.body.code, name: 'Late' }).expect(404);
    expect(r.body.code).toBe('PAIRING_CODE_INVALID');
    const st = await api(app).post('/api/v1/devices/pairing/status').send({ pairingId: pr.body.pairingId, claimSecret: pr.body.claimSecret }).expect(200);
    expect(st.body.status).toBe('EXPIRED');
  });

  it('lets the device owner decline remote management', async () => {
    const a = await registerOrg(app);
    const pr = await api(app).post('/api/v1/devices/pairing').send({}).expect(201);
    await api(app).post('/api/v1/devices/register').set('Authorization', `Bearer ${a.token}`).send({ pairingCode: pr.body.code, name: 'Kiosk' }).expect(201);
    const r = await api(app).post('/api/v1/devices/pairing/claim').send({ pairingId: pr.body.pairingId, claimSecret: pr.body.claimSecret, approve: false }).expect(200);
    expect(r.body.status).toBe('REJECTED');
    const list = await api(app).get('/api/v1/devices').set('Authorization', `Bearer ${a.token}`).expect(200);
    expect(list.body.total).toBe(0);
  });

  it('lists, filters, searches by screen code and exports CSV safely', async () => {
    const a = await registerOrg(app);
    const d1 = await pairDevice(app, a.token, 'Karachi Mall', { country: 'Pakistan', city: 'Karachi' });
    await pairDevice(app, a.token, '=HYPERLINK("evil")', { country: 'UAE', city: 'Dubai' });
    const all = await api(app).get('/api/v1/devices?pageSize=1').set('Authorization', `Bearer ${a.token}`).expect(200);
    expect(all.body.total).toBe(2);
    expect(all.body.items).toHaveLength(1);
    const byCity = await api(app).get('/api/v1/devices?city=dubai').set('Authorization', `Bearer ${a.token}`).expect(200);
    expect(byCity.body.total).toBe(1);
    const byCode = await api(app).get(`/api/v1/devices?search=${d1.screenCode}`).set('Authorization', `Bearer ${a.token}`).expect(200);
    expect(byCode.body.items[0].id).toBe(d1.deviceId);
    const offline = await api(app).get('/api/v1/devices?connection=OFFLINE').set('Authorization', `Bearer ${a.token}`).expect(200);
    expect(offline.body.total).toBe(2);
    const csv = await api(app).get('/api/v1/devices/export.csv').set('Authorization', `Bearer ${a.token}`).expect(200);
    expect(csv.text.split('\n')[0]).toContain('screen_id');
    expect(csv.text).toContain(`"'=HYPERLINK(""evil"")"`);
  });
});
