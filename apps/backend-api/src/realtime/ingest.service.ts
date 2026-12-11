import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { TargetState } from '@screencast/database';
import { formatScreenCode, RT, type Ack, type Heartbeat, type StateReport } from '@screencast/shared-types';
import { env } from '../config/env';
import { deferred, groupBy, type Deferred } from '../common/batch';
import { PrismaService } from '../prisma/prisma.service';
import { AdminEvents } from './admin-events.service';
import { CommandDispatcher } from './dispatcher.service';
import { BroadcastsService, LIVE_TARGET_STATES } from '../broadcasts/broadcasts.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { DeviceIdentity } from './presence.service';

const STATE_TO_TARGET: Partial<Record<StateReport['state'], TargetState>> = {
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  BUFFERING: 'BUFFERING',
  ENDED: 'COMPLETED',
  ERROR: 'FAILED',
};
const ACTIVE_PLAYBACK = ['PLAYING', 'PAUSED', 'BUFFERING', 'LOADING', 'READY'];
const TERMINAL_NEXT = new Set<TargetState>(['COMPLETED', 'FAILED']);
const HEALTH_REPORT_EVERY_MS = 5 * 60_000;
const MAX_BATCH = 2000;
const COMMAND_CACHE_MAX = 20_000;

interface LiveRow {
  playbackState: string;
  currentBroadcastId: string | null;
  lastErrorCode: string | null;
  lastError: string | null;
}
interface OpenSession {
  id: string;
  broadcastId: string;
  startedAt: Date;
}
interface CachedCommand {
  id: string;
  organizationId: string;
  broadcastId: string | null;
  type: string;
  issuedAt: Date;
}

type ConnectItem = { d: DeviceIdentity; key: string; credId: string; done: Deferred };
type DisconnectItem = { d: DeviceIdentity; key: string; done: Deferred<boolean> };
type AckItem = { d: DeviceIdentity; ack: Ack; at: Date; done: Deferred };
type StateItem = { d: DeviceIdentity; r: StateReport; at: Date; done: Deferred };
type HeartbeatItem = { d: DeviceIdentity; hb: Heartbeat; key: string; at: Date; done: Deferred };

function quality(rtt?: number) {
  if (rtt === undefined) return null;
  if (rtt < 150) return 'good';
  if (rtt < 500) return 'fair';
  return 'poor';
}

/**
 * Batched ingestion of everything screens send (connects, disconnects, acknowledgements, state
 * reports, heartbeats). Messages are queued and written in set-based statements every few
 * milliseconds, so database round-trips grow with the number of flushes rather than the number
 * of screens. Order is preserved per screen: a flush processes connects, then acks, then state
 * reports, then heartbeats, then disconnects, and flushes never overlap.
 *
 * Device acknowledgements and state reports remain the ONLY source of playback truth.
 */
@Injectable()
export class IngestService implements OnModuleDestroy {
  private readonly log = new Logger('Ingest');
  private connects: ConnectItem[] = [];
  private disconnects: DisconnectItem[] = [];
  private acks: AckItem[] = [];
  private states: StateItem[] = [];
  private heartbeats: HeartbeatItem[] = [];
  private timer?: NodeJS.Timeout;
  private flushing = false;
  private closed = false;

  // Per-instance caches. A screen is connected to exactly one instance at a time; caches are
  // reset on (re)connect and dropped on disconnect.
  private live = new Map<string, LiveRow>();
  private sessions = new Map<string, OpenSession[]>();
  private meta = new Map<string, string>();
  private lastHealth = new Map<string, number>();
  private commands = new Map<string, CachedCommand>();

