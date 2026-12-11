import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.service';
import { AuthModule } from './auth/auth.module';
import { AuditModule } from './audit/audit.module';
import { AuditController } from './audit/audit.controller';
import { NotificationsController } from './notifications/notifications.controller';
import { RealtimeCoreModule } from './realtime/realtime.module';
import { DeviceGateway } from './realtime/device.gateway';
import { AdminGateway } from './realtime/admin.gateway';
import { IngestService } from './realtime/ingest.service';
import { VideosController } from './videos/videos.controller';
import { BroadcastsController } from './broadcasts/broadcasts.controller';
import { DevicesService } from './devices/devices.service';
import { PairingService } from './devices/pairing.service';
import { DevicesController } from './devices/devices.controller';
import { AnalyticsService } from './analytics/analytics.service';
import { AnalyticsController } from './analytics/analytics.controller';
import { SystemController } from './system/system.controller';
import { OrganizationsController } from './organizations/organizations.controller';
import { GroupsService } from './groups/groups.service';
import { GroupsController } from './groups/groups.controller';
import { PlaylistsService } from './playlists/playlists.service';
import { PlaylistsController } from './playlists/playlists.controller';
import { SchedulesController } from './schedules/schedules.controller';
import { TeamService } from './team/team.service';
import { TeamController } from './team/team.controller';
import { ApiKeysController } from './apikeys/apikeys.controller';
import { BillingController } from './billing/billing.controller';
import { MetricsController } from './metrics/metrics.controller';
import { DomainModule } from './domain.module';
import { env } from './config/env';

/**
 * API process: HTTP + realtime gateways. Module boundaries follow the target service split so
 * parts can be extracted into separate deployables when measured load justifies it; the
 * background worker (src/worker.ts) already runs the scheduler and retention jobs separately.
 */
@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
      // Test suites switch rate limiting off except where they explicitly verify it.
      skipIf: () => env().NODE_ENV === 'test' && process.env.DISABLE_RATE_LIMIT === 'true',
    }),
    PrismaModule,
    AuditModule,
    AuthModule,
    RealtimeCoreModule,
    DomainModule,
  ],
  controllers: [
    AuditController,
    NotificationsController,
    VideosController,
    BroadcastsController,
    GroupsController,
    DevicesController,
    AnalyticsController,
    SystemController,
    OrganizationsController,
    PlaylistsController,
    SchedulesController,
    TeamController,
    ApiKeysController,
    BillingController,
    MetricsController,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }, IngestService, PairingService, DevicesService, AnalyticsService, GroupsService, PlaylistsService, TeamService, DeviceGateway, AdminGateway],
})
export class AppModule {}
