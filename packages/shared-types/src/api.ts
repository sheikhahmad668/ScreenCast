import { z } from 'zod';
import { playbackConfigSchema } from './messages';

/** Request validation schemas shared by backend-api (enforced) and admin-web (forms). */

export const passwordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128)
  .regex(/[a-z]/, 'Password needs a lowercase letter')
  .regex(/[A-Z]/, 'Password needs an uppercase letter')
  .regex(/[0-9]/, 'Password needs a number');

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  password: passwordSchema,
  organizationName: z.string().trim().min(2).max(120),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

export const deviceListQuerySchema = paginationSchema.extend({
  search: z.string().trim().max(120).optional(),
  connection: z.enum(['ONLINE', 'OFFLINE']).optional(),
  playbackState: z.string().max(20).optional(),
  country: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  status: z.enum(['ACTIVE', 'DEACTIVATED', 'REVOKED']).optional(),
  /** Screens directly in this group (not sub-groups). */
  groupId: z.string().uuid().optional(),
  tagId: z.string().uuid().optional(),
  sort: z.enum(['seq', 'name', 'country', 'city', 'lastHeartbeatAt', 'createdAt']).default('seq'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type DeviceListQuery = z.infer<typeof deviceListQuerySchema>;

/** Device info the player reports when it requests a pairing code (self-reported, untrusted). */
export const deviceInfoSchema = z.object({
  deviceType: z.string().max(60).optional(),
  os: z.string().max(80).optional(),
  userAgent: z.string().max(512).optional(),
  playerVersion: z.string().max(40).optional(),
  resolution: z.string().max(20).optional(),
  orientation: z.enum(['landscape', 'portrait']).optional(),
  capabilities: z.record(z.string(), z.boolean()).optional(),
});
export type DeviceInfo = z.infer<typeof deviceInfoSchema>;

export const createPairingSchema = z.object({ device: deviceInfoSchema.default({}) });

export const registerDeviceSchema = z.object({
  pairingCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}$/, 'Pairing code must look like ABCD-2345'),
  name: z.string().trim().min(1).max(120),
  country: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  locationLabel: z.string().trim().max(200).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});
export type RegisterDeviceInput = z.infer<typeof registerDeviceSchema>;

export const claimPairingSchema = z.object({
  pairingId: z.string().uuid(),
  claimSecret: z.string().min(32).max(128),
  approve: z.boolean(),
});

export const updateDeviceSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  country: z.string().trim().max(80).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  locationLabel: z.string().trim().max(200).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  orientation: z.enum(['landscape', 'portrait']).optional(),
  status: z.enum(['ACTIVE', 'DEACTIVATED']).optional(),
});
export type UpdateDeviceInput = z.infer<typeof updateDeviceSchema>;

export const validateVideoSchema = z.object({ url: z.string().trim().min(1).max(2048) });

export const targetSelectionSchema = z.object({
  deviceIds: z.array(z.string().uuid()).max(10000).default([]),
  /** Select every ACTIVE device in the organisation (requires confirmOrgWide). */
  allDevices: z.boolean().default(false),
  onlineOnly: z.boolean().default(false),
  country: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  /** Screens in these groups (including nested sub-groups). */
  groupIds: z.array(z.string().uuid()).max(200).default([]),
  /** Screens carrying ANY of these tags. */
  tagIds: z.array(z.string().uuid()).max(200).default([]),
});
export type TargetSelection = z.infer<typeof targetSelectionSchema>;

export const createBroadcastSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(1000).optional(),
    /** A single video URL, or a playlist (exactly one of the two). */
    url: z.string().trim().min(1).max(2048).optional(),
    playlistId: z.string().uuid().optional(),
    /** Optional authorized content shown when the main content cannot play on a screen. */
    fallbackUrl: z.string().trim().min(1).max(2048).optional(),
    targets: targetSelectionSchema,
    config: playbackConfigSchema.default({}),
    priority: z.number().int().min(0).max(100).default(50),
    startImmediately: z.boolean().default(true),
    scheduledStartAt: z.string().datetime().optional(),
    scheduledEndAt: z.string().datetime().optional(),
    contentAuthorized: z.literal(true, { message: 'You must confirm you are authorized to display this content' }),
    confirmOrgWide: z.boolean().default(false),
  })
  .refine((v) => !!v.url !== !!v.playlistId, { message: 'Choose either a video link or a playlist', path: ['url'] })
  .refine((v) => !v.targets.allDevices || v.confirmOrgWide, {
    message: 'Organization-wide broadcasts need an extra confirmation',
    path: ['confirmOrgWide'],
  })
  .refine((v) => !v.scheduledEndAt || !v.scheduledStartAt || v.scheduledEndAt > v.scheduledStartAt, {
    message: 'End time must be after start time',
    path: ['scheduledEndAt'],
  });
export type CreateBroadcastInput = z.infer<typeof createBroadcastSchema>;

