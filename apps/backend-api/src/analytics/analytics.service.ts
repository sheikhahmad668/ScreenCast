import { Injectable } from '@nestjs/common';
import { formatScreenCode } from '@screencast/shared-types';
import { PrismaService } from '../prisma/prisma.service';

/** Every number here is computed from stored application data. Nothing is estimated or simulated. */
@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(organizationId: string) {
    const db = this.prisma.client;
    const since24h = new Date(Date.now() - 24 * 3600_000);
    const since7d = new Date(Date.now() - 7 * 24 * 3600_000);
    const activeDevice = { organizationId, status: 'ACTIVE' as const, deletedAt: null };

    const [total, online, byPlayback, broadcastsByStatus, groups, recentBroadcasts, recentDevices, recentActivity, targets7d, confirmed7d, delivered7d, ackLatency, trendRows] = await Promise.all([
      db.device.count({ where: activeDevice }),
      db.deviceLiveStatus.count({ where: { organizationId, connection: 'ONLINE', device: activeDevice } }),
      db.deviceLiveStatus.groupBy({ by: ['playbackState'], where: { organizationId, connection: 'ONLINE', device: activeDevice }, _count: { _all: true } }),
      db.broadcast.groupBy({ by: ['status'], where: { organizationId }, _count: { _all: true } }),
      db.deviceGroup.count({ where: { organizationId, deletedAt: null } }),
      db.broadcast.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, take: 6, include: { videoSource: { select: { provider: true, title: true, thumbnailUrl: true } }, _count: { select: { targets: true } } } }),
      db.device.findMany({ where: { organizationId, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 6, include: { liveStatus: true } }),
      db.auditLog.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, take: 10 }),
      db.broadcastTarget.count({ where: { organizationId, createdAt: { gte: since7d }, broadcast: { status: { notIn: ['DRAFT', 'SCHEDULED', 'CANCELLED'] } } } }),
      db.broadcastTarget.count({ where: { organizationId, createdAt: { gte: since7d }, playbackConfirmedAt: { not: null } } }),
      db.broadcastTarget.count({ where: { organizationId, createdAt: { gte: since7d }, deliveredAt: { not: null } } }),
      db.commandAcknowledgement.aggregate({ where: { organizationId, status: 'RECEIVED', receivedAt: { gte: since24h } }, _avg: { latencyMs: true }, _count: { _all: true } }),
      // Distinct devices reporting health per hour (≈ devices online that hour), from real heartbeats.
      db.$queryRaw<Array<{ hour: Date; devices: bigint }>>`
        SELECT date_trunc('hour', created_at) AS hour, COUNT(DISTINCT device_id) AS devices
        FROM device_health_reports
        WHERE organization_id = ${organizationId}::uuid AND created_at >= ${since24h}
        GROUP BY 1 ORDER BY 1`,
    ]);

    const playback = Object.fromEntries(byPlayback.map((r) => [r.playbackState, r._count._all])) as Record<string, number>;
    const bStatus = Object.fromEntries(broadcastsByStatus.map((r) => [r.status, r._count._all])) as Record<string, number>;
    return {
      generatedAt: new Date(),
      screens: {
        total,
        online,
        offline: total - online,
        playing: playback.PLAYING ?? 0,
        paused: playback.PAUSED ?? 0,
        buffering: playback.BUFFERING ?? 0,
        ready: (playback.READY ?? 0) + (playback.IDLE ?? 0) + (playback.LOADING ?? 0) + (playback.ENDED ?? 0),
        error: playback.ERROR ?? 0,
      },
      broadcasts: {
        active: (bStatus.ACTIVE ?? 0) + (bStatus.PAUSED ?? 0),
        scheduled: bStatus.SCHEDULED ?? 0,
        completed: bStatus.COMPLETED ?? 0,
        failed: bStatus.FAILED ?? 0,
        byStatus: bStatus,
      },
      groups,
      delivery7d: {
        targets: targets7d,
        delivered: delivered7d,
        confirmedPlayback: confirmed7d,
        deliveryRate: targets7d ? delivered7d / targets7d : null,
        confirmedPlaybackRate: targets7d ? confirmed7d / targets7d : null,
      },
      commandLatency24h: { averageMs: ackLatency._avg.latencyMs, samples: ackLatency._count._all },
      connectionTrend24h: trendRows.map((r) => ({ hour: r.hour, devices: Number(r.devices) })),
      recentBroadcasts,
      recentDevices: recentDevices.map((d) => ({ id: d.id, screenCode: formatScreenCode(d.seq), name: d.name, country: d.country, city: d.city, createdAt: d.createdAt, connection: d.liveStatus?.connection ?? 'OFFLINE' })),
      recentActivity,
      note: 'Device playback telemetry reported by screens. This is not human audience measurement and not third-party view counts.',
    };
  }

  /**
   * Report for a date range (UTC days): per-day playback and delivery figures, failures by error
   * code and the screens with the most confirmed playback. All values come from device
   * acknowledgements, state reports and heartbeats stored by the platform.
   */
  async report(organizationId: string, from: Date, to: Date) {
    const db = this.prisma.client;
    const [daily, failures, topScreens, uptime, totals] = await Promise.all([
      db.$queryRaw<{ day: Date; broadcasts: number; targets: number; delivered: number; confirmed: number; failed: number }[]>`
        SELECT date_trunc('day', b.started_at) AS day, COUNT(DISTINCT b.id)::int AS broadcasts, COUNT(t.id)::int AS targets,
          COUNT(t.delivered_at)::int AS delivered, COUNT(t.playback_confirmed_at)::int AS confirmed,
          COUNT(*) FILTER (WHERE t.state IN ('FAILED', 'UNSUPPORTED'))::int AS failed
        FROM broadcasts b JOIN broadcast_targets t ON t.broadcast_id = b.id
        WHERE b.organization_id = ${organizationId}::uuid AND b.started_at >= ${from} AND b.started_at < ${to}
        GROUP BY 1 ORDER BY 1`,
      db.$queryRaw<{ code: string; count: number }[]>`
        SELECT COALESCE(t.last_error_code, 'UNKNOWN') AS code, COUNT(*)::int AS count
        FROM broadcast_targets t JOIN broadcasts b ON b.id = t.broadcast_id
        WHERE t.organization_id = ${organizationId}::uuid AND t.state IN ('FAILED', 'UNSUPPORTED') AND b.started_at >= ${from} AND b.started_at < ${to}
        GROUP BY 1 ORDER BY 2 DESC LIMIT 20`,
      db.$queryRaw<{ device_id: string; seq: number; name: string; seconds: number; sessions: number }[]>`
        SELECT s.device_id, d.seq, d.name,
          SUM(EXTRACT(EPOCH FROM (LEAST(COALESCE(s.ended_at, now()), ${to}) - GREATEST(s.started_at, ${from}))))::int AS seconds, COUNT(*)::int AS sessions
        FROM playback_sessions s JOIN devices d ON d.id = s.device_id
        WHERE s.organization_id = ${organizationId}::uuid AND s.started_at < ${to} AND COALESCE(s.ended_at, now()) > ${from}
        GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 10`,
      db.$queryRaw<{ day: Date; screens: number }[]>`
        SELECT date_trunc('day', created_at) AS day, COUNT(DISTINCT device_id)::int AS screens
        FROM device_health_reports WHERE organization_id = ${organizationId}::uuid AND created_at >= ${from} AND created_at < ${to}
        GROUP BY 1 ORDER BY 1`,
      db.$queryRaw<{ seconds: number }[]>`
        SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (LEAST(COALESCE(ended_at, now()), ${to}) - GREATEST(started_at, ${from})))), 0)::int AS seconds
        FROM playback_sessions WHERE organization_id = ${organizationId}::uuid AND started_at < ${to} AND COALESCE(ended_at, now()) > ${from}`,
    ]);
    const active = new Map(uptime.map((u) => [u.day.toISOString().slice(0, 10), u.screens]));
    const days = [];
    for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())); d < to; d = new Date(d.getTime() + 86_400_000)) {
      const key = d.toISOString().slice(0, 10);
      const row = daily.find((r) => r.day.toISOString().slice(0, 10) === key);
      days.push({ day: key, broadcasts: row?.broadcasts ?? 0, targets: row?.targets ?? 0, delivered: row?.delivered ?? 0, confirmedPlayback: row?.confirmed ?? 0, failed: row?.failed ?? 0, screensReporting: active.get(key) ?? 0 });
    }
    return {
      from,
      to,
      days,
      failures,
      topScreens: topScreens.map((t) => ({ deviceId: t.device_id, screenCode: formatScreenCode(t.seq), name: t.name, playbackHours: +(t.seconds / 3600).toFixed(2), sessions: t.sessions })),
      totals: { playbackHours: +((totals[0]?.seconds ?? 0) / 3600).toFixed(2), broadcasts: days.reduce((s, d) => s + d.broadcasts, 0), confirmedPlayback: days.reduce((s, d) => s + d.confirmedPlayback, 0), failed: days.reduce((s, d) => s + d.failed, 0) },
      note: 'Screen playback time reported by your screens. Not audience measurement and not provider view counts.',
    };
  }

  reportCsv(r: Awaited<ReturnType<AnalyticsService['report']>>) {
    const lines = ['day,broadcasts_started,screen_targets,delivered,confirmed_playback,failed,screens_reporting'];
    for (const d of r.days) lines.push([d.day, d.broadcasts, d.targets, d.delivered, d.confirmedPlayback, d.failed, d.screensReporting].join(','));
    return lines.join('\n') + '\n';
  }

  /** Fleet health for the monitoring page. */
  async fleet(organizationId: string) {
    const db = this.prisma.client;
    const cutoffStale = new Date(Date.now() - 24 * 3600_000);
    const [byConnection, byQuality, versions, errors, longOffline, heartbeatAge] = await Promise.all([
      db.deviceLiveStatus.groupBy({ by: ['connection'], where: { organizationId, device: { deletedAt: null, status: 'ACTIVE' } }, _count: { _all: true } }),
      db.deviceLiveStatus.groupBy({ by: ['connectionQuality'], where: { organizationId, connection: 'ONLINE', device: { deletedAt: null, status: 'ACTIVE' } }, _count: { _all: true } }),
      db.device.groupBy({ by: ['playerVersion'], where: { organizationId, deletedAt: null, status: 'ACTIVE' }, _count: { _all: true }, orderBy: { _count: { playerVersion: 'desc' } }, take: 10 }),
      db.deviceLiveStatus.findMany({ where: { organizationId, lastErrorCode: { not: null }, device: { deletedAt: null } }, include: { device: { select: { seq: true, name: true, city: true } } }, orderBy: { updatedAt: 'desc' }, take: 20 }),
      db.deviceLiveStatus.findMany({ where: { organizationId, connection: 'OFFLINE', OR: [{ lastDisconnectedAt: { lt: cutoffStale } }, { lastDisconnectedAt: null }], device: { deletedAt: null, status: 'ACTIVE' } }, include: { device: { select: { seq: true, name: true, city: true, createdAt: true } } }, orderBy: { lastDisconnectedAt: 'asc' }, take: 20 }),
      db.$queryRaw<{ bucket: string; count: number }[]>`
        SELECT CASE WHEN last_heartbeat_at > now() - interval '1 minute' THEN 'under_1m'
                    WHEN last_heartbeat_at > now() - interval '2 minutes' THEN '1_2m' ELSE 'over_2m' END AS bucket, COUNT(*)::int AS count
        FROM device_status WHERE organization_id = ${organizationId}::uuid AND connection = 'ONLINE' GROUP BY 1`,
    ]);
    const conn = Object.fromEntries(byConnection.map((r) => [r.connection, r._count._all]));
    return {
      generatedAt: new Date(),
      online: conn.ONLINE ?? 0,
      offline: conn.OFFLINE ?? 0,
      connectionQuality: Object.fromEntries(byQuality.map((r) => [r.connectionQuality ?? 'unknown', r._count._all])),
      heartbeatAge: Object.fromEntries(heartbeatAge.map((r) => [r.bucket, r.count])),
      playerVersions: versions.map((v) => ({ version: v.playerVersion ?? 'unknown', screens: v._count._all })),
      screensWithErrors: errors.map((e) => ({ deviceId: e.deviceId, screenCode: formatScreenCode(e.device.seq), name: e.device.name, city: e.device.city, code: e.lastErrorCode, message: e.lastError, at: e.updatedAt })),
      offlineOver24h: longOffline.map((e) => ({ deviceId: e.deviceId, screenCode: formatScreenCode(e.device.seq), name: e.device.name, city: e.device.city, since: e.lastDisconnectedAt })),
    };
  }

  /** Screens with administrator-provided coordinates, for the map. No coordinates are inferred. */
  async locations(organizationId: string) {
    const rows = await this.prisma.client.device.findMany({
      where: { organizationId, deletedAt: null, status: { not: 'REVOKED' }, latitude: { not: null }, longitude: { not: null } },
      select: { id: true, seq: true, name: true, city: true, country: true, latitude: true, longitude: true, liveStatus: { select: { connection: true, playbackState: true } } },
      take: 100_000,
    });
    const missing = await this.prisma.client.device.count({ where: { organizationId, deletedAt: null, status: { not: 'REVOKED' }, OR: [{ latitude: null }, { longitude: null }] } });
    return {
      screens: rows.map((r) => ({ id: r.id, screenCode: formatScreenCode(r.seq), name: r.name, city: r.city, country: r.country, lat: r.latitude, lng: r.longitude, connection: r.liveStatus?.connection ?? 'OFFLINE', playbackState: r.liveStatus?.playbackState ?? 'IDLE' })),
      withoutLocation: missing,
    };
  }
}
