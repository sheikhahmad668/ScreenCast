import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { paginationSchema, PERMISSIONS } from '@screencast/shared-types';
import { CurrentAuth, RequirePermissions } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ApiZodQuery, ZQuery } from '../common/zod';
import { AuditService } from './audit.service';

@ApiTags('audit')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.AUDIT_READ)
  @ApiZodQuery(paginationSchema)
  async list(@CurrentAuth() auth: AuthContext, @ZQuery(paginationSchema) q: { page: number; pageSize: number }) {
    const [items, total] = await this.audit.list(auth.organizationId, q.page, q.pageSize);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }
}
