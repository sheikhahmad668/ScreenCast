import type { Media, PlaybackConfig, PlaybackState, PlayerErrorCode } from '@screencast/shared-types';
import type { PlayerAdapter, PlayerEvents, PlayerStatus } from '@screencast/provider-adapters';

/* Minimal typings for the official YouTube IFrame Player API. */
interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(s: number, allowSeekAhead: boolean): void;
  setVolume(v: number): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getVolume(): number;
  getCurrentTime(): number;
  getPlayerState(): number;
  loadVideoById(o: { videoId: string; startSeconds?: number }): void;
  cueVideoById(o: { videoId: string; startSeconds?: number }): void;
  destroy(): void;
}
declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, opts: unknown) => YTPlayer; PlayerState: Record<string, number> };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<void> | null = null;
/** Loads https://www.youtube.com/iframe_api once (the official, documented loader). */
function loadApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  apiPromise ??= new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => {
      apiPromise = null;
      reject(new Error('Could not load the YouTube player. Check the internet connection or firewall.'));
    };
    document.head.appendChild(s);
  });
  return apiPromise;
}

const STATE_MAP: Record<number, PlaybackState> = { [-1]: 'LOADING', 0: 'ENDED', 1: 'PLAYING', 2: 'PAUSED', 3: 'BUFFERING', 5: 'READY' };
const ERROR_MAP: Record<number, [PlayerErrorCode, string]> = {
  2: ['INVALID_PARAMETER', 'The video id is invalid.'],
  5: ['HTML5_ERROR', 'The HTML5 player failed to play this video on this device.'],
  100: ['VIDEO_UNAVAILABLE', 'The video was removed or is private.'],
  101: ['EMBED_DISABLED', 'The owner does not allow this video to play in embedded players.'],
  150: ['EMBED_DISABLED', 'The owner does not allow this video to play in embedded players.'],
  153: ['EMBED_DISABLED', 'The player request was missing required referrer information, or embedding is restricted.'],
};

/**
 * YouTube adapter on the official IFrame Player API. Branding, ads and YouTube's own
 * restrictions are left untouched.
 */
export class YouTubeAdapter implements PlayerAdapter {
  readonly provider = 'YOUTUBE' as const;
  private player: YTPlayer | null = null;
  private host: HTMLElement | null = null;
  private events!: PlayerEvents;
  private state: PlaybackState = 'IDLE';
  private config: PlaybackConfig = {};
  private videoId: string | null = null;
  private autoplayTimer?: ReturnType<typeof setTimeout>;

  async init(container: HTMLElement, events: PlayerEvents) {
    this.host = container;
    this.events = events;
    await loadApi();
  }

  private emit(s: PlaybackState) {
    this.state = s;
    this.events.onState(s);
  }

  async load(media: Media, config: PlaybackConfig) {
    this.config = config;
    const startSeconds = config.startSeconds ? Math.floor(config.startSeconds) : undefined;
    this.emit('LOADING');
    if (this.player && this.videoId) {
      this.videoId = media.videoId;
      this.player.loadVideoById({ videoId: media.videoId, startSeconds });
      this.applyAudio();
      this.watchAutoplay();
      return;
    }
    this.videoId = media.videoId;
    const mount = document.createElement('div');
    this.host!.replaceChildren(mount);
    await new Promise<void>((resolve) => {
      this.player = new window.YT!.Player(mount, {
        width: '100%',
        height: '100%',
        videoId: media.videoId,
        host: 'https://www.youtube.com',
        playerVars: { autoplay: 1, mute: config.muted !== false ? 1 : 0, controls: config.showControls ? 1 : 0, playsinline: 1, rel: 0, start: startSeconds, origin: window.location.origin },
        events: {
          onReady: () => {
            this.applyAudio();
            this.player!.playVideo();
            this.watchAutoplay();
            resolve();
          },
          onStateChange: (e: { data: number }) => {
            const s = STATE_MAP[e.data];
            if (!s) return;
            if (s === 'PLAYING') clearTimeout(this.autoplayTimer);
            if (s === 'ENDED' && this.config.loop) {
              this.player!.seekTo(0, true);
              this.player!.playVideo();
              return;
            }
            this.emit(s);
          },
          onError: (e: { data: number }) => {
            const [code, msg] = ERROR_MAP[e.data] ?? ['UNKNOWN', `YouTube player error ${e.data}`];
            this.state = 'ERROR';
            this.events.onError(code, msg);
            resolve();
          },
        },
      });
    });
  }

  private applyAudio() {
    if (!this.player) return;
    if (this.config.muted !== false) this.player.mute();
    else {
      this.player.unMute();
      if (this.config.volume !== undefined) this.player.setVolume(this.config.volume);
    }
  }

  /**
   * Browsers may block autoplay. If playback has not started after a few seconds we mute and
   * retry (muted autoplay is allowed); if that also fails we report AUTOPLAY_BLOCKED so the
   * dashboard shows that someone needs to tap the screen or enable a kiosk autoplay policy.
   */
  private watchAutoplay() {
    clearTimeout(this.autoplayTimer);
    this.autoplayTimer = setTimeout(() => {
      if (!this.player || this.state === 'PLAYING' || this.state === 'ERROR' || this.state === 'PAUSED') return;
      if (!this.player.isMuted()) {
        this.player.mute();
        this.player.playVideo();
        this.autoplayTimer = setTimeout(() => {
          if (this.state !== 'PLAYING') this.events.onError('AUTOPLAY_BLOCKED', 'Autoplay is blocked by the browser. Tap the screen once or enable a kiosk autoplay policy.');
        }, 4000);
      } else {
        this.events.onError('AUTOPLAY_BLOCKED', 'Autoplay is blocked by the browser. Tap the screen once or enable a kiosk autoplay policy.');
      }
    }, 6000);
  }

  async play() {
    this.player?.playVideo();
  }
  async pause() {
    this.player?.pauseVideo();
  }
  async stop() {
    clearTimeout(this.autoplayTimer);
    this.player?.stopVideo();
    this.destroy();
    this.emit('IDLE');
  }
  async seek(seconds: number) {
    this.player?.seekTo(seconds, true);
  }
  async setVolume(volume: number) {
    if (!this.player) return;
    this.config = { ...this.config, volume, muted: volume === 0 };
    this.applyAudio();
  }
  getStatus(): PlayerStatus {
    const p = this.player;
    return {
      state: this.state,
      positionSeconds: p ? Math.round(p.getCurrentTime?.() ?? 0) : null,
      volume: p ? (p.getVolume?.() ?? null) : null,
      muted: p ? (p.isMuted?.() ?? null) : null,
    };
  }
  destroy() {
    clearTimeout(this.autoplayTimer);
    try {
      this.player?.destroy();
    } catch {}
    this.player = null;
    this.videoId = null;
    this.host?.replaceChildren();
  }
}