export const broadcastControlSchema = z.object({
  seekSeconds: z.number().min(0).optional(),
  volume: z.number().int().min(0).max(100).optional(),
  deviceIds: z.array(z.string().uuid()).max(10000).optional(),
});

export const deviceControlSchema = z.object({
  action: z.enum(['PLAY', 'PAUSE', 'STOP', 'SEEK', 'SET_VOLUME']),
  seekSeconds: z.number().min(0).optional(),
  volume: z.number().int().min(0).max(100).optional(),
});

// ───────────── Phase 2-4: groups, tags, playlists, schedules, team, security ─────────────

export const GROUP_KINDS = ['COUNTRY', 'CITY', 'BUILDING', 'OFFICE', 'BRANCH', 'DEPARTMENT', 'FLOOR', 'DISPLAY_TYPE', 'CUSTOM'] as const;

export const groupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(GROUP_KINDS).default('CUSTOM'),
  parentId: z.string().uuid().nullable().optional(),
  description: z.string().trim().max(500).optional(),
});
export type GroupInput = z.infer<typeof groupSchema>;

export const tagSchema = z.object({
  name: z.string().trim().min(1).max(60),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex color like #2563eb').optional(),
});

/** Bulk actions on many screens at once. */
export const bulkDevicesSchema = z.object({
  deviceIds: z.array(z.string().uuid()).min(1).max(10000),
  action: z.enum(['ADD_TO_GROUP', 'REMOVE_FROM_GROUP', 'ADD_TAG', 'REMOVE_TAG', 'DEACTIVATE', 'ACTIVATE', 'STOP', 'MUTE', 'UNMUTE']),
  groupId: z.string().uuid().optional(),
  tagId: z.string().uuid().optional(),
});
export type BulkDevicesInput = z.infer<typeof bulkDevicesSchema>;

export const playlistSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).optional(),
  loop: z.boolean().default(true),
  urls: z.array(z.string().trim().min(1).max(2048)).min(1).max(200),
});
export type PlaylistInput = z.infer<typeof playlistSchema>;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:mm');
export const scheduleSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    url: z.string().trim().min(1).max(2048).optional(),
    playlistId: z.string().uuid().optional(),
    fallbackUrl: z.string().trim().min(1).max(2048).optional(),
    timezone: z.string().trim().min(1).max(64).default('UTC'),
    recurrence: z.enum(['ONCE', 'DAILY', 'WEEKLY']).default('DAILY'),
    /** 0 = Sunday ... 6 = Saturday (WEEKLY only). */
    daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    startTime: hhmm,
    endTime: hhmm,
    priority: z.number().int().min(0).max(100).default(50),
    config: playbackConfigSchema.default({}),
    targets: targetSelectionSchema,
    contentAuthorized: z.literal(true, { message: 'You must confirm you are authorized to display this content' }),
    confirmOrgWide: z.boolean().default(false),
  })
  .refine((v) => !!v.url !== !!v.playlistId, { message: 'Choose either a video link or a playlist', path: ['url'] })
  .refine((v) => v.recurrence !== 'WEEKLY' || v.daysOfWeek.length > 0, { message: 'Pick at least one day', path: ['daysOfWeek'] })
  .refine((v) => !v.targets.allDevices || v.confirmOrgWide, { message: 'Organization-wide schedules need an extra confirmation', path: ['confirmOrgWide'] })
  .refine((v) => v.startTime !== v.endTime, { message: 'End time must differ from start time', path: ['endTime'] });
export type ScheduleInput = z.infer<typeof scheduleSchema>;

export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  roleKey: z.enum(['ORG_ADMIN', 'BROADCAST_MANAGER', 'DEVICE_MANAGER', 'ANALYST', 'VIEWER']),
});
export const acceptInviteSchema = z.object({
  token: z.string().min(20).max(200),
  name: z.string().trim().min(1).max(120).optional(),
  password: passwordSchema.optional(),
});
export const memberUpdateSchema = z.object({
  roleKey: z.enum(['ORG_ADMIN', 'BROADCAST_MANAGER', 'DEVICE_MANAGER', 'ANALYST', 'VIEWER']).optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
});

export const mfaCodeSchema = z.object({ code: z.string().trim().min(6).max(20) });
export const mfaLoginSchema = z.object({ mfaToken: z.string().min(20).max(2000), code: z.string().trim().min(6).max(20) });

export const API_KEY_SCOPES = ['devices:read', 'broadcasts:read', 'broadcasts:manage', 'broadcasts:control', 'analytics:read'] as const;
export const apiKeySchema = z.object({
  name: z.string().trim().min(1).max(120),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1),
  expiresInDays: z.number().int().min(1).max(730).optional(),
});

export const orgSettingsSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  defaultMuted: z.boolean().optional(),
  /** How long a command stays valid before players reject it as expired. */
  commandTtlSeconds: z.number().int().min(10).max(600).optional(),
});
export type OrgSettingsInput = z.infer<typeof orgSettingsSchema>;
