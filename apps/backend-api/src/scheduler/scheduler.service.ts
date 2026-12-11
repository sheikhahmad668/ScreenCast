import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { BroadcastsService } from '../broadcasts/broadcasts.service';
import { SchedulesService } from '../schedules/schedules.service';
import { acquireLease } from '../common/lease';

/**
 * Database-backed scheduler (no browser timers). Runs in API instances (SCHEDULER_ENABLED) and/or
 * the background worker; a lease in `job_leases` makes exactly one replica run each tick, and each
 * start is additionally claimed by an atomic status transition inside BroadcastsService.start().
 * - Starts SCHEDULED broadcasts whose start time has arrived.
 * - Cancels scheduled broadcasts whose END time already passed (e.g. after an outage) instead of starting them.
 * - Completes running broadcasts at their scheduled end.
 * - Starts the current occurrence of recurring schedules (SchedulesService.runDue).
 */
@Injectable()
export class SchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Scheduler');
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(
    private readonly prisma: PrismaService,
    private readonly broadcasts: BroadcastsService,
    private readonly schedules: SchedulesService,
  ) {}

  onModuleInit() {
    if (!env().SCHEDULER_ENABLED) return;
    this.timer = setInterval(() => void this.tick(), 10_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (this.running) return { started: 0, ended: 0, expired: 0, recurring: 0 };
    this.running = true;
    let started = 0;
    let recurring = 0;
    let ended = 0;
    let expired = 0;
    try {
      const db = this.prisma.client;
      if (!(await acquireLease(db, 'scheduler', env().INSTANCE_ID, 30_000))) return { started: 0, ended: 0, expired: 0, recurring: 0, skipped: true };
      recurring = await this.schedules.runDue(now);
      const missed = await db.broadcast.updateMany({
        where: { status: 'SCHEDULED', scheduledEndAt: { lte: now } },
        data: { status: 'CANCELLED', endedAt: now, endReason: 'Scheduled window passed before it could start' },
      });
      expired = missed.count;
      const due = await db.broadcast.findMany({ where: { status: 'SCHEDULED', scheduledStartAt: { lte: now } }, select: { id: true, organizationId: true }, take: 100 });
      for (const b of due) {
        try {
          await this.broadcasts.start(b.organizationId, b.id, null);
          started++;
        } catch (e) {
          this.log.warn(`Could not start ${b.id}: ${(e as Error).message}`);
        }
      }
      const finished = await db.broadcast.findMany({ where: { status: { in: ['ACTIVE', 'PAUSED'] }, scheduledEndAt: { lte: now } }, select: { id: true, organizationId: true }, take: 100 });
      for (const b of finished) {
        try {
          await this.broadcasts.stop(b.organizationId, b.id, null, { reason: 'Scheduled end time reached', finalStatus: 'COMPLETED' });
          ended++;
        } catch (e) {
          this.log.warn(`Could not end ${b.id}: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      this.log.error(`Scheduler tick failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
    return { started, ended, expired, recurring };
  }
}
