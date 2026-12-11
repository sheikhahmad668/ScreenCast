import type { Media, PlaybackConfig, PlaybackState } from '@screencast/shared-types';
import type { PlayerAdapter, PlayerEvents, PlayerStatus } from '@screencast/provider-adapters';

/**
 * DEVELOPMENT/TEST ONLY. Simulates a player (a moving test pattern and a clock) so the control
 * plane can be tested end-to-end without contacting any video provider. Clearly labelled on
 * screen. Enabled only with ?testAdapter=1 in dev builds or builds with VITE_ENABLE_TEST_ADAPTER=true.
 */
export class TestPatternAdapter implements PlayerAdapter {
  readonly provider = 'YOUTUBE' as const;
  private host!: HTMLElement;
  private events!: PlayerEvents;
  private state: PlaybackState = 'IDLE';
  private pos = 0;
  private volume = 0;
  private muted = true;
  private timer?: ReturnType<typeof setInterval>;
  private label?: HTMLElement;
  private media?: Media;
  private loop = false;

  /** `durationSec`: simulate a video of this length that ends (to exercise playlists). */
  constructor(
    private readonly durationSec: number | null = null,
    /** Video ids that simulate an embed-disabled error (to exercise fallback content). */
    private readonly failIds: string[] = [],
  ) {}

  async init(container: HTMLElement, events: PlayerEvents) {
    this.host = container;
    this.events = events;
  }
  private set(s: PlaybackState) {
    this.state = s;
    this.events.onState(s);
    this.render();
  }
  private render() {
    if (this.label) this.label.textContent = `TEST ADAPTER (no provider traffic) · ${this.media?.videoId ?? ''} · ${this.state} · ${this.pos}s${this.muted ? ' · muted' : ` · vol ${this.volume}`}`;
  }
  async load(media: Media, config: PlaybackConfig) {
    this.media = media;
    this.loop = !!config.loop;
    if (this.failIds.includes(media.videoId)) {
      this.state = 'ERROR';
      this.events.onError('EMBED_DISABLED', `TEST ADAPTER: simulated embed-disabled error for ${media.videoId}`);
      return;
    }
    this.pos = Math.floor(config.startSeconds ?? 0);
    this.muted = config.muted !== false;
    this.volume = config.volume ?? 0;
    this.host.innerHTML = '';
    const box = document.createElement('div');
    box.setAttribute('data-testid', 'test-adapter');
    box.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;background:repeating-linear-gradient(45deg,#111827 0 40px,#1e293b 40px 80px);color:#f8fafc;font:600 20px system-ui;text-align:center';
    this.label = document.createElement('div');
    box.append(this.label);
    const id = document.createElement('div');
    id.style.cssText = 'position:absolute;bottom:24px;font:14px monospace;opacity:.7';
    id.textContent = `media ${media.provider}:${media.videoId}`;
    box.append(id);
    this.host.append(box);
    this.set('LOADING');
    await new Promise((r) => setTimeout(r, 150));
    this.set('PLAYING');
    this.tick();
  }
  private tick() {
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.state === 'PLAYING') {
        this.pos++;
        if (this.durationSec && this.pos >= this.durationSec) {
          if (this.loop) this.pos = 0;
          else return this.set('ENDED');
        }
        this.render();
      }
    }, 1000);
  }
  async play() {
    this.set('PLAYING');
  }
  async pause() {
    this.set('PAUSED');
  }
  async stop() {
    clearInterval(this.timer);
    this.host.innerHTML = '';
    this.set('IDLE');
  }
  async seek(s: number) {
    this.pos = Math.floor(s);
    this.render();
  }
  async setVolume(v: number) {
    this.volume = v;
    this.muted = v === 0;
    this.render();
  }
  getStatus(): PlayerStatus {
    return { state: this.state, positionSeconds: this.pos, volume: this.volume, muted: this.muted };
  }
  destroy() {
    clearInterval(this.timer);
    this.host.innerHTML = '';
  }
}
