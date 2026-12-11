import { Injectable, Logger } from '@nestjs/common';
import type { VideoProvider } from '@screencast/shared-types';
import { env } from '../config/env';

export interface VideoMetadata {
  title?: string;
  authorName?: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
  isLive?: boolean;
  /** true = provider confirmed embeddable, false = provider says not embeddable, undefined = unknown */
  embeddable?: boolean;
  available: boolean | undefined;
  warnings: string[];
  errorCode?: 'EMBED_DISABLED' | 'VIDEO_UNAVAILABLE' | 'METADATA_UNAVAILABLE' | 'PROVIDER_RATE_LIMITED';
  errorMessage?: string;
}

/** Fetch with timeout and NO redirects to a FIXED provider host (SSRF-safe: user input only appears as an encoded query value). */
async function fetchJson(url: string, timeoutMs = 5000): Promise<{ status: number; body?: unknown }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'error', headers: { accept: 'application/json' } });
    const body = res.ok ? await res.json().catch(() => undefined) : undefined;
    return { status: res.status, body };
  } finally {
    clearTimeout(t);
  }
}

/** ISO 8601 duration (PT1H2M3S) to seconds. */
export function isoDurationToSeconds(d?: string): number | undefined {
  if (!d) return undefined;
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(d);
  if (!m) return undefined;
  return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
}

/**
 * Retrieves OFFICIAL metadata only: YouTube oEmbed (no key) and, if configured, the YouTube
 * Data API v3. Never downloads or inspects media streams.
 */
@Injectable()
export class VideoMetadataService {
  private readonly log = new Logger('VideoMetadata');

  async fetch(provider: VideoProvider, videoId: string, canonicalUrl: string): Promise<VideoMetadata> {
    if (!env().PROVIDER_METADATA_FETCH) {
      return { available: undefined, warnings: ['Metadata lookup is disabled in this environment.'] };
    }
    if (provider !== 'YOUTUBE') return { available: undefined, warnings: [] };
    return this.youtube(videoId, canonicalUrl);
  }

  private async youtube(videoId: string, canonicalUrl: string): Promise<VideoMetadata> {
    const meta: VideoMetadata = { available: undefined, warnings: [] };
    try {
      const o = await fetchJson(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(canonicalUrl)}`);
      if (o.status === 200 && o.body) {
        const b = o.body as { title?: string; author_name?: string; thumbnail_url?: string };
        Object.assign(meta, { title: b.title, authorName: b.author_name, thumbnailUrl: b.thumbnail_url, available: true, embeddable: true });
      } else if (o.status === 401 || o.status === 403) {
        return { ...meta, available: true, embeddable: false, errorCode: 'EMBED_DISABLED', errorMessage: 'The owner of this video has disabled embedding, or the video is private. It cannot be played on screens.' };
      } else if (o.status === 404 || o.status === 400) {
        return { ...meta, available: false, errorCode: 'VIDEO_UNAVAILABLE', errorMessage: 'This video does not exist or has been removed.' };
      } else if (o.status === 429) {
        meta.warnings.push('YouTube is rate limiting metadata requests; title and thumbnail may be missing.');
        meta.errorCode = 'PROVIDER_RATE_LIMITED';
      } else {
        meta.warnings.push(`YouTube metadata lookup returned HTTP ${o.status}.`);
      }
    } catch (e) {
      this.log.warn(`oEmbed lookup failed: ${(e as Error).message}`);
      meta.warnings.push('Could not reach YouTube to confirm the video details. Playback will be confirmed by each screen.');
      meta.errorCode = 'METADATA_UNAVAILABLE';
    }
    meta.thumbnailUrl ??= `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    const key = env().YOUTUBE_API_KEY;
    if (key) {
      try {
        const r = await fetchJson(
          `https://www.googleapis.com/youtube/v3/videos?part=status,contentDetails,snippet&id=${encodeURIComponent(videoId)}&key=${encodeURIComponent(key)}`,
        );
        const item = (r.body as { items?: Array<{ status?: { embeddable?: boolean; privacyStatus?: string }; contentDetails?: { duration?: string; regionRestriction?: { blocked?: string[]; allowed?: string[] }; contentRating?: { ytRating?: string } }; snippet?: { liveBroadcastContent?: string; title?: string } }> })?.items?.[0];
        if (r.status === 200 && !item) return { ...meta, available: false, errorCode: 'VIDEO_UNAVAILABLE', errorMessage: 'This video does not exist or is private.' };
        if (item) {
          meta.embeddable = item.status?.embeddable ?? meta.embeddable;
          meta.durationSeconds = isoDurationToSeconds(item.contentDetails?.duration);
          meta.isLive = item.snippet?.liveBroadcastContent === 'live';
          const rr = item.contentDetails?.regionRestriction;
          if (rr?.blocked?.length) meta.warnings.push(`Blocked by the owner in: ${rr.blocked.join(', ')}. Screens in those countries will report an error.`);
          if (rr?.allowed?.length) meta.warnings.push(`Only viewable in: ${rr.allowed.join(', ')}.`);
          if (item.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted') {
            meta.embeddable = false;
            meta.errorCode = 'EMBED_DISABLED';
            meta.errorMessage = 'Age-restricted videos cannot be played in embedded players.';
          }
          if (meta.embeddable === false && !meta.errorCode) {
            meta.errorCode = 'EMBED_DISABLED';
            meta.errorMessage = 'The owner of this video has disabled embedding.';
          }
        }
      } catch (e) {
        meta.warnings.push('YouTube Data API lookup failed; duration and region restrictions are unknown.');
      }
    }
    return meta;
  }
}
