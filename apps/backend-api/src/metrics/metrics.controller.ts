import { Controller, Get, Header, HttpStatus, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { env } from '../config/env';
import { Public } from '../auth/decorators';
import { AppError } from '../common/errors';
import { safeEqual } from '../common/crypto';
import { DeviceHub } from '../realtime/device-hub.service';
import { IngestService } from '../realtime/ingest.service';

/**
 * Prometheus metrics for this instance (text exposition format). Disabled unless METRICS_TOKEN is
 * set; scrape with `Authorization: Bearer <METRICS_TOKEN>`. Contains no customer data.
 */
@ApiExcludeController()
@Controller('metrics')
export class MetricsController {
  constructor(
    private readonly hub: DeviceHub,
    private readonly ingest: IngestService,
  ) {}

  @Public()
  @SkipThrottle()
  @Get()
  @Header('content-type', 'text/plain; version=0.0.4')
  metrics(@Req() req: Request) {
    const token = env().METRICS_TOKEN;
    const given = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (!token || !safeEqual(given, token)) throw new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Not found');
    const s = this.ingest.stats;
    const m = process.memoryUsage();
    const inst = `instance="${env().INSTANCE_ID}"`;
    const lines = [
      '# HELP scgp_device_sockets Screens connected to this instance.',
      '# TYPE scgp_device_sockets gauge',
      `scgp_device_sockets{${inst}} ${this.hub.localSocketCount()}`,
      '# HELP scgp_ingest_messages_total Device messages ingested, by kind.',
      '# TYPE scgp_ingest_messages_total counter',
      ...(['connects', 'disconnects', 'acks', 'states', 'heartbeats'] as const).map((k) => `scgp_ingest_messages_total{${inst},kind="${k}"} ${s[k]}`),
      '# HELP scgp_ingest_flushes_total Batched write cycles.',
      '# TYPE scgp_ingest_flushes_total counter',
      `scgp_ingest_flushes_total{${inst}} ${s.flushes}`,
      '# HELP scgp_ingest_errors_total Failed batched write cycles.',
      '# TYPE scgp_ingest_errors_total counter',
      `scgp_ingest_errors_total{${inst}} ${s.errors}`,
      '# HELP scgp_ingest_flush_ms Duration of the last and the slowest flush.',
      '# TYPE scgp_ingest_flush_ms gauge',
      `scgp_ingest_flush_ms{${inst},which="last"} ${s.lastFlushMs}`,
      `scgp_ingest_flush_ms{${inst},which="max"} ${s.maxFlushMs}`,
      '# HELP process_resident_memory_bytes Resident memory.',
      '# TYPE process_resident_memory_bytes gauge',
      `process_resident_memory_bytes{${inst}} ${m.rss}`,
      '# HELP nodejs_heap_used_bytes V8 heap in use.',
      '# TYPE nodejs_heap_used_bytes gauge',
      `nodejs_heap_used_bytes{${inst}} ${m.heapUsed}`,
      '# HELP process_uptime_seconds Uptime.',
      '# TYPE process_uptime_seconds gauge',
      `process_uptime_seconds{${inst}} ${Math.round(process.uptime())}`,
    ];
    return lines.join('\n') + '\n';
  }
}
