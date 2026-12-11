import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { broadcastControlSchema, createBroadcastSchema, paginationSchema, PERMISSIONS, targetSelectionSchema, type CreateBroadcastInput } from '@screencast/shared-types';
import { CurrentAuth, RequirePermissions, AllowApiKey } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { BroadcastsService } from './broadcasts.service';

const listQuery = paginationSchema.extend({ status: z.string().max(20).optional() });
const targetsQuery = paginationSchema.extend({ state: z.string().max(20).optional() });
const deviceIdsSchema = z.object({ deviceIds: z.array(z.string().uuid()).min(1).max(10000) });
type Control = z.infer<typeof broadcastControlSchema>;

@ApiTags('broadcasts')
@ApiBearerAuth()
@AllowApiKey()
@Controller('broadcasts')
export class BroadcastsController {
  constructor(private readonly svc: BroadcastsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.BROADCASTS_READ)
  @ApiZodQuery(listQuery)
  list(@CurrentAuth() auth: AuthContext, @ZQuery(listQuery) q: z.infer<typeof listQuery>) {
    return this.svc.list(auth.organizationId, q.page, q.pageSize, q.status);
  }

  /** Counts eligible / online / offline screens for a selection before creating a broadcast. */
  @Post('preview-targets')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BROADCASTS_MANAGE)
  @ApiZodBody(targetSelectionSchema)
  preview(@CurrentAuth() auth: AuthContext, @ZBody(targetSelectionSchema) sel: z.infer<typeof targetSelectionSchema>) {
    return this.svc.preview(auth.organizationId, sel);
  }

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequirePermissions(PERMISSIONS.BROADCASTS_MANAGE)
  @ApiZodBody(createBroadcastSchema)
  create(@CurrentAuth() auth: AuthContext, @ZBody(createBroadcastSchema) body: CreateBroadcastInput) {
    return this.svc.create(auth, body);
  }

  /** Must be declared before ':id' routes. */
  @Post('emergency-stop')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BROADCASTS_EMERGENCY_STOP)
  emergencyStop(@CurrentAuth() auth: AuthContext) {
    return this.svc.emergencyStop(auth);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.BROADCASTS_READ)
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(auth.organizationId, id);
  }

  @Get(':id/status')
  @RequirePermissions(PERMISSIONS.BROADCASTS_READ)
  async status(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    const b = await this.svc.get(auth.organizationId, id);
    return { id: b.id, status: b.status, summary: b.summary };
  }

  @Get(':id/targets')
  @RequirePermissions(PERMISSIONS.BROADCASTS_READ)
  @ApiZodQuery(targetsQuery)
  targets(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZQuery(targetsQuery) q: z.infer<typeof targetsQuery>) {
    return this.svc.targets(auth.organizationId, id, q.page, q.pageSize, q.state);
  }

  @Post(':id/start')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BROADCASTS_CONTROL)
  start(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.start(auth.organizationId, id, auth);
  }

  @Post(':id/pause')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BROADCASTS_CONTROL)
  @ApiZodBody(broadcastControlSchema)
  pause(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZBody(broadcastControlSchema) b: Control) {
    return this.svc.control(auth.organizationId, id, 'PAUSE', auth, b);
  }

  @Post(':id/play')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BROADCASTS_CONTROL)
  @ApiZodBody(broadcastControlSchema)
  play(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZBody(broadcastControlSchema) b: Control) {
    return this.svc.control(auth.organizationId, id, 'PLAY', auth, b);
  }

  @Post(':id/seek')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BROADCASTS_CONTROL)
  @ApiZodBody(broadcastControlSchema.required({ seekSeconds: true }))
  seek(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZBody(broadcastControlSchema.required({ seekSeconds: true })) b: Control) {
    return this.svc.control(auth.organizationId, id, 'SEEK', auth, b);
  }

  @Post(':id/volume')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BROADCASTS_CONTROL)
  @ApiZodBody(broadcastControlSchema.required({ volume: true }))
  volume(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZBody(broadcastControlSchema.required({ volume: true })) b: Control) {
    return this.svc.control(auth.organizationId, id, 'SET_VOLUME', auth, b);
  }

  @Post(':id/stop')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BROADCASTS_CONTROL)
  stop(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.stop(auth.organizationId, id, auth);
  }

  @Post(':id/targets/remove')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BROADCASTS_CONTROL)
  @ApiZodBody(deviceIdsSchema)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZBody(deviceIdsSchema) b: z.infer<typeof deviceIdsSchema>) {
    return this.svc.removeTargets(auth.organizationId, id, b.deviceIds, auth);
  }

  @Post(':id/targets/add')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.BROADCASTS_MANAGE)
  @ApiZodBody(deviceIdsSchema)
  add(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZBody(deviceIdsSchema) b: z.infer<typeof deviceIdsSchema>) {
    return this.svc.addTargets(auth.organizationId, id, b.deviceIds, auth);
  }
}
