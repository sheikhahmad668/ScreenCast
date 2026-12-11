import { z } from 'zod';
import {
  ACK_STATUSES,
  COMMAND_TYPES,
  PLAYBACK_STATES,
  PlayerErrorCode,
  VideoProvider,
} from './enums';

/**
 * Realtime control-plane protocol, version 1.
 * The control plane carries ONLY management messages and status. Video bytes always flow
 * directly from the provider to the device.
 */
export const PROTOCOL_VERSION = 1 as const;

/** Socket.IO event names. */
export const RT = {
  // server -> device
  COMMAND: 'cmd',
  HELLO: 'hello',
  // device -> server
  ACK: 'ack',
  STATE: 'state',
  HEARTBEAT: 'hb',
  // server -> admin dashboards
  DEVICE_STATUS: 'device.status',
  TARGET_UPDATE: 'broadcast.target',
  BROADCAST_UPDATE: 'broadcast.update',
  STATS_CHANGED: 'stats.changed',
} as const;

export const providerSchema = z.enum(Object.values(VideoProvider) as [VideoProvider, ...VideoProvider[]]);

export const mediaSchema = z.object({
  provider: providerSchema,
  /** Provider-specific identifier (e.g. YouTube video id). */
  videoId: z.string().min(1).max(512),
  /** Canonical, provider-official URL (for reference / direct media). */
  url: z.string().url(),
  title: z.string().max(500).optional(),
  isLive: z.boolean().optional(),
});
export type Media = z.infer<typeof mediaSchema>;

export const playbackConfigSchema = z.object({
  /** 0-100. Many browsers block un-muted autoplay; the player reports AUTOPLAY_BLOCKED if so. */
  volume: z.number().int().min(0).max(100).optional(),
  muted: z.boolean().optional(),
  startSeconds: z.number().min(0).optional(),
  loop: z.boolean().optional(),
  orientation: z.enum(['landscape', 'portrait', 'auto']).optional(),
  showControls: z.boolean().optional(),
});
export type PlaybackConfig = z.infer<typeof playbackConfigSchema>;

const commandPayloadSchema = z.object({
  media: mediaSchema.optional(),
  config: playbackConfigSchema.optional(),
  seekSeconds: z.number().min(0).optional(),
  volume: z.number().int().min(0).max(100).optional(),
  reason: z.string().max(200).optional(),
  /** LOAD only: load and cue the media but stay paused (broadcast is paused). */
  startPaused: z.boolean().optional(),
  /** LOAD only: ordered playlist. When present, `media` is the item to start with. */
  playlist: z.array(mediaSchema).min(1).max(200).optional(),
  /** LOAD only: playlist position to start at (reconnect sync resumes the current item). */
  startIndex: z.number().int().min(0).max(199).optional(),
  /** LOAD only: authorized content shown if the main content cannot be played. */
  fallback: mediaSchema.optional(),
});
export type CommandPayload = z.infer<typeof commandPayloadSchema>;

/** Versioned command envelope sent server -> device. */
export const commandEnvelopeSchema = z.object({
  messageId: z.string().uuid(),
  version: z.literal(PROTOCOL_VERSION),
  type: z.enum(COMMAND_TYPES),
  organizationId: z.string().uuid(),
  deviceId: z.string().uuid().optional(),
  groupId: z.string().uuid().optional(),
  broadcastId: z.string().uuid().optional(),
  issuedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  correlationId: z.string().uuid(),
  payload: commandPayloadSchema,
});
export type CommandEnvelope = z.infer<typeof commandEnvelopeSchema>;

export const ackSchema = z.object({
  messageId: z.string().uuid(),
  status: z.enum(ACK_STATUSES),
  errorCode: z.nativeEnum(PlayerErrorCode).optional(),
  errorMessage: z.string().max(500).optional(),
  deviceTime: z.string().datetime().optional(),
});
export type Ack = z.infer<typeof ackSchema>;

export const stateReportSchema = z.object({
  state: z.enum(PLAYBACK_STATES),
  broadcastId: z.string().uuid().nullable().optional(),
  positionSeconds: z.number().min(0).nullable().optional(),
  volume: z.number().min(0).max(100).nullable().optional(),
  muted: z.boolean().nullable().optional(),
  errorCode: z.nativeEnum(PlayerErrorCode).optional(),
  errorMessage: z.string().max(500).optional(),
  deviceTime: z.string().datetime().optional(),
  /** Playlist position currently shown, when playing a playlist. */
  itemIndex: z.number().int().min(0).max(199).optional(),
  /** True while the player shows the broadcast's fallback content. */
  fallbackActive: z.boolean().optional(),
  /** With ERROR: the player is retrying, skipping to the next playlist item or switching to fallback content. */
  recovering: z.boolean().optional(),
});
export type StateReport = z.infer<typeof stateReportSchema>;

export const heartbeatSchema = z.object({
  playerVersion: z.string().max(40).optional(),
  resolution: z.string().max(20).optional(),
  orientation: z.enum(['landscape', 'portrait']).optional(),
  rttMs: z.number().min(0).max(120000).optional(),
  state: z.enum(PLAYBACK_STATES).optional(),
  positionSeconds: z.number().min(0).nullable().optional(),
});
export type Heartbeat = z.infer<typeof heartbeatSchema>;

/** Sent by the server right after a device authenticates. */
export interface HelloMessage {
  version: typeof PROTOCOL_VERSION;
  deviceId: string;
  organizationId: string;
  organizationName: string;
  screenCode: string;
  name: string;
  heartbeatIntervalSec: number;
  serverTime: string;
}

export type CommandValidationResult =
  | { ok: true; command: CommandEnvelope }
  | { ok: false; code: PlayerErrorCode; message: string; messageId?: string };

/**
 * Device-side validation of an incoming command. Run BEFORE execution.
 * Checks schema, protocol version, target device/organisation, expiry and duplicates.
 */
export function validateIncomingCommand(
  raw: unknown,
  ctx: { deviceId: string; organizationId: string; now?: Date; seen?: (id: string) => boolean; clockSkewMs?: number },
): CommandValidationResult {
  const parsed = commandEnvelopeSchema.safeParse(raw);
  if (!parsed.success) {
    const id = (raw as { messageId?: unknown })?.messageId;
    return {
      ok: false,
      code: PlayerErrorCode.INVALID_PARAMETER,
      message: 'Malformed command envelope',
      messageId: typeof id === 'string' ? id : undefined,
    };
  }
  const cmd = parsed.data;
  const now = (ctx.now ?? new Date()).getTime();
  if (cmd.organizationId !== ctx.organizationId || (cmd.deviceId && cmd.deviceId !== ctx.deviceId)) {
    return { ok: false, code: PlayerErrorCode.COMMAND_NOT_FOR_DEVICE, message: 'Command is not addressed to this device', messageId: cmd.messageId };
  }
  if (new Date(cmd.expiresAt).getTime() + (ctx.clockSkewMs ?? 0) < now) {
    return { ok: false, code: PlayerErrorCode.COMMAND_EXPIRED, message: 'Command expired', messageId: cmd.messageId };
  }
  if (ctx.seen?.(cmd.messageId)) {
    return { ok: false, code: PlayerErrorCode.COMMAND_DUPLICATE, message: 'Duplicate command ignored', messageId: cmd.messageId };
  }
  return { ok: true, command: cmd };
}
