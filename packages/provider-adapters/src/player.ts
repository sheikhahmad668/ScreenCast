import type { PlaybackConfig, PlaybackState, PlayerErrorCode, Media } from '@screencast/shared-types';

export interface PlayerStatus {
  state: PlaybackState;
  positionSeconds: number | null;
  volume: number | null;
  muted: boolean | null;
}

export interface PlayerEvents {
  onState(state: PlaybackState): void;
  onError(code: PlayerErrorCode, message: string): void;
}

/** Common interface every provider adapter implements on the player device. */
export interface PlayerAdapter {
  readonly provider: Media['provider'];
  init(container: HTMLElement, events: PlayerEvents): Promise<void>;
  load(media: Media, config: PlaybackConfig): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  seek?(seconds: number): Promise<void>;
  setVolume?(volume: number): Promise<void>;
  getStatus(): PlayerStatus;
  destroy(): void;
}
