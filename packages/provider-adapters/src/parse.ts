import type { VideoProvider } from '@screencast/shared-types';

export type ParseResult =
  | {
      ok: true;
      provider: VideoProvider;
      videoId: string;
      /** Provider-official canonical URL rebuilt from the parsed id (never the raw input). */
      canonicalUrl: string;
      startSeconds?: number;
      isLiveHint?: boolean;
    }
  | { ok: false; provider?: VideoProvider; code: 'INVALID_URL' | 'UNSUPPORTED_PROVIDER' | 'UNSUPPORTED_URL_FORMAT' | 'INSECURE_URL'; message: string };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);

function hostOf(u: URL) {
  return u.hostname.toLowerCase().replace(/\.$/, '');
}

/** Parse YouTube "t" / "start" parameters: 90, 90s, 1m30s, 1h2m3s. */
export function parseTimeParam(v: string | null): number | undefined {
  if (!v) return undefined;
  if (/^\d+$/.test(v)) return Number(v);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(v);
  if (!m || (!m[1] && !m[2] && !m[3])) return undefined;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

function parseYouTube(u: URL): ParseResult {
  const host = hostOf(u);
  let id: string | null = null;
  let live = false;
  if (host === 'youtu.be') {
    id = u.pathname.split('/')[1] ?? null;
  } else {
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') id = u.searchParams.get('v');
    else if (['embed', 'shorts', 'live', 'v', 'e'].includes(parts[0] ?? '')) {
      id = parts[1] ?? null;
      live = parts[0] === 'live';
    } else if (parts.length === 0 && u.searchParams.get('v')) id = u.searchParams.get('v');
  }
  if (!id) {
    if (u.searchParams.get('list')) {
      return { ok: false, provider: 'YOUTUBE', code: 'UNSUPPORTED_URL_FORMAT', message: 'YouTube playlist links are not supported yet. Paste a link to a single video.' };
    }
    return { ok: false, provider: 'YOUTUBE', code: 'UNSUPPORTED_URL_FORMAT', message: 'This YouTube link does not point to a single video (channel, search and home pages cannot be broadcast).' };
  }
  if (!YT_ID.test(id)) return { ok: false, provider: 'YOUTUBE', code: 'INVALID_URL', message: 'The YouTube video id in this link is not valid.' };
  return {
    ok: true,
    provider: 'YOUTUBE',
    videoId: id,
    canonicalUrl: `https://www.youtube.com/watch?v=${id}`,
    startSeconds: parseTimeParam(u.searchParams.get('t') ?? u.searchParams.get('start')),
    isLiveHint: live || undefined,
  };
}

function matchHost(host: string, domain: string) {
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * Identify the provider of a pasted URL and extract its identifier.
 * Pure function: performs NO network access, so it is safe against SSRF.
 */
export function parseVideoUrl(input: string): ParseResult {
  let raw = input.trim();
  if (raw.length > 2048) return { ok: false, code: 'INVALID_URL', message: 'URL is too long.' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, code: 'INVALID_URL', message: 'This is not a valid URL.' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, code: 'INVALID_URL', message: 'Only web (https) links are supported.' };
  if (u.username || u.password) return { ok: false, code: 'INVALID_URL', message: 'URLs with embedded credentials are not allowed.' };
  const host = hostOf(u);

  if (YT_HOSTS.has(host) || host === 'youtu.be') return parseYouTube(u);

  if (matchHost(host, 'vimeo.com')) {
    const id = u.pathname.split('/').filter(Boolean).find((p) => /^\d+$/.test(p));
    return id
      ? { ok: true, provider: 'VIMEO', videoId: id, canonicalUrl: `https://vimeo.com/${id}` }
      : { ok: false, provider: 'VIMEO', code: 'UNSUPPORTED_URL_FORMAT', message: 'This Vimeo link does not point to a single video.' };
  }
  if (matchHost(host, 'facebook.com') || host === 'fb.watch') return { ok: true, provider: 'FACEBOOK', videoId: u.pathname + u.search, canonicalUrl: u.toString() };
  if (matchHost(host, 'tiktok.com')) {
    const m = /\/video\/(\d+)/.exec(u.pathname);
    return m ? { ok: true, provider: 'TIKTOK', videoId: m[1]!, canonicalUrl: u.origin + u.pathname } : { ok: false, provider: 'TIKTOK', code: 'UNSUPPORTED_URL_FORMAT', message: 'This TikTok link does not point to a single video.' };
  }
  if (matchHost(host, 'instagram.com')) {
    const m = /\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/.exec(u.pathname);
    return m ? { ok: true, provider: 'INSTAGRAM', videoId: m[1]!, canonicalUrl: `https://www.instagram.com/p/${m[1]}/` } : { ok: false, provider: 'INSTAGRAM', code: 'UNSUPPORTED_URL_FORMAT', message: 'This Instagram link does not point to a single post.' };
  }
  if (matchHost(host, 'x.com') || matchHost(host, 'twitter.com')) {
    const m = /\/status\/(\d+)/.exec(u.pathname);
    return m ? { ok: true, provider: 'X', videoId: m[1]!, canonicalUrl: `https://x.com/i/status/${m[1]}` } : { ok: false, provider: 'X', code: 'UNSUPPORTED_URL_FORMAT', message: 'This X link does not point to a single post.' };
  }
  const path = u.pathname.toLowerCase();
  const direct: [RegExp, VideoProvider][] = [
    [/\.mp4$/, 'MP4'],
    [/\.m3u8$/, 'HLS'],
    [/\.mpd$/, 'DASH'],
  ];
  for (const [re, provider] of direct) {
    if (re.test(path)) {
      if (u.protocol !== 'https:') return { ok: false, provider, code: 'INSECURE_URL', message: 'Direct media must be served over HTTPS.' };
      return { ok: true, provider, videoId: u.toString(), canonicalUrl: u.toString() };
    }
  }
  return { ok: false, code: 'UNSUPPORTED_PROVIDER', message: `Links from ${host} are not a supported video provider.` };
}
