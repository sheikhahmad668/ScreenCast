import type { INestApplication } from '@nestjs/common';
import { api, registerOrg, startApp } from './helpers';
import { VideoMetadataService } from '../src/videos/metadata.service';

describe('Video URL validation', () => {
  let app: INestApplication;
  let token: string;
  beforeAll(async () => {
    ({ app } = await startApp());
    ({ token } = await registerOrg(app));
  });
  afterAll(() => app.close());
  const validate = (url: string) => api(app).post('/api/v1/videos/validate').set('Authorization', `Bearer ${token}`).send({ url }).expect(200);

  it('accepts YouTube links and reports capabilities and limitations', async () => {
    const r = await validate('https://youtu.be/dQw4w9WgXcQ?t=30');
    expect(r.body).toMatchObject({ valid: true, broadcastable: true, provider: 'YOUTUBE', videoId: 'dQw4w9WgXcQ', startSeconds: 30 });
    expect(r.body.capabilities.seek).toBe(true);
    expect(r.body.limitations.length).toBeGreaterThan(0);
  });

  it('explains unsupported and restricted providers', async () => {
    const tiktok = await validate('https://www.tiktok.com/@a/video/7123456789');
    expect(tiktok.body).toMatchObject({ valid: true, broadcastable: false, provider: 'TIKTOK' });
    expect(tiktok.body.error.code).toBe('UNSUPPORTED_CAPABILITY');
    const other = await validate('https://example.com/video');
    expect(other.body).toMatchObject({ valid: false, broadcastable: false });
    expect(other.body.error.code).toBe('UNSUPPORTED_PROVIDER');
  });

  it('blocks broadcasting videos whose embedding is disabled (provider metadata)', async () => {
    const svc = app.get(VideoMetadataService);
    const spy = jest.spyOn(svc, 'fetch').mockResolvedValueOnce({ available: true, embeddable: false, warnings: [], errorCode: 'EMBED_DISABLED', errorMessage: 'Embedding disabled' });
    const r = await validate('https://www.youtube.com/watch?v=aaaaaaaaaaa');
    expect(r.body.broadcastable).toBe(false);
    expect(r.body.error.code).toBe('EMBED_DISABLED');
    spy.mockRestore();
  });
});
