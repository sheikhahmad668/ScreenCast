import { Logger } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { ackSchema, formatScreenCode, heartbeatSchema, RT, stateReportSchema, PROTOCOL_VERSION, type HelloMessage } from '@screencast/shared-types';
import { env } from '../config/env';
import { pepperHash } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { DeviceHub } from './device-hub.service';
import type { DeviceIdentity } from './presence.service';
import { IngestService } from './ingest.service';
import { deferred, type Deferred } from '../common/batch';

type CredRow = Awaited<ReturnType<DeviceGateway['lookupCredentials']>>[number];

const MAX_EVENTS_PER_10S = 60;

/**
 * Device control-plane gateway (Socket.IO namespace /device).
 * Each device authenticates with its own opaque credential and joins ONLY its private room.
 */
@WebSocketGateway({ namespace: '/device' })
export class DeviceGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly log = new Logger('DeviceGateway');
  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: DeviceHub,
    private readonly ingest: IngestService,
  ) {}

  // Connection storms (mass reconnects) are absorbed by batching credential lookups: every
  // handshake arriving within a few milliseconds is resolved with one indexed query.
  private authQueue = new Map<string, Deferred<CredRow | undefined>[]>();
  private authTimer?: NodeJS.Timeout;

  private lookupCredentials(hashes: string[]) {
    return this.prisma.client.deviceCredential.findMany({
      where: { tokenHash: { in: hashes } },
      include: { device: { include: { organization: { select: { name: true, status: true } } } } },
    });
  }

  private findCredential(hash: string) {
    const d = deferred<CredRow | undefined>();
    const waiting = this.authQueue.get(hash);
    if (waiting) waiting.push(d);
    else this.authQueue.set(hash, [d]);
    if (this.authQueue.size >= 1000) void this.flushAuth();
    else this.authTimer ??= setTimeout(() => void this.flushAuth(), 5);
    return d.promise;
  }

  private async flushAuth() {
    clearTimeout(this.authTimer);
    this.authTimer = undefined;
    const batch = this.authQueue;
    this.authQueue = new Map();
    if (!batch.size) return;
    try {
      const rows = await this.lookupCredentials([...batch.keys()]);
      const byHash = new Map(rows.map((r) => [r.tokenHash, r]));
      for (const [h, ws] of batch) for (const w of ws) w.resolve(byHash.get(h));
    } catch (e) {
      for (const ws of batch.values()) for (const w of ws) w.reject(e);
    }
  }

  afterInit(ns: Namespace) {
    this.hub.ns = ns;
    ns.use(async (socket, next) => {
      try {
        const token = socket.handshake.auth?.token;
        if (typeof token !== 'string' || token.length < 20 || token.length > 200) return next(new Error('UNAUTHENTICATED'));
        const cred = await this.findCredential(pepperHash(token));
        if (!cred || cred.revokedAt || (cred.expiresAt && cred.expiresAt < new Date())) return next(new Error('CREDENTIAL_REVOKED'));
        const dv = cred.device;
        if (dv.status === 'REVOKED' || dv.deletedAt) return next(new Error('CREDENTIAL_REVOKED'));
        if (dv.status === 'DEACTIVATED') return next(new Error('DEVICE_DEACTIVATED'));
        if (dv.organization.status !== 'ACTIVE') return next(new Error('ORG_SUSPENDED'));
        socket.data.device = { id: dv.id, organizationId: dv.organizationId, name: dv.name, seq: dv.seq } satisfies DeviceIdentity;
        socket.data.orgName = dv.organization.name;
        socket.data.credId = cred.id;
        next();
      } catch (e) {
        this.log.error(`Auth error: ${(e as Error).message}`);
        next(new Error('SERVER_ERROR'));
      }
    });
  }

  private socketKey(s: Socket) {
    return `${env().INSTANCE_ID}:${s.id}`;
  }

  async handleConnection(socket: Socket) {
    const d: DeviceIdentity | undefined = socket.data.device;
    if (!d) return socket.disconnect(true);
    const room = this.hub.room(d.id);
    // One live connection per device: newer connection replaces older ones (any instance).
    // `except(socket.id)` matters with the Redis adapter, where the disconnect is applied
    // asynchronously and would otherwise also hit this new socket after it joins the room.
    this.hub.ns?.in(room).except(socket.id).disconnectSockets(true);
    await socket.join(room);

    let bucket = { start: Date.now(), n: 0 };
    const allow = () => {
      const now = Date.now();
      if (now - bucket.start > 10_000) bucket = { start: now, n: 0 };
      return ++bucket.n <= MAX_EVENTS_PER_10S;
    };
    const wrap = <T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, fn: (v: T) => Promise<unknown>) => async (raw: unknown, cb?: (r: unknown) => void) => {
      if (!allow()) return cb?.({ ok: false, error: 'RATE_LIMITED' });
      const p = schema.safeParse(raw);
      if (!p.success) return cb?.({ ok: false, error: 'INVALID_PAYLOAD' });
      try {
        await fn(p.data);
        cb?.({ ok: true });
      } catch (e) {
        this.log.error(`Handler error for ${d.id}: ${(e as Error).message}`);
        cb?.({ ok: false, error: 'SERVER_ERROR' });
      }
    };
    const key = this.socketKey(socket);
    socket.on(RT.ACK, wrap(ackSchema, (a) => this.ingest.ack(d, a)));
    socket.on(RT.STATE, wrap(stateReportSchema, (s) => this.ingest.state(d, s)));
    socket.on(RT.HEARTBEAT, wrap(heartbeatSchema, (h) => this.ingest.heartbeat(d, h, key)));

    const hello: HelloMessage = {
      version: PROTOCOL_VERSION,
      deviceId: d.id,
      organizationId: d.organizationId,
      organizationName: socket.data.orgName,
      screenCode: formatScreenCode(d.seq),
      name: d.name,
      heartbeatIntervalSec: env().HEARTBEAT_INTERVAL_SECONDS,
      serverTime: new Date().toISOString(),
    };
    // Marks the screen ONLINE (batched), then greets it, so a screen that has received HELLO is
    // always addressable. Its CURRENT valid assignment is then re-delivered as a fresh command
    // (never a replay of an old one) in the same flush.
    try {
      await this.ingest.connect(d, key, socket.data.credId);
    } catch (e) {
      this.log.error(`connect failed: ${(e as Error).message}`);
      return socket.disconnect(true);
    }
    socket.emit(RT.HELLO, hello);
  }

  async handleDisconnect(socket: Socket) {
    const d: DeviceIdentity | undefined = socket.data.device;
    if (!d) return;
    await this.ingest.disconnect(d, this.socketKey(socket)).catch(() => false);
  }
}
