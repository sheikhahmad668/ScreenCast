import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { bulkDevicesSchema, groupSchema, PERMISSIONS, tagSchema, type BulkDevicesInput, type GroupInput } from '@screencast/shared-types';
import { z } from 'zod';
import { CurrentAuth, RequirePermissions } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ApiZodBody, ZBody } from '../common/zod';
import { GroupsService } from './groups.service';

const groupUpdateSchema = groupSchema.partial();

@ApiTags('groups')
@ApiBearerAuth()
@Controller()
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Get('groups')
  @RequirePermissions(PERMISSIONS.GROUPS_READ)
  list(@CurrentAuth() auth: AuthContext) {
    return this.groups.listGroups(auth.organizationId);
  }

  @Post('groups')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiZodBody(groupSchema)
  create(@CurrentAuth() auth: AuthContext, @ZBody(groupSchema) body: GroupInput) {
    return this.groups.createGroup(auth, body);
  }

  @Patch('groups/:id')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiZodBody(groupUpdateSchema)
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZBody(groupUpdateSchema) body: Partial<GroupInput>) {
    return this.groups.updateGroup(auth, id, body);
  }

  @Delete('groups/:id')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.groups.deleteGroup(auth, id);
  }

  @Get('tags')
  @RequirePermissions(PERMISSIONS.DEVICES_READ)
  tags(@CurrentAuth() auth: AuthContext) {
    return this.groups.listTags(auth.organizationId);
  }

  @Post('tags')
  @RequirePermissions(PERMISSIONS.DEVICES_MANAGE)
  @ApiZodBody(tagSchema)
  createTag(@CurrentAuth() auth: AuthContext, @ZBody(tagSchema) body: z.infer<typeof tagSchema>) {
    return this.groups.createTag(auth, body);
  }

  @Delete('tags/:id')
  @RequirePermissions(PERMISSIONS.DEVICES_MANAGE)
  deleteTag(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.groups.deleteTag(auth, id);
  }

  /** Bulk actions; the specific permission is checked per action in the service. */
  @Post('devices/bulk')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.DEVICES_READ)
  @ApiZodBody(bulkDevicesSchema)
  bulk(@CurrentAuth() auth: AuthContext, @ZBody(bulkDevicesSchema) body: BulkDevicesInput) {
    return this.groups.bulk(auth, body);
  }
}
