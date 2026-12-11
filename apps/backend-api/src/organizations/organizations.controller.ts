import { Controller, Get, HttpStatus, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { orgSettingsSchema, PERMISSIONS, type OrgSettingsInput } from '@screencast/shared-types';
import { CurrentAuth, RequirePermissions } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/errors';
import { ApiZodBody, ZBody } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { isValidTimeZone } from '../schedules/occurrence';

@ApiTags('organizations')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('current')
  @RequirePermissions(PERMISSIONS.ORG_READ)
  async current(@CurrentAuth() auth: AuthContext) {
    const org = await this.prisma.client.organization.findUniqueOrThrow({
      where: { id: auth.organizationId },
      include: { settings: true, _count: { select: { devices: { where: { status: 'ACTIVE', deletedAt: null } }, members: true } } },
    });
    return org;
  }

  @Patch('current')
  @RequirePermissions(PERMISSIONS.ORG_MANAGE)
  @ApiZodBody(orgSettingsSchema)
  async update(@CurrentAuth() auth: AuthContext, @ZBody(orgSettingsSchema) body: OrgSettingsInput) {
    if (body.timezone && !isValidTimeZone(body.timezone)) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_TIMEZONE', 'Unknown time zone.');
    const db = this.prisma.client;
    const { name, ...settings } = body;
    if (name) await db.organization.update({ where: { id: auth.organizationId }, data: { name } });
    if (Object.keys(settings).length) {
      await db.organizationSetting.upsert({ where: { organizationId: auth.organizationId }, create: { organizationId: auth.organizationId, ...settings }, update: settings });
    }
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'organization.settings_updated', resourceType: 'organization', resourceId: auth.organizationId, metadata: body });
    return this.current(auth);
  }
}
