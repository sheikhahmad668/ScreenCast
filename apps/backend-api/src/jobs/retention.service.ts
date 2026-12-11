import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { acquireLease } from '../common/lease';

const BATCH = 10_000;

/**
 * Data retention (leased: one replica runs it). Deletes high-volume telemetry older than
 * TELEMETRY_RETENTION_DAYS in small batches, and marks stale pairing codes as expired.
 * Audit logs, broadcasts and their targets are kept.
 */
@Injectable()
export class RetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Retention');
  private timer?: NodeJS.Timeout;

  onModuleInit() {
    if (!env().SCHEDULER_ENABLED) return;
    this.timer = setInterval(() => void this.run().catch((e) => this.log.error(e.message)), 3600_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  constructor(private readonly prisma: PrismaService) {}

  async run(now = new Date()) {
    const db = this.prisma.client;
    if (!(await acquireLease(db, 'retention', env().INSTANCE_ID, 3_000_000))) return { skipped: true };
    const cutoff = new Date(now.getTime() - env().TELEMETRY_RETENTION_DAYS * 86_400_000);
    const removed = { playbackEvents: 0, healthReports: 0, commands: 0, pairingExpired: 0 };
    for (;;) {
      const n = await db.$executeRaw`DELETE FROM playback_events WHERE id IN (SELECT id FROM playback_events WHERE occurred_at < ${cutoff} LIMIT ${BATCH})`;
      removed.playbackEvents += n;
      if (n < BATCH) break;
    }
    for (;;) {
      const n = await db.$executeRaw`DELETE FROM device_health_reports WHERE id IN (SELECT id FROM device_health_reports WHERE created_at < ${cutoff} LIMIT ${BATCH})`;
      removed.healthReports += n;
      if (n < BATCH) break;
    }
    for (;;) {
      // Command records (and their acknowledgements, by cascade) of long-finished activity.
      const n = await db.$executeRaw`DELETE FROM broadcast_commands WHERE id IN (SELECT id FROM broadcast_commands WHERE expires_at < ${cutoff} LIMIT ${BATCH})`;
      removed.commands += n;
      if (n < BATCH) break;
    }
    removed.pairingExpired = (await db.devicePairingCode.updateMany({ where: { status: { in: ['PENDING', 'REGISTERED'] }, expiresAt: { lt: now } }, data: { status: 'EXPIRED' } })).count;
    if (Object.values(removed).some(Boolean)) this.log.log(`Retention: ${JSON.stringify(removed)}`);
    return removed;
  }
}
