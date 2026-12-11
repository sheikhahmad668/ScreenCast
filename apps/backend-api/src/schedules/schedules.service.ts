import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { ScheduleInput, TargetSelection } from '@screencast/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { AppError, notFound } from '../common/errors';
import { AuditService } from '../audit/audit.service';
import { VideosService } from '../videos/videos.service';
import { BroadcastsService } from '../broadcasts/broadcasts.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AuthContext } from '../auth/auth.types';
import { currentOccurrence, isFinished, isValidTimeZone, upcomingOccurrences, type ScheduleRule } from './occurrence';

type StoredConfig = { playback?: Record<string, unknown>; targets?: TargetSelection; createdByEmail?: string };

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Recurring schedules (once / daily / weekly, time-zone aware). Each occurrence becomes a normal
 * broadcast with an end time, so it shows up in the control center and every rule that applies to
 * broadcasts (priorities, conflicts, device acknowledgements, audit) applies to it too.
 */
@Injectable()
export class SchedulesService {
  private readonly log = new Logger('Schedules');
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly videos: VideosService,
    private readonly broadcasts: BroadcastsService,
    private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.prisma.client;
  }

  rule(s: { timezone: string; recurrence: string; daysOfWeek: number[]; startDate: Date; endDate: Date | null; startTime: string; endTime: string | null }): ScheduleRule {
    return { timezone: s.timezone, recurrence: s.recurrence as ScheduleRule['recurrence'], daysOfWeek: s.daysOfWeek, startDate: ymd(s.startDate), endDate: s.endDate ? ymd(s.endDate) : null, startTime: s.startTime, endTime: s.endTime ?? s.startTime };
  }

  async list(organizationId: string) {
    const rows = await this.db.schedule.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      include: { videoSource: { select: { title: true, thumbnailUrl: true, provider: true } }, playlist: { select: { name: true } }, runs: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, status: true, startedAt: true } } },
    });
    const now = new Date();
    return rows.map((s) => {
      const r = this.rule(s);
      const { config, ...rest } = s;
      const c = config as StoredConfig;
      return { ...rest, targets: c.targets, next: s.active ? upcomingOccurrences(r, now, 31, 1)[0] ?? null : null, lastRun: s.runs[0] ?? null };
    });
  }

  /** Occurrences of every active schedule in [from, from + days) for the calendar. */
  async calendar(organizationId: string, from: Date, days: number) {
    const rows = await this.db.schedule.findMany({ where: { organizationId, active: true } });
    const out = [];
    for (const s of rows) for (const o of upcomingOccurrences(this.rule(s), from, days, 200)) out.push({ scheduleId: s.id, name: s.name, priority: s.priority, start: o.start, end: o.end });
    return out.sort((a, b) => +a.start - +b.start);
  }

  async create(auth: AuthContext, input: ScheduleInput) {
    if (!isValidTimeZone(input.timezone)) throw new AppError(HttpStatus.BAD_REQUEST, 'INVALID_TIMEZONE', 'Unknown time zone.');
    if (input.endDate && input.endDate < input.startDate) throw new AppError(HttpStatus.BAD_REQUEST, 'INVALID_DATES', 'End date must be on or after the start date.');
    // Validate content now (provider rules) so a schedule never fires with unplayable content.
    let videoSourceId: string | null = null;
    if (input.url) videoSourceId = (await this.videos.createFromUrl(auth.organizationId, auth.userId, input.url)).source.id;
    if (input.playlistId) {
      const pl = await this.db.playlist.findFirst({ where: { id: input.playlistId, organizationId: auth.organizationId, deletedAt: null } });
      if (!pl) throw notFound('Playlist');
    }
    let fallbackId: string | null = null;
    if (input.fallbackUrl) fallbackId = (await this.videos.createFromUrl(auth.organizationId, auth.userId, input.fallbackUrl)).source.id;
    const eligible = await this.broadcasts.resolveTargets(auth.organizationId, input.targets);
    if (!eligible.length) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'NO_TARGETS', 'No eligible screens match your selection.');

    const s = await this.db.schedule.create({
      data: {
        organizationId: auth.organizationId,
        name: input.name,
        timezone: input.timezone,
        recurrence: input.recurrence,
        daysOfWeek: input.recurrence === 'WEEKLY' ? [...new Set(input.daysOfWeek)].sort() : [],
        startDate: new Date(`${input.startDate}T00:00:00Z`),
        endDate: input.endDate ? new Date(`${input.endDate}T00:00:00Z`) : null,
        startTime: input.startTime,
        endTime: input.endTime,
        priority: input.priority,
        videoSourceId,
        playlistId: input.playlistId ?? null,
        fallbackVideoSourceId: fallbackId,
        targetAll: input.targets.allDevices,
        config: { playback: input.config, targets: input.targets, createdByEmail: auth.email } as object,
        createdById: auth.userId,
        assignments: {
          create: [
            ...input.targets.deviceIds.map((deviceId) => ({ deviceId })),
            ...input.targets.groupIds.map((groupId) => ({ groupId })),
            ...input.targets.tagIds.map((tagId) => ({ tagId })),
          ],
        },
      },
    });
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'schedule.create', resourceType: 'schedule', resourceId: s.id, metadata: { recurrence: s.recurrence, timezone: s.timezone, screens: eligible.length, contentAuthorized: true } });
    return { ...s, eligibleScreens: eligible.length, next: upcomingOccurrences(this.rule(s), new Date(), 31, 1)[0] ?? null };
  }

  async setActive(auth: AuthContext, id: string, active: boolean) {
    const s = await this.db.schedule.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!s) throw notFound('Schedule');
    await this.db.schedule.update({ where: { id }, data: { active } });
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: active ? 'schedule.resume' : 'schedule.pause', resourceType: 'schedule', resourceId: id });
    return { active };
  }

  async remove(auth: AuthContext, id: string) {
    const s = await this.db.schedule.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!s) throw notFound('Schedule');
    await this.db.schedule.delete({ where: { id } });
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'schedule.delete', resourceType: 'schedule', resourceId: id });
    return { deleted: true };
  }

  /**
   * Called by the scheduler (single leaseholder). Starts each schedule's current occurrence once:
   * the occurrence key is claimed atomically, so a restart or a second worker never starts it twice.
   * Occurrences missed entirely during an outage are not replayed afterwards.
   */
  async runDue(now = new Date()) {
    const due = await this.db.schedule.findMany({ where: { active: true }, take: 500 });
    let started = 0;
    for (const s of due) {
      const rule = this.rule(s);
      if (isFinished(rule, now)) {
        await this.db.schedule.update({ where: { id: s.id }, data: { active: false } });
        continue;
      }
      const occ = currentOccurrence(rule, now);
      if (!occ || occ.key === s.lastOccurrenceKey) continue;
      const claimed = await this.db.schedule.updateMany({ where: { id: s.id, active: true, OR: [{ lastOccurrenceKey: null }, { lastOccurrenceKey: { not: occ.key } }] }, data: { lastOccurrenceKey: occ.key, lastRunAt: now } });
      if (claimed.count !== 1) continue;
      const c = s.config as StoredConfig;
      try {
        const source = s.playlistId ? null : await this.db.videoSource.findUnique({ where: { id: s.videoSourceId! } });
        const fallback = s.fallbackVideoSourceId ? await this.db.videoSource.findUnique({ where: { id: s.fallbackVideoSourceId } }) : null;
        const b = await this.broadcasts.create(
          { organizationId: s.organizationId, userId: null, email: 'scheduler' },
          {
            name: `${s.name} (${occ.key.replace('T', ' ')})`,
            url: source?.canonicalUrl,
            playlistId: s.playlistId ?? undefined,
            fallbackUrl: fallback?.canonicalUrl,
            targets: { deviceIds: [], allDevices: false, onlineOnly: false, groupIds: [], tagIds: [], ...(c.targets ?? {}) },
            config: (c.playback ?? {}) as never,
            priority: s.priority,
            startImmediately: true,
            scheduledEndAt: occ.end.toISOString(),
            contentAuthorized: true,
            confirmOrgWide: true,
            originScheduleId: s.id,
          },
        );
        await this.db.schedule.update({ where: { id: s.id }, data: { broadcastId: b.id } });
        started++;
      } catch (e) {
        this.log.warn(`Schedule ${s.id} occurrence ${occ.key} could not start: ${(e as Error).message}`);
        await this.notifications.notifyOrg(s.organizationId, { type: 'schedule.failed', severity: 'ERROR', title: `Scheduled broadcast did not start: ${s.name}`, body: (e as Error).message, data: { scheduleId: s.id, occurrence: occ.key } }).catch(() => undefined);
      }
    }
    return started;
  }
}
