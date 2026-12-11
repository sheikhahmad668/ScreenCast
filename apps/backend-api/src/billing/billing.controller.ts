import { Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@screencast/shared-types';
import { z } from 'zod';
import { CurrentAuth, RequirePermissions } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ApiZodBody, ZBody } from '../common/zod';
import { BillingService } from './billing.service';

const upgradeSchema = z.object({ planKey: z.string().min(1).max(40), message: z.string().trim().max(1000).optional() });
const subscriptionSchema = z.object({ planKey: z.string().min(1).max(40), status: z.enum(['TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELLED']), screenQuotaOverride: z.number().int().min(1).max(1_000_000).nullable().optional() });

@ApiTags('billing')
@ApiBearerAuth()
@Controller()
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('billing')
  @RequirePermissions(PERMISSIONS.ORG_READ)
  overview(@CurrentAuth() auth: AuthContext) {
    return this.billing.overview(auth.organizationId);
  }

  @Post('billing/upgrade-request')
  @RequirePermissions(PERMISSIONS.ORG_MANAGE)
  @ApiZodBody(upgradeSchema)
  request(@CurrentAuth() auth: AuthContext, @ZBody(upgradeSchema) body: z.infer<typeof upgradeSchema>) {
    return this.billing.requestUpgrade(auth, body.planKey, body.message);
  }

  @Get('platform/organizations')
  @RequirePermissions(PERMISSIONS.PLATFORM_MANAGE)
  organizations() {
    return this.billing.platformOrganizations();
  }

  @Get('platform/upgrade-requests')
  @RequirePermissions(PERMISSIONS.PLATFORM_MANAGE)
  pending() {
    return this.billing.pendingRequests();
  }

  @Put('platform/organizations/:id/subscription')
  @RequirePermissions(PERMISSIONS.PLATFORM_MANAGE)
  @ApiZodBody(subscriptionSchema)
  set(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZBody(subscriptionSchema) body: z.infer<typeof subscriptionSchema>) {
    return this.billing.setSubscription(auth, id, body);
  }
}
