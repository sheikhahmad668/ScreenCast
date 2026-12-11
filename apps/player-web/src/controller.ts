import { io, type Socket } from 'socket.io-client';
import {
  RT,
  validateIncomingCommand,
  type AckStatus,
  type CommandEnvelope,
  type HelloMessage,
  type Media,
  type PlaybackState,
  type PlayerErrorCode,
  type StateReport,
} from '@screencast/shared-types';
import type { PlayerAdapter } from '@screencast/provider-adapters';
import type { PlaybackConfig } from '@screencast/shared-types';
import { PLAYER_VERSION } from './config';
import type { DeviceCredential, SeenCommands } from './storage';

export interface UiState {
  connection: 'connecting' | 'online' | 'offline';
  hello: HelloMessage | null;
  playback: PlaybackState;
  broadcastId: string | null;
  media: Media | null;
  error: { code: PlayerErrorCode; message: string } | null;
  needsTap: boolean;
  deactivated: boolean;
  /** Playlist position (0-based) and length, when a playlist is running. */
  itemIndex: number | null;
  itemCount: number | null;
  fallbackActive: boolean;
}

/** Errors that may be transient (network, decoder hiccup); these are retried before falling back. */
const RETRYABLE: PlayerErrorCode[] = ['HTML5_ERROR', 'PROVIDER_LOAD_FAILED', 'UNKNOWN'];
export const RECOVERY = {
  maxRetries: 3,
  retryBaseMs: 2000,
  watchdogIntervalMs: 15_000,
  /** A PLAYING video whose position has not advanced for this many checks is reloaded. */
  stallChecks: 2,
};

class CommandError extends Error {
  constructor(public code: PlayerErrorCode, message: string) {
    super(message);
  }
}

export interface ControllerOptions {
  credential: DeviceCredential;
  apiUrl: string;
  container: () => HTMLElement;
  createAdapter: (provider: Media['provider']) => PlayerAdapter | null;
  seen: SeenCommands;
  onUi: (s: UiState) => void;
  onRevoked: () => void;
  socketFactory?: (url: string, opts: Record<string, unknown>) => Socket;
  recovery?: Partial<typeof RECOVERY>;
}

/**
 * Device-side control loop: authenticates to the control plane, validates every command
 * (target, expiry, duplicates) before executing it, acknowledges, and reports the REAL
 * player state. Playback is independent of the socket: losing the connection never stops
 * already-authorised content.
 */
export class PlayerController {
  private socket: Socket | null = null;
  private adapter: PlayerAdapter | null = null;
  private hbTimer?: ReturnType<typeof setInterval>;
  private lastRtt?: number;
  private ui: UiState = { connection: 'connecting', hello: null, playback: 'IDLE', broadcastId: null, media: null, error: null, needsTap: false, deactivated: false, itemIndex: null, itemCount: null, fallbackActive: false };
  /** What the current broadcast asked for: drives playlist advance, retries and fallback. */
  private program: { playlist: Media[] | null; index: number; loop: boolean; fallback: Media | null; config: PlaybackConfig; failedInRow: number } | null = null;
  private retries = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private watchdogTimer?: ReturnType<typeof setInterval>;
  private lastPos: number | null = null;
  private stalled = 0;
  private rec: typeof RECOVERY;

  constructor(private o: ControllerOptions) {
    this.rec = { ...RECOVERY, ...(o.recovery ?? {}) };
  }

  private setUi(p: Partial<UiState>) {
    this.ui = { ...this.ui, ...p };
    this.o.onUi(this.ui);
  }

