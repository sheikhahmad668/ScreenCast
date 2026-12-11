import { Global, Injectable, Module, OnApplicationShutdown } from '@nestjs/common';
import { createPrismaClient, PrismaClient } from '@screencast/database';
import { env } from '../config/env';

@Injectable()
export class PrismaService implements OnApplicationShutdown {
  readonly client: PrismaClient = createPrismaClient({ connectionString: env().DATABASE_URL, poolSize: env().DATABASE_POOL_SIZE });
  /** Runs after every module's onModuleDestroy, so queued device messages are written first. */
  async onApplicationShutdown() {
    await this.client.$disconnect();
  }
}

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
