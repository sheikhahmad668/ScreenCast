import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { Prisma, TargetState } from '@screencast/database';
import { RT, type CommandPayload, type CommandType, type CreateBroadcastInput, type Media, type PlaybackConfig } from '@screencast/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { AppError, notFound } from '../common/errors';
import { CommandDispatcher } from '../realtime/dispatcher.service';
import { AdminEvents } from '../realtime/admin-events.service';
import { VideosService } from '../videos/videos.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AuthContext } from '../auth/auth.types';
import { chunks } from '../common/batch';

/** Target states in which a device is still expected to follow the broadcast. */
export const LIVE_TARGET_STATES: TargetState[] = ['PENDING', 'OFFLINE', 'DELIVERED', 'PLAYING', 'PAUSED', 'BUFFERING'];
const TERMINAL_TARGET_STATES: TargetState[] = ['COMPLETED', 'FAILED', 'UNSUPPORTED', 'STOPPED', 'REMOVED'];

type Actor = Pick<AuthContext, 'userId' | 'email'> | null;

@Injectable()
export class BroadcastsService {
  private readonly log = new Logger('Broadcasts');
  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: CommandDispatcher,
    private readonly events: AdminEvents,
    private readonly videos: VideosService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.prisma.client;
  }

  /** Server-side target resolution. Only ACTIVE devices of the caller's organization are ever selected. */
  async resolveTargets(organizationId: string, sel: CreateBroadcastInput['targets']) {
    const where: Prisma.DeviceWhereInput = { organizationId, status: 'ACTIVE', deletedAt: null };
    const groupIds = sel.groupIds ?? [];
    const tagIds = sel.tagIds ?? [];
    if (!sel.allDevices) {
      if (!sel.deviceIds.length && !groupIds.length && !tagIds.length && !sel.country && !sel.city) return [];
      // Explicit screens, group members (incl. sub-groups) and tagged screens are combined (union).
      const anyOf: Prisma.DeviceWhereInput[] = [];
      if (sel.deviceIds.length) anyOf.push({ id: { in: sel.deviceIds } });
      if (groupIds.length) {
        const all = await this.db.$queryRaw<{ id: string }[]>`
          WITH RECURSIVE tree AS (
            SELECT id FROM device_groups WHERE id = ANY(${groupIds}::uuid[]) AND organization_id = ${organizationId}::uuid AND deleted_at IS NULL
            UNION SELECT c.id FROM device_groups c JOIN tree t ON c.parent_id = t.id WHERE c.deleted_at IS NULL
          ) SELECT id FROM tree`;
        anyOf.push({ groupMemberships: { some: { groupId: { in: all.map((g) => g.id) } } } });
      }
      if (tagIds.length) anyOf.push({ tagAssignments: { some: { tagId: { in: tagIds }, tag: { organizationId } } } });
      if (anyOf.length) where.OR = anyOf;
    }
    if (sel.country) where.country = { equals: sel.country, mode: 'insensitive' };
    if (sel.city) where.city = { equals: sel.city, mode: 'insensitive' };
    if (sel.onlineOnly) where.liveStatus = { connection: 'ONLINE' };
    const rows = await this.db.device.findMany({ where, select: { id: true } });
    return rows.map((r) => r.id);
  }

  async preview(organizationId: string, sel: CreateBroadcastInput['targets']) {
    const ids = await this.resolveTargets(organizationId, sel);
    const online = ids.length
      ? (await this.db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM device_status WHERE connection = 'ONLINE' AND device_id = ANY(${ids}::uuid[])`)[0].n
      : 0;
    return { eligible: ids.length, online, offline: ids.length - online, unsupported: 0 };
  }

  /**
   * The content of a broadcast: one validated video, or a playlist (its first item is the
   * broadcast's primary source), plus optional fallback content. Every item is validated against
   * the provider rules before anything is sent to a screen.
   */
  private async resolveContent(organizationId: string, userId: string | null, input: { url?: string; playlistId?: string; fallbackUrl?: string }) {
    let source;
    let playlistId: string | null = null;
    const all = [];
    if (input.playlistId) {
      const pl = await this.db.playlist.findFirst({ where: { id: input.playlistId, organizationId, deletedAt: null }, include: { items: { orderBy: { position: 'asc' }, include: { videoSource: true } } } });
      if (!pl || !pl.items.length) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'PLAYLIST_EMPTY', 'Choose a playlist that has at least one video.');
      source = pl.items[0].videoSource;
      playlistId = pl.id;
      all.push(...pl.items.map((i) => i.videoSource));
    } else {
      source = (await this.videos.createFromUrl(organizationId, userId as string, input.url!)).source;
      all.push(source);
    }
    let fallbackId: string | null = null;
    if (input.fallbackUrl) {
      const fb = (await this.videos.createFromUrl(organizationId, userId as string, input.fallbackUrl)).source;
      fallbackId = fb.id;
      all.push(fb);
    }
    return { source, playlistId, fallbackId, all };
  }

  /** LOAD payload for a broadcast: media, playlist (if any), fallback (if any) and config. */
  async loadPayload(b: { videoSourceId: string; playlistId: string | null; fallbackVideoSourceId: string | null; config: unknown; status: string }, extra: { reason?: string } = {}) {
    const primary = await this.db.videoSource.findUniqueOrThrow({ where: { id: b.videoSourceId } });
    const payload: CommandPayload = { media: this.media(primary), config: b.config as PlaybackConfig, startPaused: b.status === 'PAUSED', ...extra };
    if (b.playlistId) {
      const items = await this.db.playlistItem.findMany({ where: { playlistId: b.playlistId }, orderBy: { position: 'asc' }, include: { videoSource: true }, take: 200 });
      const pl = await this.db.playlist.findUnique({ where: { id: b.playlistId }, select: { loop: true } });
      if (items.length) {
        payload.playlist = items.map((i) => this.media(i.videoSource));
        payload.media = payload.playlist[0];
        payload.config = { ...(payload.config ?? {}), loop: pl?.loop ?? true };
      }
    }
    if (b.fallbackVideoSourceId) {
      const fb = await this.db.videoSource.findUnique({ where: { id: b.fallbackVideoSourceId } });
      if (fb) payload.fallback = this.media(fb);
    }
    return payload;
  }

  async create(auth: { organizationId: string; userId: string | null; email: string }, input: CreateBroadcastInput & { originScheduleId?: string }) {
    const settings = await this.db.organizationSetting.findUnique({ where: { organizationId: auth.organizationId } });
    const content = await this.resolveContent(auth.organizationId, auth.userId, input);
    const source = content.source;
    for (const s of content.all) {
      if (settings && !settings.allowedProviders.includes(s.provider)) {
        throw new AppError(HttpStatus.FORBIDDEN, 'PROVIDER_NOT_ALLOWED', `Your organization does not allow ${s.provider} broadcasts.`);
      }
    }
    const deviceIds = await this.resolveTargets(auth.organizationId, input.targets);
    if (input.targets.deviceIds.length && !input.targets.allDevices) {
      const unknown = input.targets.deviceIds.length - deviceIds.length;
      if (unknown > 0 && !input.targets.onlineOnly && !input.targets.country && !input.targets.city) {
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_TARGETS', `${unknown} selected screen(s) are not active screens in your organization.`);
      }
    }
    if (!deviceIds.length) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'NO_TARGETS', 'No eligible screens match your selection.');

    const scheduled = !input.startImmediately;
    if (scheduled && !input.scheduledStartAt) throw new AppError(HttpStatus.BAD_REQUEST, 'START_REQUIRED', 'Choose a start time for a scheduled broadcast.');
    if (scheduled && new Date(input.scheduledStartAt!) < new Date(Date.now() - 60_000)) {
      throw new AppError(HttpStatus.BAD_REQUEST, 'START_IN_PAST', 'The scheduled start time is in the past.');
    }
    const config: PlaybackConfig = { muted: settings?.defaultMuted ?? true, ...input.config };

    const broadcast = await this.db.$transaction(async (tx) => {
      const b = await tx.broadcast.create({
        data: {
          organizationId: auth.organizationId,
          name: input.name,
          description: input.description,
          videoSourceId: source.id,
          playlistId: content.playlistId,
          fallbackVideoSourceId: content.fallbackId,
          originScheduleId: input.originScheduleId ?? null,
          status: scheduled ? 'SCHEDULED' : 'DRAFT',
          priority: input.priority,
          config: config as object,
          isOrgWide: input.targets.allDevices,
          scheduledStartAt: scheduled ? new Date(input.scheduledStartAt!) : null,
          scheduledEndAt: input.scheduledEndAt ? new Date(input.scheduledEndAt) : null,
          createdById: auth.userId,
        },
      });
      // One set-based insert regardless of fleet size (a single array parameter).
      await tx.$executeRaw`
        INSERT INTO broadcast_targets (id, broadcast_id, device_id, organization_id, updated_at)
        SELECT gen_random_uuid(), ${b.id}::uuid, d, ${auth.organizationId}::uuid, now() FROM unnest(${deviceIds}::uuid[]) AS d`;
      return b;
    }, { timeout: 60_000 });
    await this.audit.record({ organizationId: auth.organizationId, actorType: auth.userId ? 'USER' : 'SYSTEM', actorId: auth.userId, actorLabel: auth.email, action: 'broadcast.create', resourceType: 'broadcast', resourceId: broadcast.id, metadata: { targets: deviceIds.length, provider: source.provider, videoId: source.providerVideoId, orgWide: input.targets.allDevices, contentAuthorized: true } });
    if (!scheduled) await this.start(auth.organizationId, broadcast.id, auth.userId ? { userId: auth.userId, email: auth.email } : null);
    return this.get(auth.organizationId, broadcast.id);
  }

  private media(source: { provider: string; providerVideoId: string; canonicalUrl: string; title: string | null; isLive: boolean }): Media {
    return { provider: source.provider as Media['provider'], videoId: source.providerVideoId, url: source.canonicalUrl, title: source.title ?? undefined, isLive: source.isLive };
  }

  /** Starts a DRAFT/SCHEDULED broadcast: resolves priority conflicts then sends LOAD to online targets. */
  async start(organizationId: string, id: string, actor: Actor) {
    const b = await this.db.broadcast.findFirst({ where: { id, organizationId }, include: { videoSource: true } });
    if (!b) throw notFound('Broadcast');
    if (b.scheduledEndAt && b.scheduledEndAt <= new Date()) {
      await this.db.broadcast.update({ where: { id }, data: { status: 'CANCELLED', endReason: 'End time already passed', endedAt: new Date() } });
      throw new AppError(HttpStatus.CONFLICT, 'BROADCAST_EXPIRED', 'This broadcast has passed its end time and will not start.');
    }
    const claimed = await this.db.broadcast.updateMany({ where: { id, status: { in: ['DRAFT', 'SCHEDULED'] } }, data: { status: 'ACTIVE', startedAt: new Date() } });
    if (claimed.count !== 1) throw new AppError(HttpStatus.CONFLICT, 'INVALID_STATE', `Broadcast is ${b.status.toLowerCase()} and cannot be started.`);

    const targets = await this.db.broadcastTarget.findMany({ where: { broadcastId: id, state: { in: LIVE_TARGET_STATES } }, select: { deviceId: true } });
    const deviceIds = targets.map((t) => t.deviceId);

    // Conflict handling: higher priority wins; equal/lower priority running broadcasts are pre-empted.
    const competing = (
      await this.db.$queryRaw<{ id: string; device_id: string; priority: number }[]>`
        SELECT o.id, o.device_id, ob.priority FROM broadcast_targets o
        JOIN broadcasts ob ON ob.id = o.broadcast_id AND ob.status IN ('ACTIVE', 'PAUSED')
        WHERE o.device_id = ANY(${deviceIds}::uuid[]) AND o.broadcast_id <> ${id}::uuid
          AND o.state::text = ANY(${LIVE_TARGET_STATES}::text[])`
    ).map((r) => ({ id: r.id, deviceId: r.device_id, broadcast: { priority: r.priority } }));
    const blocked = new Set<string>();
    const preemptIds: string[] = [];
    for (const c of competing) {
      if (c.broadcast.priority > b.priority) blocked.add(c.deviceId);
      else preemptIds.push(c.id);
    }
    for (const part of chunks(preemptIds)) {
      await this.db.broadcastTarget.updateMany({ where: { id: { in: part } }, data: { state: 'REMOVED', lastErrorCode: 'PREEMPTED', lastError: `Replaced by broadcast "${b.name}"` } });
    }
    for (const part of chunks([...blocked])) {
      await this.db.broadcastTarget.updateMany({ where: { broadcastId: id, deviceId: { in: part } }, data: { state: 'FAILED', lastErrorCode: 'BUSY_HIGHER_PRIORITY', lastError: 'Screen is showing a higher-priority broadcast' } });
    }
    const sendTo = deviceIds.filter((d) => !blocked.has(d));
    const res = await this.dispatcher.issue({
      organizationId,
      type: 'LOAD',
      scope: 'BROADCAST',
      broadcastId: id,
      deviceIds: sendTo,
      payload: await this.loadPayload(b),
      issuedById: actor?.userId,
    });
    const offline = sendTo.filter((d) => !res.onlineIds.has(d));
    if (offline.length) {
      await this.db.$executeRaw`UPDATE broadcast_targets SET state = 'OFFLINE', updated_at = now() WHERE broadcast_id = ${id}::uuid AND state = 'PENDING' AND device_id = ANY(${offline}::uuid[])`;
    }
    if (res.onlineIds.size) {
      await this.db.$executeRaw`UPDATE broadcast_targets SET last_command_id = ${res.commandId}::uuid, updated_at = now() WHERE broadcast_id = ${id}::uuid AND device_id = ANY(${[...res.onlineIds]}::uuid[])`;
    }
    if (actor) await this.audit.record({ organizationId, actorType: 'USER', actorId: actor.userId, actorLabel: actor.email, action: 'broadcast.start', resourceType: 'broadcast', resourceId: id, metadata: { sent: res.sent, offline: offline.length, blocked: blocked.size, preempted: preemptIds.length } });
    else await this.audit.record({ organizationId, actorType: 'SYSTEM', action: 'broadcast.start', resourceType: 'broadcast', resourceId: id, metadata: { sent: res.sent, scheduled: true } });
    await this.notifications.notifyOrg(organizationId, { type: 'broadcast.started', severity: 'INFO', title: `Broadcast started: ${b.name}`, body: `Instruction sent to ${res.sent} online screen(s); ${offline.length} offline.`, data: { broadcastId: id } });
    this.events.emitToOrg(organizationId, RT.BROADCAST_UPDATE, { broadcastId: id, status: 'ACTIVE' });
    return { sent: res.sent, offline: offline.length, blocked: blocked.size };
  }

  /** Sends a control command (PLAY/PAUSE/SEEK/SET_VOLUME) to every live target of a broadcast, or a subset. */
  async control(organizationId: string, id: string, type: CommandType, actor: Actor, opts: { seekSeconds?: number; volume?: number; deviceIds?: string[] } = {}) {
    const b = await this.db.broadcast.findFirst({ where: { id, organizationId } });
    if (!b) throw notFound('Broadcast');
    if (!['ACTIVE', 'PAUSED'].includes(b.status)) throw new AppError(HttpStatus.CONFLICT, 'INVALID_STATE', `Broadcast is ${b.status.toLowerCase()}; controls are unavailable.`);
    const caps = (await this.db.videoSource.findUnique({ where: { id: b.videoSourceId } }))?.capabilities as Record<string, boolean> | undefined;
    const capKey = { PLAY: 'play', PAUSE: 'pause', SEEK: 'seek', SET_VOLUME: 'volume' }[type as 'PLAY'];
    if (capKey && caps && caps[capKey] === false) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'UNSUPPORTED_CAPABILITY', `This video provider does not support ${capKey} control.`);
    const where: Prisma.BroadcastTargetWhereInput = { broadcastId: id, state: { in: LIVE_TARGET_STATES } };
    if (opts.deviceIds?.length) where.deviceId = { in: opts.deviceIds };
    const targets = await this.db.broadcastTarget.findMany({ where, select: { deviceId: true } });
    const res = await this.dispatcher.issue({
      organizationId,
      type,
      scope: opts.deviceIds?.length === 1 ? 'DEVICE' : 'BROADCAST',
      broadcastId: id,
      deviceIds: targets.map((t) => t.deviceId),
      payload: { seekSeconds: opts.seekSeconds, volume: opts.volume },
      issuedById: actor?.userId,
    });
    if (!opts.deviceIds?.length) {
      if (type === 'PAUSE') await this.db.broadcast.update({ where: { id }, data: { status: 'PAUSED' } });
      if (type === 'PLAY') await this.db.broadcast.update({ where: { id }, data: { status: 'ACTIVE' } });
    }
    await this.audit.record({ organizationId, actorType: actor ? 'USER' : 'SYSTEM', actorId: actor?.userId, actorLabel: actor?.email, action: `broadcast.${type.toLowerCase()}`, resourceType: 'broadcast', resourceId: id, metadata: { sent: res.sent, recipients: res.recipients, ...opts } });
    this.events.emitToOrg(organizationId, RT.BROADCAST_UPDATE, { broadcastId: id });
    return { commandId: res.commandId, sent: res.sent, recipients: res.recipients };
  }

  /** Stops a broadcast everywhere. status: STOPPED (manual) or COMPLETED (scheduled end). */
  async stop(organizationId: string, id: string, actor: Actor, opts: { reason?: string; finalStatus?: 'STOPPED' | 'COMPLETED'; emergency?: boolean } = {}) {
    const b = await this.db.broadcast.findFirst({ where: { id, organizationId } });
    if (!b) throw notFound('Broadcast');
    if (!['ACTIVE', 'PAUSED', 'SCHEDULED', 'DRAFT'].includes(b.status)) throw new AppError(HttpStatus.CONFLICT, 'INVALID_STATE', `Broadcast is already ${b.status.toLowerCase()}.`);
    const targets = await this.db.broadcastTarget.findMany({ where: { broadcastId: id, state: { in: LIVE_TARGET_STATES } }, select: { deviceId: true } });
    const finalStatus = b.status === 'SCHEDULED' || b.status === 'DRAFT' ? 'CANCELLED' : (opts.finalStatus ?? 'STOPPED');
    await this.db.broadcast.update({ where: { id }, data: { status: finalStatus, endedAt: new Date(), endReason: opts.reason ?? (actor ? `Stopped by ${actor.email}` : 'Stopped') } });
    let sent = 0;
    if (targets.length && (b.status === 'ACTIVE' || b.status === 'PAUSED')) {
      const res = await this.dispatcher.issue({ organizationId, type: opts.emergency ? 'EMERGENCY_STOP' : 'STOP', scope: 'BROADCAST', broadcastId: id, deviceIds: targets.map((t) => t.deviceId), payload: { reason: opts.reason }, issuedById: actor?.userId });
      sent = res.sent;
    }
    await this.db.broadcastTarget.updateMany({ where: { broadcastId: id, state: { in: LIVE_TARGET_STATES } }, data: { state: finalStatus === 'COMPLETED' ? 'COMPLETED' : 'STOPPED', completedAt: new Date() } });
    await this.audit.record({ organizationId, actorType: actor ? 'USER' : 'SYSTEM', actorId: actor?.userId, actorLabel: actor?.email, action: opts.emergency ? 'broadcast.emergency_stop' : 'broadcast.stop', resourceType: 'broadcast', resourceId: id, metadata: { sent, finalStatus, reason: opts.reason ?? null } });
    this.events.emitToOrg(organizationId, RT.BROADCAST_UPDATE, { broadcastId: id, status: finalStatus });
    return { status: finalStatus, sent };
  }

  /** Emergency stop: ends every running broadcast and blanks every online screen in the organization. */
  async emergencyStop(auth: AuthContext) {
    const running = await this.db.broadcast.findMany({ where: { organizationId: auth.organizationId, status: { in: ['ACTIVE', 'PAUSED'] } }, select: { id: true } });
    for (const r of running) await this.stop(auth.organizationId, r.id, auth, { reason: 'Emergency stop', emergency: true });
    const devices = await this.db.device.findMany({ where: { organizationId: auth.organizationId, status: 'ACTIVE' }, select: { id: true } });
    const res = await this.dispatcher.issue({ organizationId: auth.organizationId, type: 'EMERGENCY_STOP', scope: 'ORGANIZATION', deviceIds: devices.map((d) => d.id), payload: { reason: 'Emergency stop' }, issuedById: auth.userId });
    await this.notifications.notifyOrg(auth.organizationId, { type: 'security.emergency_stop', severity: 'WARNING', title: 'Emergency stop executed', body: `${running.length} broadcast(s) ended by ${auth.email}.` });
    return { broadcastsStopped: running.length, screensSignalled: res.sent };
  }

  async removeTargets(organizationId: string, id: string, deviceIds: string[], actor: Actor) {
    const b = await this.db.broadcast.findFirst({ where: { id, organizationId } });
    if (!b) throw notFound('Broadcast');
    const targets = [];
    for (const part of chunks(deviceIds)) targets.push(...(await this.db.broadcastTarget.findMany({ where: { broadcastId: id, deviceId: { in: part }, state: { in: LIVE_TARGET_STATES } }, select: { deviceId: true } })));
    if (targets.length && ['ACTIVE', 'PAUSED'].includes(b.status)) {
      await this.dispatcher.issue({ organizationId, type: 'STOP', scope: 'BROADCAST', broadcastId: id, deviceIds: targets.map((t) => t.deviceId), payload: { reason: 'Removed from broadcast' }, issuedById: actor?.userId });
    }
    for (const part of chunks(targets.map((t) => t.deviceId))) await this.db.broadcastTarget.updateMany({ where: { broadcastId: id, deviceId: { in: part } }, data: { state: 'REMOVED', lastError: 'Removed by administrator' } });
    await this.audit.record({ organizationId, actorType: 'USER', actorId: actor?.userId, actorLabel: actor?.email, action: 'broadcast.targets_removed', resourceType: 'broadcast', resourceId: id, metadata: { count: targets.length } });
    await this.checkCompletion(id);
    return { removed: targets.length };
  }

  async addTargets(organizationId: string, id: string, deviceIds: string[], actor: Actor) {
    const b = await this.db.broadcast.findFirst({ where: { id, organizationId }, include: { videoSource: true } });
    if (!b) throw notFound('Broadcast');
    if (!['ACTIVE', 'PAUSED', 'SCHEDULED', 'DRAFT'].includes(b.status)) throw new AppError(HttpStatus.CONFLICT, 'INVALID_STATE', 'Screens can only be added to a broadcast that has not ended.');
    const eligible = await this.resolveTargets(organizationId, { deviceIds, allDevices: false, onlineOnly: false, groupIds: [], tagIds: [] });
    for (const part of chunks(eligible)) {
      await this.db.broadcastTarget.updateMany({ where: { broadcastId: id, deviceId: { in: part } }, data: { state: 'PENDING', lastError: null, lastErrorCode: null } });
      await this.db.broadcastTarget.createMany({ data: part.map((deviceId) => ({ broadcastId: id, deviceId, organizationId })), skipDuplicates: true });
    }
    if (eligible.length && ['ACTIVE', 'PAUSED'].includes(b.status)) {
      const res = await this.dispatcher.issue({ organizationId, type: 'LOAD', scope: 'BROADCAST', broadcastId: id, deviceIds: eligible, payload: await this.loadPayload(b), issuedById: actor?.userId });
      const offline = eligible.filter((d) => !res.onlineIds.has(d));
      for (const part of chunks(offline)) await this.db.broadcastTarget.updateMany({ where: { broadcastId: id, deviceId: { in: part } }, data: { state: 'OFFLINE' } });
    }
    await this.audit.record({ organizationId, actorType: 'USER', actorId: actor?.userId, actorLabel: actor?.email, action: 'broadcast.targets_added', resourceType: 'broadcast', resourceId: id, metadata: { requested: deviceIds.length, added: eligible.length } });
    return { added: eligible.length, rejected: deviceIds.length - eligible.length };
  }

  /**
   * Called when a device (re)connects. Sends a FRESH command for the device's current valid
   * assignment. Expired or ended broadcasts are never replayed.
   */
  async syncDevice(deviceId: string, organizationId: string) {
    const now = new Date();
    const target = await this.db.broadcastTarget.findFirst({
      where: {
        deviceId,
        organizationId,
        state: { in: LIVE_TARGET_STATES },
        broadcast: { status: { in: ['ACTIVE', 'PAUSED'] }, OR: [{ scheduledEndAt: null }, { scheduledEndAt: { gt: now } }] },
      },
      include: { broadcast: { include: { videoSource: true } } },
      orderBy: [{ broadcast: { priority: 'desc' } }, { broadcast: { startedAt: 'desc' } }],
    });
    if (!target) return null;
    const b = target.broadcast;
    const res = await this.dispatcher.issue({
      organizationId,
      type: 'LOAD',
      scope: 'DEVICE',
      broadcastId: b.id,
      deviceIds: [deviceId],
      payload: await this.loadPayload(b, { reason: 'reconnect_sync' }),
    });
    await this.db.broadcastTarget.update({ where: { id: target.id }, data: { lastCommandId: res.commandId, ...(target.state === 'OFFLINE' ? { state: 'PENDING' } : {}) } });
    return b.id;
  }

  /**
   * Batched reconnect sync: one query for all screens that just connected, then one LOAD command
   * per broadcast (each envelope is still addressed to a single screen).
   */
  async syncDevices(devices: { id: string; organizationId: string }[]) {
    if (!devices.length) return;
    const orgOf = new Map(devices.map((d) => [d.id, d.organizationId]));
    const now = new Date();
    const rows = await this.db.broadcastTarget.findMany({
      where: {
        deviceId: { in: [...orgOf.keys()] },
        state: { in: LIVE_TARGET_STATES },
        broadcast: { status: { in: ['ACTIVE', 'PAUSED'] }, OR: [{ scheduledEndAt: null }, { scheduledEndAt: { gt: now } }] },
      },
      select: { id: true, deviceId: true, organizationId: true, state: true, broadcastId: true, broadcast: { select: { priority: true, startedAt: true } } },
    });
    // Highest priority, then most recently started, wins for each screen.
    const best = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      if (orgOf.get(r.deviceId) !== r.organizationId) continue;
      const cur = best.get(r.deviceId);
      const better = !cur || r.broadcast.priority > cur.broadcast.priority || (r.broadcast.priority === cur.broadcast.priority && (r.broadcast.startedAt?.getTime() ?? 0) > (cur.broadcast.startedAt?.getTime() ?? 0));
      if (better) best.set(r.deviceId, r);
    }
    const byBroadcast = new Map<string, string[]>();
    for (const r of best.values()) byBroadcast.set(r.broadcastId, [...(byBroadcast.get(r.broadcastId) ?? []), r.deviceId]);
    for (const [bid, deviceIds] of byBroadcast) {
      const b = await this.db.broadcast.findUnique({ where: { id: bid }, include: { videoSource: true } });
      if (!b) continue;
      const res = await this.dispatcher.issue({
        organizationId: b.organizationId,
        type: 'LOAD',
        scope: deviceIds.length === 1 ? 'DEVICE' : 'BROADCAST',
        broadcastId: bid,
        deviceIds,
        payload: await this.loadPayload(b, { reason: 'reconnect_sync' }),
      });
      await this.db.broadcastTarget.updateMany({ where: { broadcastId: bid, deviceId: { in: deviceIds } }, data: { lastCommandId: res.commandId } });
      await this.db.broadcastTarget.updateMany({ where: { broadcastId: bid, deviceId: { in: deviceIds }, state: 'OFFLINE' }, data: { state: 'PENDING' } });
    }
  }

  /** True if the device is (still) allowed to show this broadcast. */
  async isAssignmentValid(deviceId: string, broadcastId: string) {
    const t = await this.db.broadcastTarget.findFirst({
      where: { deviceId, broadcastId, state: { in: LIVE_TARGET_STATES }, broadcast: { status: { in: ['ACTIVE', 'PAUSED'] }, OR: [{ scheduledEndAt: null }, { scheduledEndAt: { gt: new Date() } }] } },
      select: { id: true },
    });
    return !!t;
  }

  /** Marks a broadcast COMPLETED/FAILED once no target can make further progress. */
  async checkCompletion(broadcastId: string) {
    const b = await this.db.broadcast.findUnique({ where: { id: broadcastId } });
    if (!b || b.status !== 'ACTIVE') return;
    const live = await this.db.broadcastTarget.count({ where: { broadcastId, state: { in: LIVE_TARGET_STATES } } });
    if (live > 0) return;
    const ok = await this.db.broadcastTarget.count({ where: { broadcastId, state: 'COMPLETED' } });
    const status = ok > 0 ? 'COMPLETED' : 'FAILED';
    const r = await this.db.broadcast.updateMany({ where: { id: broadcastId, status: 'ACTIVE' }, data: { status, endedAt: new Date(), endReason: ok > 0 ? 'All screens finished playback' : 'No screen could play this broadcast' } });
    if (!r.count) return;
    await this.notifications.notifyOrg(b.organizationId, {
      type: status === 'COMPLETED' ? 'broadcast.completed' : 'broadcast.failed',
      severity: status === 'COMPLETED' ? 'SUCCESS' : 'ERROR',
      title: `Broadcast ${status === 'COMPLETED' ? 'completed' : 'failed'}: ${b.name}`,
      data: { broadcastId },
    });
    this.events.emitToOrg(b.organizationId, RT.BROADCAST_UPDATE, { broadcastId, status });
  }

  async list(organizationId: string, page: number, pageSize: number, status?: string) {
    const where: Prisma.BroadcastWhereInput = { organizationId };
    if (status === 'live') where.status = { in: ['ACTIVE', 'PAUSED'] };
    else if (status) where.status = status as never;
    const [items, total] = await this.db.$transaction([
      this.db.broadcast.findMany({ where, include: { videoSource: { select: { provider: true, title: true, thumbnailUrl: true, canonicalUrl: true } }, _count: { select: { targets: true } } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.db.broadcast.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async get(organizationId: string, id: string) {
    const b = await this.db.broadcast.findFirst({ where: { id, organizationId }, include: { videoSource: true } });
    if (!b) throw notFound('Broadcast');
    return { ...b, summary: await this.summary(id) };
  }

  /** Delivery + playback counts derived only from device acknowledgements and state reports. */
  async summary(broadcastId: string) {
    const groups = await this.db.broadcastTarget.groupBy({ by: ['state'], where: { broadcastId }, _count: { _all: true } });
    const byState = Object.fromEntries(groups.map((g) => [g.state, g._count._all])) as Record<string, number>;
    const total = groups.reduce((s, g) => s + g._count._all, 0);
    const [delivered, confirmed] = await Promise.all([
      this.db.broadcastTarget.count({ where: { broadcastId, deliveredAt: { not: null } } }),
      this.db.broadcastTarget.count({ where: { broadcastId, playbackConfirmedAt: { not: null } } }),
    ]);
    return {
      total,
      delivered,
      confirmedPlayback: confirmed,
      pending: byState.PENDING ?? 0,
      offline: byState.OFFLINE ?? 0,
      playing: byState.PLAYING ?? 0,
      paused: byState.PAUSED ?? 0,
      buffering: byState.BUFFERING ?? 0,
      failed: byState.FAILED ?? 0,
      unsupported: byState.UNSUPPORTED ?? 0,
      completed: byState.COMPLETED ?? 0,
      stopped: byState.STOPPED ?? 0,
      removed: byState.REMOVED ?? 0,
      byState,
    };
  }

  async targets(organizationId: string, id: string, page: number, pageSize: number, state?: string) {
    const b = await this.db.broadcast.findFirst({ where: { id, organizationId }, select: { id: true } });
    if (!b) throw notFound('Broadcast');
    const where: Prisma.BroadcastTargetWhereInput = { broadcastId: id };
    if (state) where.state = state as never;
    const [items, total] = await this.db.$transaction([
      this.db.broadcastTarget.findMany({ where, include: { device: { select: { id: true, seq: true, name: true, country: true, city: true, liveStatus: true } } }, orderBy: { device: { seq: 'asc' } }, skip: (page - 1) * pageSize, take: pageSize }),
      this.db.broadcastTarget.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  static readonly TERMINAL = TERMINAL_TARGET_STATES;
}
