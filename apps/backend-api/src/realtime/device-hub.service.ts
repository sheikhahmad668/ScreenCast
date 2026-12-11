import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createClient } from 'redis';
import type { Namespace } from 'socket.io';
import { env } from '../config/env';

const FANOUT_CHANNEL = 'scgp:device-fanout';
const CHUNK = 1000;

interface FanoutMessage {
  event: string;
  base: Record<string, unknown>;
  ids: string[];
}

/**
 * Holds the /device namespace so services can emit without depending on the gateway class, and
 * performs command fan-out.
 *
 * Fan-out across instances: instead of one Redis publish per screen (what the Socket.IO Redis
 * adapter does for `to(room).emit`), the envelope and a chunk of up to 1,000 screen ids are
 * published once; every instance then emits locally to the screens it actually holds. For 50,000
 * screens that is ~50 publishes instead of 50,000. Each screen still receives its own envelope
 * with its own deviceId.
 */
@Injectable()
export class DeviceHub implements OnModuleInit, OnModuleDestroy {
  ns: Namespace | null = null;
  private readonly log = new Logger('DeviceHub');
  private pub?: ReturnType<typeof createClient>;
  private sub?: ReturnType<typeof createClient>;

  async onModuleInit() {
    const url = env().REDIS_URL;
    if (!url) return;
    this.pub = createClient({ url });
    this.sub = this.pub.duplicate();
    this.pub.on('error', (e) => this.log.error(`redis: ${e.message}`));
    this.sub.on('error', (e) => this.log.error(`redis: ${e.message}`));
    await Promise.all([this.pub.connect(), this.sub.connect()]);
    await this.sub.subscribe(FANOUT_CHANNEL, (raw) => {
      try {
        this.emitLocal(JSON.parse(raw) as FanoutMessage);
      } catch (e) {
        this.log.error(`bad fan-out message: ${(e as Error).message}`);
      }
    });
  }

  async onModuleDestroy() {
    await Promise.all([this.sub?.quit().catch(() => undefined), this.pub?.quit().catch(() => undefined)]);
  }

  room(deviceId: string) {
    return `device:${deviceId}`;
  }

  /** Sends `{...base, deviceId}` to each listed screen, wherever it is connected. */
  async fanout(event: string, base: Record<string, unknown>, deviceIds: string[]) {
    for (let i = 0; i < deviceIds.length; i += CHUNK) {
      const msg: FanoutMessage = { event, base, ids: deviceIds.slice(i, i + CHUNK) };
      if (this.pub) await this.pub.publish(FANOUT_CHANNEL, JSON.stringify(msg));
      else this.emitLocal(msg);
      if (i + CHUNK < deviceIds.length) await new Promise((r) => setImmediate(r)); // yield between chunks
    }
  }

  private emitLocal(m: FanoutMessage) {
    const ns = this.ns;
    if (!ns) return;
    const rooms = ns.adapter.rooms;
    for (const id of m.ids) {
      const room = this.room(id);
      if (rooms.has(room)) ns.local.to(room).emit(m.event, { ...m.base, deviceId: id });
    }
  }

  /** Force-disconnect every socket of a device (any gateway instance when the Redis adapter is on). */
  disconnect(deviceId: string) {
    this.ns?.in(this.room(deviceId)).disconnectSockets(true);
  }
  localSocketCount() {
    return this.ns?.sockets.size ?? 0;
  }
}
