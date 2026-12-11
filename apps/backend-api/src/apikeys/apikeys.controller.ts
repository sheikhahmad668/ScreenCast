import { Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { apiKeySchema, PERMISSIONS } from '@screencast/shared-types';
import { z } from 'zod';
import { CurrentAuth, RequirePermissions } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ApiZodBody, ZBody } from '../common/zod';
import { ApiKeysService } from './apikeys.service';

@ApiTags('api-keys')
@ApiBearerAuth()
@Controller('api-keys')
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.ORG_MANAGE)
  list(@CurrentAuth() auth: AuthContext) {
    return this.keys.list(auth.organizationId);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.ORG_MANAGE)
  @ApiZodBody(apiKeySchema)
  create(@CurrentAuth() auth: AuthContext, @ZBody(apiKeySchema) body: z.infer<typeof apiKeySchema>) {
    return this.keys.create(auth, body);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.ORG_MANAGE)
  revoke(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.keys.revoke(auth, id);
  }
}
