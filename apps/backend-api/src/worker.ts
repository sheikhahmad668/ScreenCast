import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Emitter } from '@socket.io/redis-emitter';
import { createClient } from 'redis';
import { env } from './config/env';
import { PrismaModule } from './prisma/prisma.service';
import { AuditModule } from './audit/audit.module';
import { RealtimeCoreModule } from './realtime/realtime.module';
import { AdminEvents, type AdminChannel } from './realtime/admin-events.service';
import { DomainModule } from './domain.module';
import { SchedulerService } from './scheduler/scheduler.service';

@Module({ imports: [PrismaModule, AuditModule, RealtimeCoreModule, DomainModule] })
class WorkerModule {}

/**
 * Background worker process: scheduled/recurring broadcasts and data retention, outside the API
 * request path. Several workers may run; job leases make one of them active per job. It reaches
 * screens and dashboards through Redis (REDIS_URL is required), never directly.
 */
async function main() {
  const log = new Logger('Worker');
  if (!env().REDIS_URL) throw new Error('REDIS_URL is required for the background worker');
  if (!env().SCHEDULER_ENABLED) throw new Error('SCHEDULER_ENABLED must be true for the background worker');
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ['log', 'warn', 'error'] });
  app.enableShutdownHooks();
  const redis = createClient({ url: env().REDIS_URL });
  await redis.connect();
  const emitter = new Emitter(redis);
  app.get(AdminEvents).attach(emitter.of('/admin') as unknown as AdminChannel);
  await app.get(SchedulerService).tick();
  log.log(`Background worker ${env().INSTANCE_ID} running (scheduler + retention).`);
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e);
  process.exit(1);
});
