import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@screencast/database';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditEntry {
  organizationId?: string | null;
  actorType: 'USER' | 'DEVICE' | 'API_KEY' | 'SYSTEM';
  actorId?: string | null;
  actorLabel?: string | null;
  action: string;
  resourceType?: string;
  resourceId?: string;
  ip?: string;
  userAgent?: string;
  metadata?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  private readonly log = new Logger('Audit');
  constructor(private readonly prisma: PrismaService) {}

  /** Append-only audit record. Failures are logged but never break the business action. */
  async record(e: AuditEntry) {
    try {
      await this.prisma.client.auditLog.create({
        data: { ...e, userAgent: e.userAgent?.slice(0, 512) },
      });
    } catch (err) {
      this.log.error(`Failed to write audit log for ${e.action}: ${(err as Error).message}`);
    }
  }

  list(organizationId: string, page: number, pageSize: number) {
    return this.prisma.client.$transaction([
      this.prisma.client.auditLog.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.client.auditLog.count({ where: { organizationId } }),
    ]);
  }
}
