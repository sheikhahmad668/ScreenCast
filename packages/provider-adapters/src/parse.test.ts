import { describe, expect, it } from 'vitest';
import { inspectVideoUrl, parseTimeParam, parseVideoUrl } from './index';

describe('parseVideoUrl - YouTube', () => {
  const id = 'dQw4w9WgXcQ';
  it.each([
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtube.com/watch?v=${id}&feature=share`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}`,
    `youtu.be/${id}?si=abc`,
    `https://www.youtube.com/embed/${id}`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube-nocookie.com/embed/${id}`,
    `https://www.youtube.com/live/${id}`,
  ])('parses %s', (url) => {
    const r = parseVideoUrl(url);
    expect(r).toMatchObject({ ok: true, provider: 'YOUTUBE', videoId: id, canonicalUrl: `https://www.youtube.com/watch?v=${id}` });
  });
  it('parses start time', () => {
    expect(parseVideoUrl(`https://youtu.be/${id}?t=1m30s`)).toMatchObject({ startSeconds: 90 });
    expect(parseTimeParam('75')).toBe(75);
    expect(parseTimeParam('1h')).toBe(3600);
    expect(parseTimeParam('abc')).toBeUndefined();
  });
  it('rejects bad ids, playlists and channels', () => {
    expect(parseVideoUrl('https://www.youtube.com/watch?v=short')).toMatchObject({ ok: false, code: 'INVALID_URL' });
    expect(parseVideoUrl('https://www.youtube.com/playlist?list=PL123')).toMatchObject({ ok: false, code: 'UNSUPPORTED_URL_FORMAT' });
    expect(parseVideoUrl('https://www.youtube.com/@somechannel')).toMatchObject({ ok: false, code: 'UNSUPPORTED_URL_FORMAT' });
  });
  it('does not accept look-alike hosts', () => {
    expect(parseVideoUrl(`https://youtube.com.evil.example/watch?v=${id}`)).toMatchObject({ ok: false, code: 'UNSUPPORTED_PROVIDER' });
    expect(parseVideoUrl(`https://user:pw@youtube.com/watch?v=${id}`)).toMatchObject({ ok: false });
  });
});

describe('parseVideoUrl - others', () => {
  it('identifies other providers', () => {
    expect(parseVideoUrl('https://vimeo.com/76979871')).toMatchObject({ ok: true, provider: 'VIMEO', videoId: '76979871' });
    expect(parseVideoUrl('https://www.tiktok.com/@a/video/7123456789')).toMatchObject({ ok: true, provider: 'TIKTOK' });
    expect(parseVideoUrl('https://x.com/user/status/123')).toMatchObject({ ok: true, provider: 'X' });
    expect(parseVideoUrl('https://www.instagram.com/reel/AbC_1/')).toMatchObject({ ok: true, provider: 'INSTAGRAM' });
    expect(parseVideoUrl('https://cdn.example.com/a/b.m3u8')).toMatchObject({ ok: true, provider: 'HLS' });
    expect(parseVideoUrl('http://cdn.example.com/a.mp4')).toMatchObject({ ok: false, code: 'INSECURE_URL' });
  });
  it('rejects garbage and non-web schemes', () => {
    expect(parseVideoUrl('not a url at all')).toMatchObject({ ok: false });
    expect(parseVideoUrl('javascript:alert(1)')).toMatchObject({ ok: false });
    expect(parseVideoUrl('file:///etc/passwd')).toMatchObject({ ok: false });
    expect(parseVideoUrl('https://example.com/page')).toMatchObject({ ok: false, code: 'UNSUPPORTED_PROVIDER' });
  });
});

describe('inspectVideoUrl', () => {
  it('only YouTube is broadcastable in Phase 1', () => {
    expect(inspectVideoUrl('https://youtu.be/dQw4w9WgXcQ').broadcastable).toBe(true);
    expect(inspectVideoUrl('https://vimeo.com/76979871').broadcastable).toBe(false);
    expect(inspectVideoUrl('https://www.tiktok.com/@a/video/7123456789').provider?.status).toBe('restricted');
  });
});
