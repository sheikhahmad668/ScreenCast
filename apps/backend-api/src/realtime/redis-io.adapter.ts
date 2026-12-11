import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from 'redis';
import type { ServerOptions } from 'socket.io';
import { env } from '../config/env';

/**
 * Socket.IO adapter. With REDIS_URL set, rooms are shared across API instances via Redis pub/sub
 * so any instance can reach any device (horizontal scaling of the gateway).
 */
export class RealtimeAdapter extends IoAdapter {
  private redisAdapter?: ReturnType<typeof createAdapter>;
  private readonly log = new Logger('RealtimeAdapter');
  constructor(app: INestApplicationContext) {
    super(app);
  }

  async connectRedis() {
    const url = env().REDIS_URL;
    if (!url) {
      this.log.warn('REDIS_URL not set: realtime runs in single-instance mode.');
      return;
    }
    const pub = createClient({ url });
    const sub = pub.duplicate();
    await Promise.all([pub.connect(), sub.connect()]);
    this.redisAdapter = createAdapter(pub, sub);
    this.log.log('Redis adapter enabled for multi-instance realtime.');
  }

  createIOServer(port: number, options?: ServerOptions) {
    const origins = env().CORS_ORIGINS.split(',').map((s) => s.trim());
    const server = super.createIOServer(port, {
      ...options,
      path: '/realtime',
      cors: { origin: origins, credentials: true },
      maxHttpBufferSize: 16 * 1024,
      pingInterval: 25_000,
      pingTimeout: 20_000,
      connectionStateRecovery: undefined,
      transports: ['websocket', 'polling'],
    });
    if (this.redisAdapter) server.adapter(this.redisAdapter);
    return server;
  }
}
