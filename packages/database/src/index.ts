import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

export * from './generated/prisma/client';

export interface CreateClientOptions {
  connectionString?: string;
  /** Max pooled connections per process. Size against PgBouncer / RDS limits. */
  poolSize?: number;
}

export function createPrismaClient(opts: CreateClientOptions = {}) {
  const connectionString = opts.connectionString ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  const adapter = new PrismaPg({ connectionString, max: opts.poolSize ?? Number(process.env.DATABASE_POOL_SIZE ?? 10) });
  return new PrismaClient({ adapter });
}