  /** Counters exposed on /system/health/details for operators and load tests. */
  readonly stats = { flushes: 0, connects: 0, disconnects: 0, acks: 0, states: 0, heartbeats: 0, errors: 0, lastFlushMs: 0, maxFlushMs: 0 };

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: AdminEvents,
    private readonly dispatcher: CommandDispatcher,
    private readonly broadcasts: BroadcastsService,
    private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.prisma.client;
  }

  async onModuleDestroy() {
    this.closed = true;
    clearTimeout(this.timer);
    await this.drain();
  }

  // ── enqueue API ─────────────────────────────────────────────
  connect(d: DeviceIdentity, key: string, credId: string) {
    return this.push(this.connects, { d, key, credId, done: deferred() });
  }
  disconnect(d: DeviceIdentity, key: string) {
    return this.push(this.disconnects, { d, key, done: deferred<boolean>() });
  }
  ack(d: DeviceIdentity, ack: Ack) {
    return this.push(this.acks, { d, ack, at: new Date(), done: deferred() });
  }
  state(d: DeviceIdentity, r: StateReport) {
    return this.push(this.states, { d, r, at: new Date(), done: deferred() });
  }
  heartbeat(d: DeviceIdentity, hb: Heartbeat, key: string) {
    return this.push(this.heartbeats, { d, hb, key, at: new Date(), done: deferred() });
  }

  /** Waits until everything queued so far has been written (used by tests and shutdown). */
  async drain() {
    while (this.pending() || this.flushing) {
      if (!this.flushing) await this.run();
      else await new Promise((r) => setTimeout(r, 5));
    }
  }

  private push<T extends { done: Deferred<any> }>(queue: T[], item: T): Promise<any> {
    queue.push(item);
    if (queue.length >= MAX_BATCH) setImmediate(() => void this.run());
    else if (!this.timer && !this.flushing) this.timer = setTimeout(() => void this.run(), env().INGEST_FLUSH_MS);
    return item.done.promise;
  }

  private pending() {
    return this.connects.length + this.disconnects.length + this.acks.length + this.states.length + this.heartbeats.length;
  }

  private async run() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.pending()) {
        const t0 = performance.now();
        const c = this.connects.splice(0, MAX_BATCH);
        const a = this.acks.splice(0, MAX_BATCH);
        const s = this.states.splice(0, MAX_BATCH);
        const h = this.heartbeats.splice(0, MAX_BATCH);
        const x = this.disconnects.splice(0, MAX_BATCH);
        await this.step('connects', c, () => this.flushConnects(c));
        await this.step('acks', a, () => this.flushAcks(a));
        await this.step('states', s, () => this.flushStates(s));
        await this.step('heartbeats', h, () => this.flushHeartbeats(h));
        await this.step('disconnects', x, () => this.flushDisconnects(x));
        const ms = performance.now() - t0;
        this.stats.flushes++;
        this.stats.lastFlushMs = Math.round(ms);
        this.stats.maxFlushMs = Math.max(this.stats.maxFlushMs, Math.round(ms));
      }
    } finally {
      this.flushing = false;
      if (this.pending() && !this.closed) this.timer = setTimeout(() => void this.run(), env().INGEST_FLUSH_MS);
    }
  }

  private async step<T extends { done: Deferred<any> }>(name: string, items: T[], fn: () => Promise<void>) {
    if (!items.length) return;
    try {
      await fn();
    } catch (e) {
      this.stats.errors++;
      this.log.error(`${name} flush failed (${items.length} item(s)): ${(e as Error).message}`);
      for (const it of items) it.done.reject(e);
    }
  }

  private emitPerOrg(event: string, rows: { organizationId: string }[], payload: (orgRows: { organizationId: string }[]) => object) {
    for (const [org, list] of groupBy(rows, (r) => r.organizationId)) this.events.emitToOrg(org, event, payload(list));
  }

  // ── connects ────────────────────────────────────────────────
  private async flushConnects(items: ConnectItem[]) {
    const latest = new Map<string, ConnectItem>();
    for (const it of items) latest.set(it.d.id, it);
    const list = [...latest.values()];
    const now = new Date();
    const rows = await this.db.$queryRaw<{ device_id: string; playback_state: string; current_broadcast_id: string | null; last_error_code: string | null; last_error: string | null }[]>`
      INSERT INTO device_status (device_id, organization_id, connection, last_connected_at, last_heartbeat_at, gateway_instance, updated_at)
      SELECT u.id, u.org, 'ONLINE'::"ConnectionState", ${now}::timestamptz, ${now}::timestamptz, u.key, ${now}::timestamptz
      FROM unnest(${list.map((i) => i.d.id)}::uuid[], ${list.map((i) => i.d.organizationId)}::uuid[], ${list.map((i) => i.key)}::text[]) AS u(id, org, key)
      ON CONFLICT (device_id) DO UPDATE SET connection = 'ONLINE', last_connected_at = EXCLUDED.last_connected_at,
        last_heartbeat_at = EXCLUDED.last_heartbeat_at, gateway_instance = EXCLUDED.gateway_instance, updated_at = EXCLUDED.updated_at
      RETURNING device_id, playback_state::text, current_broadcast_id, last_error_code, last_error`;
    for (const r of rows) {
      this.live.set(r.device_id, { playbackState: r.playback_state, currentBroadcastId: r.current_broadcast_id, lastErrorCode: r.last_error_code, lastError: r.last_error });
      this.sessions.delete(r.device_id);
      this.meta.delete(r.device_id);
    }
    await this.db.$executeRaw`UPDATE device_credentials SET last_used_at = ${now}::timestamptz WHERE id = ANY(${list.map((i) => i.credId)}::uuid[])`;
    this.stats.connects += items.length;
    this.emitPerOrg(RT.DEVICE_STATUS, list.map((i) => i.d), (l) => ({ connection: 'ONLINE', count: l.length, deviceId: l.length === 1 ? (l[0] as DeviceIdentity).id : undefined, at: now }));
    for (const it of items) it.done.resolve();
    // Re-deliver each screen's CURRENT valid assignment as fresh commands (never a replay).
    await this.broadcasts.syncDevices(list.map((i) => i.d)).catch((e) => this.log.error(`reconnect sync failed: ${(e as Error).message}`));
  }

  // ── acknowledgements ────────────────────────────────────────
  private async loadCommands(ids: string[]) {
    const missing = [...new Set(ids)].filter((id) => !this.commands.has(id));
    if (missing.length) {
      const rows = await this.db.broadcastCommand.findMany({ where: { id: { in: missing } }, select: { id: true, organizationId: true, broadcastId: true, type: true, issuedAt: true } });
      for (const r of rows) {
        if (this.commands.size >= COMMAND_CACHE_MAX) this.commands.delete(this.commands.keys().next().value!);
        this.commands.set(r.id, r);
      }
    }
  }

  private async flushAcks(items: AckItem[]) {
    await this.loadCommands(items.map((i) => i.ack.messageId));
    const seen = new Set<string>();
    const valid: (AckItem & { cmd: CachedCommand })[] = [];
    for (const it of items) {
      const cmd = this.commands.get(it.ack.messageId);
      const k = `${it.ack.messageId}|${it.d.id}|${it.ack.status}`;
      if (!cmd || cmd.organizationId !== it.d.organizationId || seen.has(k)) continue;
      seen.add(k);
      valid.push({ ...it, cmd });
    }
    if (valid.length) {
      const inserted = await this.db.$queryRaw<{ command_id: string; device_id: string; status: string }[]>`
        INSERT INTO command_acknowledgements (id, command_id, device_id, organization_id, status, error_code, error_message, latency_ms, device_time, received_at)
        SELECT u.id, u.cmd, u.dev, u.org, u.status::"AckStatus", u.code, u.msg, u.lat, u.dt, u.at
        FROM unnest(${valid.map(() => randomUUID())}::uuid[], ${valid.map((v) => v.cmd.id)}::uuid[], ${valid.map((v) => v.d.id)}::uuid[],
          ${valid.map((v) => v.d.organizationId)}::uuid[], ${valid.map((v) => v.ack.status)}::text[], ${valid.map((v) => v.ack.errorCode ?? null)}::text[],
          ${valid.map((v) => v.ack.errorMessage ?? null)}::text[], ${valid.map((v) => Math.max(0, v.at.getTime() - v.cmd.issuedAt.getTime()))}::int[],
          ${valid.map((v) => (v.ack.deviceTime ? new Date(v.ack.deviceTime).toISOString() : null))}::timestamptz[], ${valid.map((v) => v.at.toISOString())}::timestamptz[])
          AS u(id, cmd, dev, org, status, code, msg, lat, dt, at)
        ON CONFLICT (command_id, device_id, status) DO NOTHING
        RETURNING command_id, device_id, status::text`;
      const fresh = new Set(inserted.map((r) => `${r.command_id}|${r.device_id}|${r.status}`));
      const now = new Date();
      const received = new Map<string, string[]>();
      const failures = new Map<string, { bid: string; state: TargetState; code: string; msg: string | null; devs: string[] }>();
      const errors = new Map<string, { bid: string; code: string; msg: string; devs: string[] }>();
      const touched = new Map<string, string>(); // broadcastId -> organizationId
      for (const v of valid) {
        if (!fresh.has(`${v.cmd.id}|${v.d.id}|${v.ack.status}`) || !v.cmd.broadcastId) continue;
        // A duplicate rejection means the device already processed the command: not a failure.
        if (v.ack.errorCode === 'COMMAND_DUPLICATE') continue;
        const bid = v.cmd.broadcastId;
        touched.set(bid, v.d.organizationId);
        if (v.ack.status === 'RECEIVED') {
          const l = received.get(bid);
          if (l) l.push(v.d.id);
          else received.set(bid, [v.d.id]);
        } else if (v.ack.status === 'REJECTED' || v.ack.status === 'FAILED') {
          const code = v.ack.errorCode ?? 'UNKNOWN';
          if (v.cmd.type === 'LOAD') {
            const state: TargetState = code === 'UNSUPPORTED_PROVIDER' || code === 'UNSUPPORTED_CAPABILITY' ? 'UNSUPPORTED' : 'FAILED';
            const k = `${bid}|${state}|${code}|${v.ack.errorMessage ?? ''}`;
            const g = failures.get(k) ?? { bid, state, code, msg: v.ack.errorMessage ?? null, devs: [] };
            g.devs.push(v.d.id);
            failures.set(k, g);
          } else {
            const msg = v.ack.errorMessage ?? `${v.cmd.type} failed`;
            const k = `${bid}|${code}|${msg}`;
            const g = errors.get(k) ?? { bid, code, msg, devs: [] };
            g.devs.push(v.d.id);
            errors.set(k, g);
          }
        }
      }
      for (const [bid, devs] of received) {
        await this.db.broadcastTarget.updateMany({ where: { broadcastId: bid, deviceId: { in: devs }, state: { in: ['PENDING', 'OFFLINE'] } }, data: { state: 'DELIVERED', deliveredAt: now } });
        await this.db.broadcastTarget.updateMany({ where: { broadcastId: bid, deviceId: { in: devs }, deliveredAt: null }, data: { deliveredAt: now } });
      }
      const completionCheck = new Set<string>();
      for (const g of failures.values()) {
        await this.db.broadcastTarget.updateMany({ where: { broadcastId: g.bid, deviceId: { in: g.devs }, state: { in: LIVE_TARGET_STATES } }, data: { state: g.state, lastErrorCode: g.code, lastError: g.msg } });
        completionCheck.add(g.bid);
      }
      for (const g of errors.values()) {
        await this.db.broadcastTarget.updateMany({ where: { broadcastId: g.bid, deviceId: { in: g.devs } }, data: { lastErrorCode: g.code, lastError: g.msg } });
      }
      for (const bid of completionCheck) await this.broadcasts.checkCompletion(bid);
      for (const [bid, org] of touched) this.events.emitToOrg(org, RT.TARGET_UPDATE, { broadcastId: bid });
    }
    this.stats.acks += items.length;
    for (const it of items) it.done.resolve();
  }

  // ── state reports ───────────────────────────────────────────
  private async flushStates(items: StateItem[]) {
    const devIds = [...new Set(items.map((i) => i.d.id))];
    const unknown = devIds.filter((id) => !this.live.has(id));
    if (unknown.length) {
      const rows = await this.db.deviceLiveStatus.findMany({ where: { deviceId: { in: unknown } }, select: { deviceId: true, playbackState: true, currentBroadcastId: true, lastErrorCode: true, lastError: true } });
      for (const r of rows) this.live.set(r.deviceId, r);
    }

    // Screens claiming to show a broadcast they are no longer assigned to (e.g. it ended while
    // they were offline) are told to stop instead of letting expired content continue.
    const claims = items.filter((i) => i.r.broadcastId && ACTIVE_PLAYBACK.includes(i.r.state));
    if (claims.length) {
      const now = new Date();
      const validRows = await this.db.broadcastTarget.findMany({
        where: {
          deviceId: { in: [...new Set(claims.map((c) => c.d.id))] },
          broadcastId: { in: [...new Set(claims.map((c) => c.r.broadcastId!))] },
          state: { in: LIVE_TARGET_STATES },
          broadcast: { status: { in: ['ACTIVE', 'PAUSED'] }, OR: [{ scheduledEndAt: null }, { scheduledEndAt: { gt: now } }] },
        },
        select: { deviceId: true, broadcastId: true },
      });
      const ok = new Set(validRows.map((r) => `${r.deviceId}|${r.broadcastId}`));
      const stale = new Map<string, { org: string; devs: Set<string> }>();
      for (const c of claims) {
        if (ok.has(`${c.d.id}|${c.r.broadcastId}`)) continue;
        const g = stale.get(c.r.broadcastId!) ?? { org: c.d.organizationId, devs: new Set<string>() };
        g.devs.add(c.d.id);
        stale.set(c.r.broadcastId!, g);
      }
      for (const [bid, g] of stale) {
        await this.dispatcher.issue({ organizationId: g.org, type: 'STOP', scope: g.devs.size === 1 ? 'DEVICE' : 'BROADCAST', broadcastId: bid, deviceIds: [...g.devs], payload: { reason: 'Broadcast is no longer active for this screen' } });
      }
    }

    // Open playback sessions for screens whose state changes in this batch.
    const needSessions = devIds.filter((id) => !this.sessions.has(id));
    if (needSessions.length) {
      const open = await this.db.playbackSession.findMany({ where: { deviceId: { in: needSessions }, endedAt: null, broadcastId: { not: null } }, select: { id: true, deviceId: true, broadcastId: true, startedAt: true }, orderBy: { startedAt: 'asc' } });
      for (const id of needSessions) this.sessions.set(id, []);
      for (const s of open) this.sessions.get(s.deviceId)!.push({ id: s.id, broadcastId: s.broadcastId!, startedAt: s.startedAt });
    }

    const sessionCreates: { id: string; organizationId: string; deviceId: string; broadcastId: string; startedAt: Date }[] = [];
    const sessionEnds: { id: string; endedAt: Date; reason: string; secs: number }[] = [];
    const playbackEvents: { organizationId: string; deviceId: string; broadcastId: string | null; sessionId: string | null; state: StateReport['state']; positionSeconds: number | null; errorCode?: string; errorMessage?: string; deviceTime: Date | null; occurredAt: Date }[] = [];
    const finalRow = new Map<string, { row: LiveRow; pos: number | null; vol: number | null; muted: boolean | null; idx: number | null; fb: boolean }>();
    // Per (screen, broadcast): last target state reached in this batch, and whether PLAYING was seen.
    const targetOps = new Map<string, { dev: string; bid: string; org: string; next?: TargetState; code?: string | null; msg?: string | null; playing: boolean; terminal: boolean }>();

    for (const { d, r, at } of items) {
      const prev = this.live.get(d.id);
      const bid = r.broadcastId ?? null;
      const row: LiveRow = {
        playbackState: r.state,
        currentBroadcastId: r.state === 'IDLE' ? null : bid,
        // Errors (and blocking warnings such as AUTOPLAY_BLOCKED) are kept until playback resumes.
        lastErrorCode: r.errorCode ?? (r.state === 'ERROR' ? 'UNKNOWN' : r.state === 'PLAYING' ? null : (prev?.lastErrorCode ?? null)),
        lastError: r.errorCode || r.state === 'ERROR' ? (r.errorMessage ?? null) : r.state === 'PLAYING' ? null : (prev?.lastError ?? null),
      };
      if (prev?.playbackState !== r.state || prev?.currentBroadcastId !== bid) {
        let sessionId: string | null = null;
        if (bid) {
          const list = this.sessions.get(d.id)!;
          const idx = list.map((s) => s.broadcastId).lastIndexOf(bid);
          const open = idx >= 0 ? list[idx] : undefined;
          if (r.state === 'PLAYING' && !open) {
            const s = { id: randomUUID(), broadcastId: bid, startedAt: at };
            list.push(s);
            sessionCreates.push({ id: s.id, organizationId: d.organizationId, deviceId: d.id, broadcastId: bid, startedAt: at });
            sessionId = s.id;
          } else if (open && ['ENDED', 'ERROR', 'IDLE'].includes(r.state)) {
            list.splice(idx, 1);
            sessionEnds.push({ id: open.id, endedAt: at, reason: r.state.toLowerCase(), secs: Math.round((at.getTime() - open.startedAt.getTime()) / 1000) });
            sessionId = open.id;
          } else sessionId = open?.id ?? null;
        }
        playbackEvents.push({ organizationId: d.organizationId, deviceId: d.id, broadcastId: bid, sessionId, state: r.state, positionSeconds: r.positionSeconds ?? null, errorCode: r.errorCode, errorMessage: r.errorMessage, deviceTime: r.deviceTime ? new Date(r.deviceTime) : null, occurredAt: at });
      }
      this.live.set(d.id, row);
      const before = finalRow.get(d.id);
      finalRow.set(d.id, {
        row,
        idx: r.itemIndex ?? null,
        fb: !!r.fallbackActive,
        pos: r.positionSeconds ?? null,
        vol: r.volume === null || r.volume === undefined ? (before?.vol ?? null) : Math.round(r.volume),
        muted: r.muted ?? before?.muted ?? null,
      });

      // An error the player is recovering from (retry, next playlist item, fallback) is not final.
      const next = bid && !(r.state === 'ERROR' && r.recovering) ? STATE_TO_TARGET[r.state] : undefined;
      if (bid && next) {
        const k = `${d.id}|${bid}`;
        const op = targetOps.get(k) ?? { dev: d.id, bid, org: d.organizationId, playing: false, terminal: false };
        if (!op.terminal) {
          op.next = next;
          op.code = next === 'FAILED' ? (r.errorCode ?? 'UNKNOWN') : null;
          op.msg = next === 'FAILED' ? (r.errorMessage ?? null) : null;
          if (next === 'PLAYING') op.playing = true;
          if (TERMINAL_NEXT.has(next)) op.terminal = true;
        }
        targetOps.set(k, op);
      }
    }

    if (sessionCreates.length) await this.db.playbackSession.createMany({ data: sessionCreates });
    if (sessionEnds.length) {
      await this.db.$executeRaw`
        UPDATE playback_sessions s SET ended_at = u.ended, end_reason = u.reason, playing_seconds = u.secs
        FROM unnest(${sessionEnds.map((e) => e.id)}::uuid[], ${sessionEnds.map((e) => e.endedAt.toISOString())}::timestamptz[], ${sessionEnds.map((e) => e.reason)}::text[], ${sessionEnds.map((e) => e.secs)}::int[]) AS u(id, ended, reason, secs)
        WHERE s.id = u.id`;
    }
    if (playbackEvents.length) await this.db.playbackEvent.createMany({ data: playbackEvents });

    const f = [...finalRow.entries()];
    const now = new Date();
    await this.db.$executeRaw`
      UPDATE device_status s SET playback_state = u.ps::"PlaybackState", current_broadcast_id = u.bid, position_seconds = u.pos,
        volume = COALESCE(u.vol, s.volume), muted = COALESCE(u.muted, s.muted), last_error_code = u.code, last_error = u.err, playlist_index = u.idx, fallback_active = u.fb, updated_at = ${now}::timestamptz
      FROM unnest(${f.map(([id]) => id)}::uuid[], ${f.map(([, v]) => v.row.playbackState)}::text[], ${f.map(([, v]) => v.row.currentBroadcastId)}::uuid[],
        ${f.map(([, v]) => v.pos)}::float8[], ${f.map(([, v]) => v.vol)}::int[], ${f.map(([, v]) => v.muted)}::bool[],
        ${f.map(([, v]) => v.row.lastErrorCode)}::text[], ${f.map(([, v]) => v.row.lastError)}::text[], ${f.map(([, v]) => v.idx)}::int[], ${f.map(([, v]) => v.fb)}::bool[]) AS u(id, ps, bid, pos, vol, muted, code, err, idx, fb)
      WHERE s.device_id = u.id`;

    // Target state transitions, grouped into set-based updates.
    const groups = new Map<string, { bid: string; next: TargetState; code: string | null; msg: string | null; devs: string[] }>();
    const playingByBid = new Map<string, string[]>();
    const orgOf = new Map<string, string>();
    for (const op of targetOps.values()) {
      orgOf.set(op.bid, op.org);
      const k = `${op.bid}|${op.next}|${op.code ?? ''}|${op.msg ?? ''}`;
      const g = groups.get(k) ?? { bid: op.bid, next: op.next!, code: op.code ?? null, msg: op.msg ?? null, devs: [] };
      g.devs.push(op.dev);
      groups.set(k, g);
      if (op.playing) {
        const l = playingByBid.get(op.bid) ?? [];
        l.push(op.dev);
        playingByBid.set(op.bid, l);
      }
    }
    const changed = new Set<string>();
    const completion = new Set<string>();
    for (const [bid, devs] of playingByBid) {
      await this.db.broadcastTarget.updateMany({ where: { broadcastId: bid, deviceId: { in: devs }, playbackConfirmedAt: null }, data: { playbackConfirmedAt: now } });
      await this.db.broadcastTarget.updateMany({ where: { broadcastId: bid, deviceId: { in: devs }, deliveredAt: null }, data: { deliveredAt: now } });
    }
    for (const g of groups.values()) {
      const data: Record<string, unknown> = { state: g.next };
      if (g.next === 'COMPLETED') data.completedAt = now;
      if (g.next === 'FAILED') Object.assign(data, { lastErrorCode: g.code ?? 'UNKNOWN', lastError: g.msg });
      const res = await this.db.broadcastTarget.updateMany({ where: { broadcastId: g.bid, deviceId: { in: g.devs }, state: { in: LIVE_TARGET_STATES } }, data });
      if (res.count) {
        changed.add(g.bid);
        if (TERMINAL_NEXT.has(g.next)) completion.add(g.bid);
      }
    }
    for (const bid of completion) await this.broadcasts.checkCompletion(bid);
    for (const bid of changed) this.events.emitToOrg(orgOf.get(bid)!, RT.TARGET_UPDATE, { broadcastId: bid });
    this.emitPerOrg(RT.DEVICE_STATUS, items.map((i) => i.d), (l) => ({ count: l.length }));
    this.stats.states += items.length;
    for (const it of items) it.done.resolve();
  }

  // ── heartbeats ──────────────────────────────────────────────
  private async flushHeartbeats(items: HeartbeatItem[]) {
    const latest = new Map<string, HeartbeatItem>();
    for (const it of items) latest.set(it.d.id, it);
    const list = [...latest.values()];
    const now = new Date();
    await this.db.$executeRaw`
      UPDATE device_status s SET last_heartbeat_at = ${now}::timestamptz, connection = 'ONLINE',
        gateway_instance = COALESCE(s.gateway_instance, u.key),
        rtt_ms = COALESCE(u.rtt, s.rtt_ms), connection_quality = COALESCE(u.q, s.connection_quality),
        position_seconds = COALESCE(u.pos, s.position_seconds), updated_at = ${now}::timestamptz
      FROM unnest(${list.map((i) => i.d.id)}::uuid[], ${list.map((i) => i.key)}::text[], ${list.map((i) => (i.hb.rttMs !== undefined ? Math.round(i.hb.rttMs) : null))}::int[],
        ${list.map((i) => quality(i.hb.rttMs))}::text[], ${list.map((i) => i.hb.positionSeconds ?? null)}::float8[]) AS u(id, key, rtt, q, pos)
      WHERE s.device_id = u.id`;

    const metaChanged = list.filter((i) => {
      if (!i.hb.playerVersion && !i.hb.resolution) return false;
      const sig = `${i.hb.playerVersion ?? ''}|${i.hb.resolution ?? ''}`;
      if (this.meta.get(i.d.id) === sig) return false;
      this.meta.set(i.d.id, sig);
      return true;
    });
    if (metaChanged.length) {
      await this.db.$executeRaw`
        UPDATE devices d SET player_version = COALESCE(u.pv, d.player_version), software_version = COALESCE(u.pv, d.software_version),
          resolution = COALESCE(u.res, d.resolution), updated_at = ${now}::timestamptz
        FROM unnest(${metaChanged.map((i) => i.d.id)}::uuid[], ${metaChanged.map((i) => i.hb.playerVersion ?? null)}::text[], ${metaChanged.map((i) => i.hb.resolution ?? null)}::text[]) AS u(id, pv, res)
        WHERE d.id = u.id`;
    }
    const reports = list.filter((i) => now.getTime() - (this.lastHealth.get(i.d.id) ?? 0) > HEALTH_REPORT_EVERY_MS);
    if (reports.length) {
      for (const i of reports) this.lastHealth.set(i.d.id, now.getTime());
      await this.db.deviceHealthReport.createMany({
        data: reports.map((i) => ({ deviceId: i.d.id, organizationId: i.d.organizationId, rttMs: i.hb.rttMs !== undefined ? Math.round(i.hb.rttMs) : null, playerVersion: i.hb.playerVersion, resolution: i.hb.resolution, payload: { state: i.hb.state ?? null } })),
      });
    }
    this.stats.heartbeats += items.length;
    for (const it of items) it.done.resolve();
  }

  // ── disconnects ─────────────────────────────────────────────
  private async flushDisconnects(items: DisconnectItem[]) {
    const now = new Date();
    // Only marks OFFLINE where this socket is still the registered one (a newer connection wins).
    const rows = await this.db.$queryRaw<{ device_id: string }[]>`
      UPDATE device_status s SET connection = 'OFFLINE', last_disconnected_at = ${now}::timestamptz, gateway_instance = NULL, updated_at = ${now}::timestamptz
      FROM unnest(${items.map((i) => i.d.id)}::uuid[], ${items.map((i) => i.key)}::text[]) AS u(id, key)
      WHERE s.device_id = u.id AND s.gateway_instance = u.key
      RETURNING s.device_id`;
    const off = new Set(rows.map((r) => r.device_id));
    const offItems = items.filter((i) => off.has(i.d.id));
    for (const i of offItems) {
      this.live.delete(i.d.id);
      this.sessions.delete(i.d.id);
      this.meta.delete(i.d.id);
      this.lastHealth.delete(i.d.id);
    }
    this.stats.disconnects += items.length;
    this.emitPerOrg(RT.DEVICE_STATUS, offItems.map((i) => i.d), (l) => ({ connection: 'OFFLINE', count: l.length, at: now }));
    for (const it of items) it.done.resolve(off.has(it.d.id));
    if (offItems.length) await this.notifyDisconnects(offItems.map((i) => i.d)).catch((e) => this.log.error(`disconnect notification failed: ${(e as Error).message}`));
  }

  /** Warns admins when screens drop off while assigned to a running broadcast (one notice per org per flush). */
  private async notifyDisconnects(devices: DeviceIdentity[]) {
    const active = await this.db.broadcastTarget.findMany({
      where: { deviceId: { in: [...new Set(devices.map((d) => d.id))] }, state: { in: ['DELIVERED', 'PLAYING', 'PAUSED', 'BUFFERING'] }, broadcast: { status: { in: ['ACTIVE', 'PAUSED'] } } },
      select: { deviceId: true, broadcastId: true, organizationId: true, broadcast: { select: { name: true } } },
    });
    const byDevice = new Map(devices.map((d) => [d.id, d]));
    for (const [org, list] of groupBy(active, (a) => a.organizationId)) {
      if (list.length === 1) {
        const a = list[0];
        const d = byDevice.get(a.deviceId)!;
        await this.notifications.notifyOrg(org, {
          type: 'device.disconnected',
          severity: 'WARNING',
          title: `${formatScreenCode(d.seq)} ${d.name} disconnected`,
          body: `It was assigned to "${a.broadcast.name}". Playback may continue locally; status will update when it reconnects.`,
          data: { deviceId: d.id, broadcastId: a.broadcastId },
        });
      } else {
        const names = [...new Set(list.map((a) => a.broadcast.name))];
        await this.notifications.notifyOrg(org, {
          type: 'device.disconnected',
          severity: 'WARNING',
          title: `${list.length} screens disconnected during broadcasts`,
          body: `Affected: ${names.slice(0, 3).map((n) => `"${n}"`).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}. Playback may continue locally; status will update when they reconnect.`,
          data: { count: list.length, broadcastIds: [...new Set(list.map((a) => a.broadcastId))].slice(0, 20) },
        });
      }
    }
  }
}
