import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@screencast/database';
import { formatScreenCode, parseScreenCode, RT, type DeviceListQuery, type UpdateDeviceInput } from '@screencast/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { AppError, notFound } from '../common/errors';
import { AuditService } from '../audit/audit.service';
import { CommandDispatcher } from '../realtime/dispatcher.service';
import { DeviceHub } from '../realtime/device-hub.service';
import { AdminEvents } from '../realtime/admin-events.service';
import { LIVE_TARGET_STATES } from '../broadcasts/broadcasts.service';
import type { AuthContext } from '../auth/auth.types';

const deviceInclude = { liveStatus: true, primaryGroup: { select: { id: true, name: true } } } satisfies Prisma.DeviceInclude;
type DeviceRow = Prisma.DeviceGetPayload<{ include: typeof deviceInclude }>;

export function presentDevice(d: DeviceRow) {
  return { ...d, screenCode: formatScreenCode(d.seq) };
}

@Injectable()
export class DevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly dispatcher: CommandDispatcher,
    private readonly hub: DeviceHub,
    private readonly events: AdminEvents,
  ) {}

  private get db() {
    return this.prisma.client;
  }

  private where(organizationId: string, q: Partial<DeviceListQuery>): Prisma.DeviceWhereInput {
    const where: Prisma.DeviceWhereInput = { organizationId, deletedAt: null };
    where.status = q.status ?? { not: 'REVOKED' };
    if (q.search) {
      const seq = parseScreenCode(q.search);
      where.OR = [
        { name: { contains: q.search, mode: 'insensitive' } },
        { city: { contains: q.search, mode: 'insensitive' } },
        { country: { contains: q.search, mode: 'insensitive' } },
        { locationLabel: { contains: q.search, mode: 'insensitive' } },
        ...(seq !== null ? [{ seq }] : []),
      ];
    }
    if (q.country) where.country = { equals: q.country, mode: 'insensitive' };
    if (q.city) where.city = { equals: q.city, mode: 'insensitive' };
    if (q.groupId) where.groupMemberships = { some: { groupId: q.groupId } };
    if (q.tagId) where.tagAssignments = { some: { tagId: q.tagId } };
    const live: Prisma.DeviceLiveStatusWhereInput = {};
    if (q.connection) live.connection = q.connection;
    if (q.playbackState) live.playbackState = q.playbackState as never;
    if (Object.keys(live).length) where.liveStatus = live;
    return where;
  }

  /** Server-side filtering, sorting and pagination (never loads the full inventory). */
  async list(organizationId: string, q: DeviceListQuery) {
    const where = this.where(organizationId, q);
    const orderBy: Prisma.DeviceOrderByWithRelationInput =
      q.sort === 'lastHeartbeatAt' ? { liveStatus: { lastHeartbeatAt: q.order } } : { [q.sort]: q.order };
    const [items, total] = await this.db.$transaction([
      this.db.device.findMany({ where, include: deviceInclude, orderBy, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.db.device.count({ where }),
    ]);
    return { items: items.map(presentDevice), total, page: q.page, pageSize: q.pageSize };
  }

  async get(organizationId: string, id: string) {
    const d = await this.db.device.findFirst({ where: { id, organizationId, deletedAt: null }, include: { ...deviceInclude, capabilities: true } });
    if (!d) throw notFound('Screen');
    const recentEvents = await this.db.playbackEvent.findMany({ where: { deviceId: id }, orderBy: { occurredAt: 'desc' }, take: 20 });
    const currentTarget = await this.db.broadcastTarget.findFirst({
      where: { deviceId: id, state: { in: LIVE_TARGET_STATES }, broadcast: { status: { in: ['ACTIVE', 'PAUSED'] } } },
      include: { broadcast: { select: { id: true, name: true, status: true, videoSource: { select: { provider: true, title: true } } } } },
      orderBy: { broadcast: { priority: 'desc' } },
    });
    return { ...presentDevice(d), capabilities: d.capabilities, recentEvents, currentTarget };
  }

  async status(organizationId: string, id: string) {
    const s = await this.db.deviceLiveStatus.findFirst({ where: { deviceId: id, organizationId } });
    if (!s) throw notFound('Screen');
    return s;
  }

  async update(auth: AuthContext, id: string, input: UpdateDeviceInput) {
    const d = await this.db.device.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null } });
    if (!d) throw notFound('Screen');
    if (d.status === 'REVOKED') throw new AppError(HttpStatus.CONFLICT, 'DEVICE_REVOKED', 'Revoked screens cannot be edited. Pair the screen again.');
    const updated = await this.db.device.update({ where: { id }, data: input, include: deviceInclude });
    if (input.status === 'DEACTIVATED') this.hub.disconnect(id);
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'device.update', resourceType: 'device', resourceId: id, metadata: input as object });
    return presentDevice(updated);
  }

  /** Revokes the credential immediately, tells the device to forget it, and drops its socket. */
  async revoke(auth: AuthContext, id: string) {
    const d = await this.db.device.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null } });
    if (!d) throw notFound('Screen');
    await this.dispatcher.issue({ organizationId: auth.organizationId, type: 'REVOKE', scope: 'DEVICE', deviceIds: [id], payload: { reason: 'Access revoked by administrator' }, issuedById: auth.userId, ttlSeconds: 30 });
    await this.db.$transaction([
      this.db.deviceCredential.updateMany({ where: { deviceId: id, revokedAt: null }, data: { revokedAt: new Date() } }),
      this.db.device.update({ where: { id }, data: { status: 'REVOKED' } }),
      this.db.broadcastTarget.updateMany({ where: { deviceId: id, state: { in: LIVE_TARGET_STATES } }, data: { state: 'REMOVED', lastError: 'Screen access revoked' } }),
      this.db.deviceLiveStatus.update({ where: { deviceId: id }, data: { connection: 'OFFLINE', gatewayInstance: null, playbackState: 'IDLE', currentBroadcastId: null } }),
    ]);
    setTimeout(() => this.hub.disconnect(id), 500).unref();
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'device.revoke', resourceType: 'device', resourceId: id });
    this.events.emitToOrg(auth.organizationId, RT.DEVICE_STATUS, { deviceId: id, connection: 'OFFLINE', revoked: true });
    return { revoked: true };
  }

  /** Individual screen control. */
  async control(auth: AuthContext, id: string, action: 'PLAY' | 'PAUSE' | 'STOP' | 'SEEK' | 'SET_VOLUME', opts: { seekSeconds?: number; volume?: number }) {
    const d = await this.db.device.findFirst({ where: { id, organizationId: auth.organizationId, status: 'ACTIVE', deletedAt: null }, include: { liveStatus: true } });
    if (!d) throw notFound('Screen');
    if (d.liveStatus?.connection !== 'ONLINE') throw new AppError(HttpStatus.CONFLICT, 'DEVICE_OFFLINE', 'This screen is offline. Commands are not queued; try again when it reconnects.');
    if (action === 'SEEK' && opts.seekSeconds === undefined) throw new AppError(HttpStatus.BAD_REQUEST, 'SEEK_REQUIRED', 'Provide seekSeconds.');
    if (action === 'SET_VOLUME' && opts.volume === undefined) throw new AppError(HttpStatus.BAD_REQUEST, 'VOLUME_REQUIRED', 'Provide volume.');
    const broadcastId = d.liveStatus.currentBroadcastId ?? undefined;
    const res = await this.dispatcher.issue({ organizationId: auth.organizationId, type: action, scope: 'DEVICE', broadcastId, deviceIds: [id], payload: { seekSeconds: opts.seekSeconds, volume: opts.volume, reason: 'Individual screen control' }, issuedById: auth.userId });
    if (action === 'STOP' && broadcastId) {
      await this.db.broadcastTarget.updateMany({ where: { broadcastId, deviceId: id, state: { in: LIVE_TARGET_STATES } }, data: { state: 'STOPPED', completedAt: new Date(), lastError: 'Stopped on this screen by administrator' } });
    }
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: `device.${action.toLowerCase()}`, resourceType: 'device', resourceId: id, metadata: opts });
    return { commandId: res.commandId, sent: res.sent };
  }

  /** CSV export of permitted metadata (no credentials, no secrets). */
  async exportCsv(organizationId: string, q: Partial<DeviceListQuery>) {
    const rows = await this.db.device.findMany({ where: this.where(organizationId, q), include: deviceInclude, orderBy: { seq: 'asc' }, take: 100_000 });
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // CSV formula-injection guard
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const header = ['screen_id', 'name', 'status', 'country', 'city', 'location', 'connection', 'playback_state', 'last_heartbeat_at', 'player_version', 'resolution', 'orientation', 'registered_at'];
    const lines = rows.map((d) =>
      [formatScreenCode(d.seq), d.name, d.status, d.country, d.city, d.locationLabel, d.liveStatus?.connection, d.liveStatus?.playbackState, d.liveStatus?.lastHeartbeatAt, d.playerVersion, d.resolution, d.orientation, d.createdAt].map(esc).join(','),
    );
    return [header.join(','), ...lines].join('\n');
  }

  async locations(organizationId: string) {
    const rows = await this.db.device.groupBy({ by: ['country', 'city'], where: { organizationId, deletedAt: null, status: 'ACTIVE' }, _count: { _all: true } });
    return rows.map((r) => ({ country: r.country, city: r.city, count: r._count._all }));
  }
}
