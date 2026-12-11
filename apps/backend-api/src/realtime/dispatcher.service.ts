import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PROTOCOL_VERSION, RT, type CommandEnvelope, type CommandPayload, type CommandType } from '@screencast/shared-types';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { DeviceHub } from './device-hub.service';

export interface IssueParams {
  organizationId: string;
  type: CommandType;
  scope: 'DEVICE' | 'BROADCAST' | 'GROUP' | 'ORGANIZATION';
  broadcastId?: string;
  deviceIds: string[];
  payload: CommandPayload;
  issuedById?: string | null;
  ttlSeconds?: number;
  correlationId?: string;
}

/**
 * Creates the authoritative command record and fans the versioned envelope out to each device's
 * private room. Commands are NEVER queued for offline devices: on reconnect the device receives
 * a freshly issued command describing its CURRENT valid assignment instead.
 */
@Injectable()
export class CommandDispatcher {
  private readonly log = new Logger('Dispatcher');
  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: DeviceHub,
  ) {}

  private ttlCache = new Map<string, { ttl: number; at: number }>();
  /** Organization's command lifetime setting (cached for a minute), else the platform default. */
  private async orgTtl(organizationId: string) {
    const hit = this.ttlCache.get(organizationId);
    if (hit && Date.now() - hit.at < 60_000) return hit.ttl;
    const s = await this.prisma.client.organizationSetting.findUnique({ where: { organizationId }, select: { commandTtlSeconds: true } });
    const ttl = s?.commandTtlSeconds ?? env().COMMAND_TTL_SECONDS;
    this.ttlCache.set(organizationId, { ttl, at: Date.now() });
    return ttl;
  }

  async issue(p: IssueParams) {
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + (p.ttlSeconds ?? (await this.orgTtl(p.organizationId))) * 1000);
    const id = randomUUID();
    const correlationId = p.correlationId ?? randomUUID();
    // Single array parameter: works for 1 or 100,000 recipients without hitting bind limits.
    const online = p.deviceIds.length
      ? await this.prisma.client.$queryRaw<{ device_id: string }[]>`SELECT device_id FROM device_status WHERE connection = 'ONLINE' AND device_id = ANY(${p.deviceIds}::uuid[])`
      : [];
    const onlineIds = new Set(online.map((o) => o.device_id));
    await this.prisma.client.broadcastCommand.create({
      data: {
        id,
        organizationId: p.organizationId,
        broadcastId: p.broadcastId,
        deviceId: p.deviceIds.length === 1 ? p.deviceIds[0] : null,
        scope: p.scope,
        type: p.type,
        payload: p.payload as object,
        correlationId,
        issuedAt,
        expiresAt,
        issuedById: p.issuedById ?? null,
        recipientCount: p.deviceIds.length,
        sentCount: onlineIds.size,
      },
    });
    const base: Omit<CommandEnvelope, 'deviceId'> = {
      messageId: id,
      version: PROTOCOL_VERSION,
      type: p.type,
      organizationId: p.organizationId,
      broadcastId: p.broadcastId,
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      correlationId,
      payload: p.payload,
    };
    const targets = p.deviceIds.filter((d) => onlineIds.has(d));
    await this.hub.fanout(RT.COMMAND, base as Record<string, unknown>, targets);
    this.log.debug(`${p.type} ${id} -> ${targets.length}/${p.deviceIds.length} online devices`);
    return { commandId: id, recipients: p.deviceIds.length, sent: targets.length, onlineIds };
  }
}
