import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiZodQuery, ZQuery } from '../common/zod';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@screencast/shared-types';
import { CurrentAuth, RequirePermissions, AllowApiKey } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { AnalyticsService } from './analytics.service';

const reportQuery = z
  .object({ from: z.string().datetime().optional(), to: z.string().datetime().optional(), format: z.enum(['json', 'csv']).default('json') })
  .refine((q) => !q.from || !q.to || new Date(q.from) < new Date(q.to), { message: 'from must be before to' })
  .refine((q) => !q.from || !q.to || +new Date(q.to) - +new Date(q.from) <= 366 * 86_400_000, { message: 'Range is limited to one year' });

@ApiTags('analytics')
@ApiBearerAuth()
@AllowApiKey()
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly svc: AnalyticsService) {}

  /** Dashboard overview. Requires only read access so every role sees the operational dashboard. */
  @Get()
  @RequirePermissions(PERMISSIONS.DEVICES_READ)
  overview(@CurrentAuth() auth: AuthContext) {
    return this.svc.overview(auth.organizationId);
  }

  @Get('report')
  @RequirePermissions(PERMISSIONS.ANALYTICS_READ)
  @ApiZodQuery(reportQuery)
  async report(@CurrentAuth() auth: AuthContext, @ZQuery(reportQuery) q: z.infer<typeof reportQuery>, @Res({ passthrough: true }) res: Response) {
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * 86_400_000);
    const r = await this.svc.report(auth.organizationId, from, to);
    if (q.format !== 'csv') return r;
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="screencast-report-${from.toISOString().slice(0, 10)}-${to.toISOString().slice(0, 10)}.csv"`);
    return this.svc.reportCsv(r);
  }

  @Get('fleet')
  @RequirePermissions(PERMISSIONS.DEVICES_READ)
  fleet(@CurrentAuth() auth: AuthContext) {
    return this.svc.fleet(auth.organizationId);
  }

  @Get('locations')
  @RequirePermissions(PERMISSIONS.DEVICES_READ)
  locations(@CurrentAuth() auth: AuthContext) {
    return this.svc.locations(auth.organizationId);
  }
}
