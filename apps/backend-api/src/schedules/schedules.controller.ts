import { Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS, scheduleSchema, type ScheduleInput } from '@screencast/shared-types';
import { z } from 'zod';
import { CurrentAuth, RequirePermissions } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { SchedulesService } from './schedules.service';

const calendarQuery = z.object({ from: z.string().datetime().optional(), days: z.coerce.number().int().min(1).max(62).default(14) });

@ApiTags('schedules')
@ApiBearerAuth()
@Controller('schedules')
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.BROADCASTS_READ)
  list(@CurrentAuth() auth: AuthContext) {
    return this.schedules.list(auth.organizationId);
  }

  @Get('calendar')
  @RequirePermissions(PERMISSIONS.BROADCASTS_READ)
  @ApiZodQuery(calendarQuery)
  calendar(@CurrentAuth() auth: AuthContext, @ZQuery(calendarQuery) q: z.infer<typeof calendarQuery>) {
    return this.schedules.calendar(auth.organizationId, q.from ? new Date(q.from) : new Date(), q.days);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.BROADCASTS_MANAGE)
  @ApiZodBody(scheduleSchema)
  create(@CurrentAuth() auth: AuthContext, @ZBody(scheduleSchema) body: ScheduleInput) {
    return this.schedules.create(auth, body);
  }

  @Post(':id/pause')
  @RequirePermissions(PERMISSIONS.BROADCASTS_MANAGE)
  pause(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.schedules.setActive(auth, id, false);
  }

  @Post(':id/resume')
  @RequirePermissions(PERMISSIONS.BROADCASTS_MANAGE)
  resume(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.schedules.setActive(auth, id, true);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.BROADCASTS_MANAGE)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.schedules.remove(auth, id);
  }
}