  start() {
    const factory = this.o.socketFactory ?? ((url, opts) => io(url, opts));
    const s = factory(`${this.o.apiUrl}/device`, {
      path: '/realtime',
      auth: { token: this.o.credential.token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 30_000,
      randomizationFactor: 0.5, // spread reconnect storms across a large fleet
    });
    this.socket = s;
    s.on('connect', () => this.setUi({ connection: 'online', deactivated: false }));
    s.on('disconnect', () => this.setUi({ connection: 'offline' }));
    s.on('connect_error', (e: Error) => {
      console.warn('[player] control-plane connection failed:', e.message);
      this.setUi({ connection: 'offline' });
      if (e.message === 'CREDENTIAL_REVOKED') this.revoke();
      if (e.message === 'DEVICE_DEACTIVATED') this.setUi({ deactivated: true });
    });
    s.on(RT.HELLO, (h: HelloMessage) => {
      this.setUi({ hello: h });
      this.startHeartbeat(h.heartbeatIntervalSec);
      // Tell the server what we are showing right now (it may instruct us to stop stale content).
      this.report();
    });
    s.on(RT.COMMAND, (raw: unknown) => void this.handle(raw));
  }

  stop() {
    clearInterval(this.hbTimer);
    clearInterval(this.watchdogTimer);
    clearTimeout(this.retryTimer);
    this.socket?.close();
    this.adapter?.destroy();
  }

  private ack(messageId: string, status: AckStatus, err?: { code: PlayerErrorCode; message: string }) {
    this.socket?.emit(RT.ACK, { messageId, status, errorCode: err?.code, errorMessage: err?.message?.slice(0, 500), deviceTime: new Date().toISOString() });
  }

  private report(extra: Partial<StateReport> = {}) {
    const st = this.adapter?.getStatus();
    const report: StateReport = {
      state: this.ui.playback,
      broadcastId: this.ui.broadcastId,
      positionSeconds: st?.positionSeconds ?? null,
      volume: st?.volume ?? null,
      muted: st?.muted ?? null,
      deviceTime: new Date().toISOString(),
      ...(this.ui.itemIndex !== null ? { itemIndex: this.ui.itemIndex } : {}),
      ...(this.ui.fallbackActive ? { fallbackActive: true } : {}),
      ...extra,
    };
    this.socket?.emit(RT.STATE, report);
  }

  private startHeartbeat(sec: number) {
    clearInterval(this.hbTimer);
    const beat = () => {
      const t0 = performance.now();
      const st = this.adapter?.getStatus();
      this.socket?.emit(
        RT.HEARTBEAT,
        {
          playerVersion: PLAYER_VERSION,
          resolution: `${Math.round(screen.width * devicePixelRatio)}x${Math.round(screen.height * devicePixelRatio)}`,
          orientation: screen.width >= screen.height ? 'landscape' : 'portrait',
          rttMs: this.lastRtt,
          state: this.ui.playback,
          positionSeconds: st?.positionSeconds ?? null,
        },
        () => (this.lastRtt = Math.round(performance.now() - t0)),
      );
    };
    beat();
    this.hbTimer = setInterval(beat, sec * 1000);
  }

  /** Validate -> acknowledge receipt -> execute -> acknowledge result. */
  async handle(raw: unknown) {
    const v = validateIncomingCommand(raw, {
      deviceId: this.o.credential.deviceId,
      organizationId: this.o.credential.organizationId,
      seen: (id) => this.o.seen.has(id),
    });
    if (!v.ok) {
      if (v.messageId) this.ack(v.messageId, 'REJECTED', { code: v.code, message: v.message });
      return;
    }
    const cmd = v.command;
    this.o.seen.add(cmd.messageId);
    this.ack(cmd.messageId, 'RECEIVED');
    try {
      await this.execute(cmd);
      this.ack(cmd.messageId, 'EXECUTED');
    } catch (e) {
      const err = e instanceof CommandError ? { code: e.code, message: e.message } : { code: 'UNKNOWN' as PlayerErrorCode, message: (e as Error).message };
      this.ack(cmd.messageId, 'FAILED', err);
    }
  }

  private requireAdapter(): PlayerAdapter {
    if (!this.adapter) throw new CommandError('INVALID_PARAMETER', 'Nothing is loaded on this screen');
    return this.adapter;
  }

  private async execute(cmd: CommandEnvelope) {
    const p = cmd.payload;
    switch (cmd.type) {
      case 'LOAD': {
        if (!p.media) throw new CommandError('INVALID_PARAMETER', 'LOAD without media');
        const playlist = p.playlist?.length ? p.playlist : null;
        const startIndex = playlist ? Math.min(p.startIndex ?? 0, playlist.length - 1) : 0;
        const first = playlist ? playlist[startIndex] : p.media;
        const showing = ['PLAYING', 'PAUSED', 'BUFFERING', 'READY'].includes(this.ui.playback);
        const same =
          this.adapter && showing && this.ui.broadcastId === cmd.broadcastId &&
          (playlist ? this.program?.playlist?.length === playlist.length : this.ui.media?.videoId === first.videoId || this.ui.fallbackActive);
        if (same) {
          // Reconnect sync for content we are already showing: keep playing, no reload.
          if (p.startPaused && this.ui.playback !== 'PAUSED') await this.adapter!.pause();
          this.report();
          return;
        }
        const cfg: PlaybackConfig = p.config ?? {};
        this.program = { playlist, index: startIndex, loop: !!cfg.loop, fallback: p.fallback ?? null, config: cfg, failedInRow: 0 };
        this.retries = 0;
        clearTimeout(this.retryTimer);
        this.setUi({ broadcastId: cmd.broadcastId ?? null, itemIndex: playlist ? startIndex : null, itemCount: playlist?.length ?? null, fallbackActive: false });
        await this.play(first, false);
        if (p.startPaused) await this.adapter!.pause();
        this.startWatchdog();
        return;
      }
      case 'PLAY':
        await this.requireAdapter().play();
        return;
      case 'PAUSE':
        await this.requireAdapter().pause();
        return;
      case 'SEEK': {
        const a = this.requireAdapter();
        if (!a.seek || p.seekSeconds === undefined) throw new CommandError('UNSUPPORTED_CAPABILITY', 'Seeking is not supported');
        await a.seek(p.seekSeconds);
        this.report();
        return;
      }
      case 'SET_VOLUME': {
        const a = this.requireAdapter();
        if (!a.setVolume || p.volume === undefined) throw new CommandError('UNSUPPORTED_CAPABILITY', 'Volume control is not supported');
        await a.setVolume(p.volume);
        this.report();
        return;
      }
      case 'STOP':
      case 'EMERGENCY_STOP':
        if (cmd.type === 'STOP' && cmd.broadcastId && this.ui.broadcastId && cmd.broadcastId !== this.ui.broadcastId) return; // stale stop for other content
        this.program = null;
        clearTimeout(this.retryTimer);
        clearInterval(this.watchdogTimer);
        await this.adapter?.stop();
        this.adapter?.destroy();
        this.adapter = null;
        this.setUi({ playback: 'IDLE', broadcastId: null, media: null, error: null, needsTap: false, itemIndex: null, itemCount: null, fallbackActive: false });
        this.report({ state: 'IDLE', broadcastId: null });
        return;
      case 'REVOKE':
        setTimeout(() => this.revoke(), 50);
        return;
    }
  }

  /** Loads one item through the provider adapter (creating the adapter if needed). */
  private async play(media: Media, fallback: boolean) {
    if (!this.adapter || this.adapter.provider !== media.provider) {
      this.adapter?.destroy();
      this.adapter = null;
      const a = this.o.createAdapter(media.provider);
      if (!a) throw new CommandError('UNSUPPORTED_PROVIDER', `This player cannot play ${media.provider} content`);
      this.adapter = a;
      await a.init(this.o.container(), {
        onState: (s) => this.onAdapterState(a, s),
        onError: (code, message) => this.onAdapterError(a, code, message),
      });
    }
    const cfg = this.program?.config ?? {};
    // A playlist advances itself; the adapter only loops a single video.
    const loopItem = !fallback && !this.program?.playlist && !!cfg.loop;
    this.lastPos = null;
    this.stalled = 0;
    this.setUi({ media, error: null, needsTap: false, fallbackActive: fallback });
    await this.adapter.load(media, { ...cfg, loop: fallback ? true : loopItem, startSeconds: this.program?.playlist && !fallback ? undefined : cfg.startSeconds });
  }

  private onAdapterState(a: PlayerAdapter, s: PlaybackState) {
    if (a !== this.adapter) return;
    if (s === 'PLAYING') {
      this.retries = 0;
      if (this.program) this.program.failedInRow = 0;
    }
    if (s === 'ENDED' && this.program?.playlist && !this.ui.fallbackActive) {
      const next = this.program.index + 1;
      if (next < this.program.playlist.length || this.program.loop) {
        void this.advance(next % this.program.playlist.length);
        return;
      }
    }
    this.setUi({ playback: s, error: s === 'PLAYING' ? null : this.ui.error, needsTap: s === 'PLAYING' ? false : this.ui.needsTap });
    this.report();
  }

  private async advance(index: number) {
    if (!this.program?.playlist) return;
    this.program.index = index;
    this.setUi({ itemIndex: index });
    try {
      await this.play(this.program.playlist[index], false);
    } catch (e) {
      this.onAdapterError(this.adapter, 'PROVIDER_LOAD_FAILED', (e as Error).message);
    }
  }

  /**
   * Recovery ladder for a failed item: retry transient errors with backoff, then skip to the
   * next playlist item, then switch to the broadcast's fallback content, then report ERROR.
   * Every step is reported so the dashboard shows what the screen is really doing.
   */
  private onAdapterError(a: PlayerAdapter | null, code: PlayerErrorCode, message: string) {
    if (a && a !== this.adapter) return;
    if (code === 'AUTOPLAY_BLOCKED') {
      this.setUi({ needsTap: true, playback: 'READY', error: { code, message } });
      this.report({ state: 'READY', errorCode: code, errorMessage: message });
      return;
    }
    const prog = this.program;
    const current = this.ui.media;
    clearTimeout(this.retryTimer);
    // Decide the recovery step first, so the report tells the server whether this error is final.
    let step: (() => void) | null = null;
    if (prog && current) {
      if (RETRYABLE.includes(code) && this.retries < this.rec.maxRetries) {
        const delay = this.rec.retryBaseMs * 2 ** this.retries++;
        const fb = this.ui.fallbackActive;
        step = () => (this.retryTimer = setTimeout(() => void this.play(current, fb).catch(() => undefined), delay));
      } else if (!this.ui.fallbackActive) {
        this.retries = 0;
        if (prog.playlist && prog.playlist.length > 1 && prog.failedInRow + 1 < prog.playlist.length) {
          prog.failedInRow++;
          step = () => (this.retryTimer = setTimeout(() => void this.advance((prog.index + 1) % prog.playlist!.length), 500));
        } else if (prog.fallback) {
          const fb = prog.fallback;
          step = () => (this.retryTimer = setTimeout(() => void this.play(fb, true).catch(() => undefined), 500));
        }
      }
    }
    this.setUi({ playback: 'ERROR', error: { code, message } });
    this.report({ state: 'ERROR', errorCode: code, errorMessage: message, ...(step ? { recovering: true } : {}) });
    step?.();
  }

  /** Detects a frozen player (PLAYING but the position does not move) and reloads the item. */
  private startWatchdog() {
    clearInterval(this.watchdogTimer);
    this.watchdogTimer = setInterval(() => {
      if (!this.adapter || this.ui.playback !== 'PLAYING' || !this.ui.media) {
        this.stalled = 0;
        this.lastPos = null;
        return;
      }
      const pos = this.adapter.getStatus().positionSeconds;
      if (pos !== null && this.lastPos !== null && pos === this.lastPos) this.stalled++;
      else this.stalled = 0;
      this.lastPos = pos;
      if (this.stalled >= this.rec.stallChecks) {
        console.warn('[player] playback stalled; reloading the current item');
        this.stalled = 0;
        this.lastPos = null;
        const m = this.ui.media;
        void this.adapter.load(m, { ...(this.program?.config ?? {}), startSeconds: pos ?? undefined }).catch(() => undefined);
      }
    }, this.rec.watchdogIntervalMs);
  }

  /** User tapped the screen after an autoplay block: a real user gesture allows playback. */
  async tapToPlay() {
    await this.adapter?.play();
  }

  private revoke() {
    this.stop();
    this.o.onRevoked();
  }
}
