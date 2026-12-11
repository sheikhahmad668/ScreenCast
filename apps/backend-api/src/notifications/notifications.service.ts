import { Injectable } from '@nestjs/common';
import type { Prisma } from '@screencast/database';
import { PrismaService } from '../prisma/prisma.service';
import { AdminEvents } from '../realtime/admin-events.service';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: AdminEvents,
  ) {}

  async notifyOrg(organizationId: string, n: { type: string; severity?: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR'; title: string; body?: string; data?: Prisma.InputJsonValue }) {
    const created = await this.prisma.client.notification.create({ data: { organizationId, ...n } });
    this.events.emitToOrg(organizationId, 'notification', created);
    return created;
  }

  async list(organizationId: string, userId: string, page: number, pageSize: number) {
    const where = { organizationId, OR: [{ userId: null }, { userId }] };
    const [items, total, unread] = await this.prisma.client.$transaction([
      this.prisma.client.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.client.notification.count({ where }),
      this.prisma.client.notification.count({ where: { ...where, readAt: null } }),
    ]);
    return { items, total, unread, page, pageSize };
  }

  async markAllRead(organizationId: string, userId: string) {
    await this.prisma.client.notification.updateMany({ where: { organizationId, OR: [{ userId: null }, { userId }], readAt: null }, data: { readAt: new Date() } });
  }
}
