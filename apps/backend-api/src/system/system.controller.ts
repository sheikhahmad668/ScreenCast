import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { createClient } from 'redis';
import { PERMISSIONS } from '@screencast/shared-types';
import { env } from '../config/env';
import { Public, RequirePermissions } from '../auth/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { DeviceHub } from '../realtime/device-hub.service';
import { IngestService } from '../realtime/ingest.service';

const VERSION = '0.1.0';

@ApiTags('system')
@Controller('system')
export class SystemController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: DeviceHub,
    private readonly ingest: IngestService,
  ) {}

  private async checks() {
    const t0 = Date.now();
    let database: 'up' | 'down' = 'down';
    try {
      await this.prisma.client.$queryRaw`SELECT 1`;
      database = 'up';
    } catch {}
    const dbMs = Date.now() - t0;
    let redis: 'up' | 'down' | 'not_configured' = 'not_configured';
    if (env().REDIS_URL) {
      const c = createClient({ url: env().REDIS_URL, socket: { connectTimeout: 1000, reconnectStrategy: false } });
      try {
        await c.connect();
        await c.ping();
        redis = 'up';
      } catch {
        redis = 'down';
      } finally {
        await c.quit().catch(() => undefined);
      }
    }
    return { database, dbMs, redis };
  }

  /** Load-balancer health check (public, minimal output). */
  @Public()
  @SkipThrottle()
  @Get('health')
  async health(@Res({ passthrough: true }) res: Response) {
    const c = await this.checks();
    const ok = c.database === 'up' && c.redis !== 'down';
    res.status(ok ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: ok ? 'ok' : 'degraded', version: VERSION };
  }

  /** Optional features of this installation (used by the dashboard to show or hide them). */
  @ApiBearerAuth()
  @Get('features')
  features() {
    return { localScreens: env().LOCAL_SCREENS_ENABLED, localScreenLimit: 4 };
  }

  @ApiBearerAuth()
  @Get('health/details')
  @RequirePermissions(PERMISSIONS.DEVICES_READ)
  async details() {
    const c = await this.checks();
    const mem = process.memoryUsage();
    return {
      version: VERSION,
      instance: env().INSTANCE_ID,
      uptimeSeconds: Math.round(process.uptime()),
      ...c,
      realtime: { deviceSocketsOnThisInstance: this.hub.localSocketCount(), multiInstance: !!env().REDIS_URL, ingest: this.ingest.stats },
      memory: { rssMb: Math.round(mem.rss / 1e6), heapUsedMb: Math.round(mem.heapUsed / 1e6) },
    };
  }
}
