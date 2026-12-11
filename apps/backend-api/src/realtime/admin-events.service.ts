import { Injectable } from '@nestjs/common';

/**
 * Pushes change events to admin dashboards subscribed to their organization's room.
 * Dashboards use these as invalidation hints and re-fetch aggregated data, so we never
 * stream per-device firehoses to browsers.
 */
export interface AdminChannel {
  to(room: string): { emit(event: string, payload: unknown): unknown };
}

@Injectable()
export class AdminEvents {
  private ns: AdminChannel | null = null;
  /** The /admin namespace in API instances, or a Redis emitter for it in background workers. */
  attach(ns: AdminChannel) {
    this.ns = ns;
  }
  emitToOrg(organizationId: string, event: string, payload: unknown) {
    this.ns?.to(`org:${organizationId}`).emit(event, payload);
  }
}
