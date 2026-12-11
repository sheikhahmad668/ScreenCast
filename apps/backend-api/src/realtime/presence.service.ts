import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { RT } from '@screencast/shared-types';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { AdminEvents } from './admin-events.service';

export interface DeviceIdentity {
  id: string;
  organizationId: string;
  name: string;
  seq: number;
}

/**
 * Device presence (writes happen in IngestService in batches; this service sweeps stale rows). ONLINE/OFFLINE reflects the control-plane socket only; a device may keep
 * playing already-authorized content while offline. Stale presence (crashed gateway instance,
 * dropped TCP) is swept using heartbeat age.
 */
@Injectable()
export class PresenceService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Presence');
  private sweeper?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: AdminEvents,
  ) {}

  onModuleInit() {
    const every = env().HEARTBEAT_INTERVAL_SECONDS * 1000;
    this.sweeper = setInterval(() => this.sweep().catch((e) => this.log.error(e.message)), every);
    this.sweeper.unref();
  }
  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  /** Marks devices OFFLINE whose heartbeat is older than 3 intervals. */
  async sweep() {
    const cutoff = new Date(Date.now() - env().HEARTBEAT_INTERVAL_SECONDS * 3000);
    const stale = await this.prisma.client.deviceLiveStatus.findMany({
      where: { connection: 'ONLINE', lastHeartbeatAt: { lt: cutoff } },
      select: { deviceId: true, organizationId: true },
      take: 5000,
    });
    if (!stale.length) return 0;
    await this.prisma.client.deviceLiveStatus.updateMany({
      where: { deviceId: { in: stale.map((s) => s.deviceId) }, connection: 'ONLINE', lastHeartbeatAt: { lt: cutoff } },
      data: { connection: 'OFFLINE', lastDisconnectedAt: new Date(), gatewayInstance: null },
    });
    for (const s of stale) this.events.emitToOrg(s.organizationId, RT.DEVICE_STATUS, { deviceId: s.deviceId, connection: 'OFFLINE', reason: 'heartbeat_timeout' });
    this.log.log(`Marked ${stale.length} stale device(s) offline`);
    return stale.length;
  }
}
