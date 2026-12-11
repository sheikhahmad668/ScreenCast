/** Connection state of a device to the control plane (not the video provider). */
export const ConnectionState = { ONLINE: 'ONLINE', OFFLINE: 'OFFLINE' } as const;
export type ConnectionState = (typeof ConnectionState)[keyof typeof ConnectionState];

/** Playback state as REPORTED by the device's player adapter. Never inferred server-side. */
export const PlaybackState = {
  IDLE: 'IDLE',
  LOADING: 'LOADING',
  READY: 'READY',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  BUFFERING: 'BUFFERING',
  ENDED: 'ENDED',
  ERROR: 'ERROR',
} as const;
export type PlaybackState = (typeof PlaybackState)[keyof typeof PlaybackState];
export const PLAYBACK_STATES = Object.values(PlaybackState) as [PlaybackState, ...PlaybackState[]];

export const VideoProvider = {
  YOUTUBE: 'YOUTUBE',
  VIMEO: 'VIMEO',
  FACEBOOK: 'FACEBOOK',
  TIKTOK: 'TIKTOK',
  INSTAGRAM: 'INSTAGRAM',
  X: 'X',
  MP4: 'MP4',
  HLS: 'HLS',
  DASH: 'DASH',
} as const;
export type VideoProvider = (typeof VideoProvider)[keyof typeof VideoProvider];

export const CommandType = {
  LOAD: 'LOAD',
  PLAY: 'PLAY',
  PAUSE: 'PAUSE',
  STOP: 'STOP',
  SEEK: 'SEEK',
  SET_VOLUME: 'SET_VOLUME',
  EMERGENCY_STOP: 'EMERGENCY_STOP',
  REVOKE: 'REVOKE',
} as const;
export type CommandType = (typeof CommandType)[keyof typeof CommandType];
export const COMMAND_TYPES = Object.values(CommandType) as [CommandType, ...CommandType[]];

export const AckStatus = {
  RECEIVED: 'RECEIVED',
  EXECUTED: 'EXECUTED',
  REJECTED: 'REJECTED',
  FAILED: 'FAILED',
} as const;
export type AckStatus = (typeof AckStatus)[keyof typeof AckStatus];
export const ACK_STATUSES = Object.values(AckStatus) as [AckStatus, ...AckStatus[]];

export const BroadcastStatus = {
  DRAFT: 'DRAFT',
  SCHEDULED: 'SCHEDULED',
  ACTIVE: 'ACTIVE',
  PAUSED: 'PAUSED',
  COMPLETED: 'COMPLETED',
  STOPPED: 'STOPPED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;
export type BroadcastStatus = (typeof BroadcastStatus)[keyof typeof BroadcastStatus];

/** Per-device delivery/playback state within one broadcast. */
export const TargetState = {
  PENDING: 'PENDING',
  OFFLINE: 'OFFLINE',
  DELIVERED: 'DELIVERED',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  BUFFERING: 'BUFFERING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  UNSUPPORTED: 'UNSUPPORTED',
  STOPPED: 'STOPPED',
  REMOVED: 'REMOVED',
} as const;
export type TargetState = (typeof TargetState)[keyof typeof TargetState];

/** Standardised player error codes so dashboards can show actionable messages. */
export const PlayerErrorCode = {
  EMBED_DISABLED: 'EMBED_DISABLED',
  VIDEO_UNAVAILABLE: 'VIDEO_UNAVAILABLE',
  INVALID_PARAMETER: 'INVALID_PARAMETER',
  AUTOPLAY_BLOCKED: 'AUTOPLAY_BLOCKED',
  HTML5_ERROR: 'HTML5_ERROR',
  PROVIDER_LOAD_FAILED: 'PROVIDER_LOAD_FAILED',
  UNSUPPORTED_PROVIDER: 'UNSUPPORTED_PROVIDER',
  UNSUPPORTED_CAPABILITY: 'UNSUPPORTED_CAPABILITY',
  COMMAND_EXPIRED: 'COMMAND_EXPIRED',
  COMMAND_DUPLICATE: 'COMMAND_DUPLICATE',
  COMMAND_NOT_FOR_DEVICE: 'COMMAND_NOT_FOR_DEVICE',
  UNKNOWN: 'UNKNOWN',
} as const;
export type PlayerErrorCode = (typeof PlayerErrorCode)[keyof typeof PlayerErrorCode];

export const ROLE_KEYS = [
  'SUPER_ADMIN',
  'ORG_ADMIN',
  'BROADCAST_MANAGER',
  'DEVICE_MANAGER',
  'ANALYST',
  'VIEWER',
] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];
