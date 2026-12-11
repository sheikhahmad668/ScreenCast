import { Module } from '@nestjs/common';
import { NotificationsService } from './notifications/notifications.service';
import { VideosService } from './videos/videos.service';
import { VideoMetadataService } from './videos/metadata.service';
import { BroadcastsService } from './broadcasts/broadcasts.service';
import { SchedulesService } from './schedules/schedules.service';
import { SchedulerService } from './scheduler/scheduler.service';
import { RetentionService } from './jobs/retention.service';
import { BillingService } from './billing/billing.service';

const providers = [NotificationsService, VideoMetadataService, VideosService, BroadcastsService, SchedulesService, SchedulerService, RetentionService, BillingService];

/**
 * Domain services shared by the HTTP/realtime API process and the background worker process.
 * Requires PrismaModule, AuditModule and RealtimeCoreModule (all global).
 */
@Module({ providers, exports: providers })
export class DomainModule {}
