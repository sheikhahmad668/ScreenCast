import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { paginationSchema, PERMISSIONS } from '@screencast/shared-types';
import { CurrentAuth, RequirePermissions } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ApiZodQuery, ZQuery } from '../common/zod';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly svc: NotificationsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.NOTIFICATIONS_READ)
  @ApiZodQuery(paginationSchema)
  list(@CurrentAuth() auth: AuthContext, @ZQuery(paginationSchema) q: { page: number; pageSize: number }) {
    return this.svc.list(auth.organizationId, auth.userId, q.page, q.pageSize);
  }

  @Post('read-all')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.NOTIFICATIONS_READ)
  async readAll(@CurrentAuth() auth: AuthContext) {
    await this.svc.markAllRead(auth.organizationId, auth.userId);
  }
}
