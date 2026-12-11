import type { INestApplication } from '@nestjs/common';
import { api, registerOrg, startApp } from './helpers';

describe('Authentication', () => {
  let app: INestApplication;
  beforeAll(async () => ({ app } = await startApp()));
  afterAll(() => app.close());

  it('registers a user with an organization and returns /me with ORG_ADMIN permissions', async () => {
    const { token, orgId } = await registerOrg(app);
    const me = await api(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    expect(me.body.organization.id).toBe(orgId);
    expect(me.body.role.key).toBe('ORG_ADMIN');
    expect(me.body.permissions).toContain('broadcasts:manage');
    expect(me.body.permissions).not.toContain('platform:manage');
  });

  it('rejects weak passwords and duplicate emails', async () => {
    await api(app).post('/api/v1/auth/register').send({ name: 'A', email: 'weak@example.test', password: 'short', organizationName: 'X' }).expect(400);
    const { email } = await registerOrg(app);
    const dup = await api(app).post('/api/v1/auth/register').send({ name: 'Ab', email, password: 'Sup3rSecretPassw0rd', organizationName: 'Org' }).expect(409);
    expect(dup.body.code).toBe('EMAIL_TAKEN');
  });

  it('logs in, rejects wrong password, and locks after repeated failures', async () => {
    const { email } = await registerOrg(app);
    await api(app).post('/api/v1/auth/login').send({ email, password: 'Sup3rSecretPassw0rd' }).expect(200);
    const bad = await api(app).post('/api/v1/auth/login').send({ email, password: 'wrong' }).expect(401);
    expect(bad.body.code).toBe('INVALID_CREDENTIALS');
    for (let i = 0; i < 4; i++) await api(app).post('/api/v1/auth/login').send({ email, password: 'wrong' });
    const locked = await api(app).post('/api/v1/auth/login').send({ email, password: 'Sup3rSecretPassw0rd' }).expect(429);
    expect(locked.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('requires a valid bearer token', async () => {
    await api(app).get('/api/v1/auth/me').expect(401);
    await api(app).get('/api/v1/auth/me').set('Authorization', 'Bearer not-a-jwt').expect(401);
  });

  it('rotates refresh tokens and revokes the family when an old token is reused', async () => {
    const { cookie } = await registerOrg(app);
    const r1 = await api(app).post('/api/v1/auth/refresh').set('Cookie', cookie).send({}).expect(200);
    const rotated = r1.headers['set-cookie'] as unknown as string[];
    expect(r1.body.accessToken).toBeTruthy();
    // Reusing the first (already rotated) refresh token = theft signal.
    await api(app).post('/api/v1/auth/refresh').set('Cookie', cookie).send({}).expect(401);
    // The legitimately rotated token is now revoked too (whole family).
    await api(app).post('/api/v1/auth/refresh').set('Cookie', rotated).send({}).expect(401);
    // And the access token tied to the revoked session no longer works.
    await api(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${r1.body.accessToken}`).expect(401);
  });

  it('rate limits repeated login attempts', async () => {
    process.env.DISABLE_RATE_LIMIT = 'false';
    try {
      const codes: number[] = [];
      for (let i = 0; i < 12; i++) codes.push((await api(app).post('/api/v1/auth/login').send({ email: 'nobody@example.test', password: 'x' })).status);
      expect(codes).toContain(429);
    } finally {
      process.env.DISABLE_RATE_LIMIT = 'true';
    }
  });

  it('logout revokes the session immediately', async () => {
    const { token } = await registerOrg(app);
    await api(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${token}`).expect(204);
    await api(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
  });
});
