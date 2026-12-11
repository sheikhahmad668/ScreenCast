import { Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import {
  claimPairingSchema,
  createPairingSchema,
  deviceControlSchema,
  deviceListQuerySchema,
  PERMISSIONS,
  registerDeviceSchema,
  updateDeviceSchema,
  type DeviceListQuery,
  type RegisterDeviceInput,
  type UpdateDeviceInput,
} from '@screencast/shared-types';
import { CurrentAuth, Public, RequirePermissions, AllowApiKey } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { DevicesService } from './devices.service';
import { LOCAL_SCREEN_LIMIT, PairingService } from './pairing.service';

const localScreensSchema = z.object({ count: z.number().int().min(1).max(LOCAL_SCREEN_LIMIT) });
const pairingStatusSchema = z.object({ pairingId: z.string().uuid(), claimSecret: z.string().min(32).max(128) });

@ApiTags('devices')
@AllowApiKey()
@Controller('devices')
export class DevicesController {
  constructor(
    private readonly devices: DevicesService,
    private readonly pairing: PairingService,
  ) {}

  // ── Player-facing pairing endpoints (no user session; protected by claim secret + rate limits) ──

  /** Player requests a one-time pairing code to display. */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('pairing')
  @ApiZodBody(createPairingSchema)
  createPairing(@ZBody(createPairingSchema) body: z.infer<typeof createPairingSchema>, @Req() req: Request) {
    return this.pairing.createCode(body.device, req.ip);
  }

  /** Player polls the pairing status (POST so the secret never appears in URLs/logs). */
  @Public()
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @Post('pairing/status')
  @HttpCode(200)
  @ApiZodBody(pairingStatusSchema)
  pairingStatus(@ZBody(pairingStatusSchema) body: z.infer<typeof pairingStatusSchema>) {
    return this.pairing.status(body.pairingId, body.claimSecret);
  }

  /** On-device approval of remote management. Returns the device credential once. */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('pairing/claim')
  @HttpCode(200)
  @ApiZodBody(claimPairingSchema)
  claim(@ZBody(claimPairingSchema) body: z.infer<typeof claimPairingSchema>, @Req() req: Request) {
    return this.pairing.claim(body.pairingId, body.claimSecret, body.approve, req.ip);
  }

  // ── Administrator endpoints ──

  /** Administrator registers the code displayed on a screen. */
  @ApiBearerAuth()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('register')
  @RequirePermissions(PERMISSIONS.DEVICES_MANAGE)
  @ApiZodBody(registerDeviceSchema)
  register(@CurrentAuth() auth: AuthContext, @ZBody(registerDeviceSchema) body: RegisterDeviceInput, @Req() req: Request) {
    return this.pairing.register(auth, body, req.ip);
  }

  /** "Preview on this computer": create/reuse up to 4 local player windows (local launcher only). */
  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('local-screens')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.DEVICES_MANAGE)
  @ApiZodBody(localScreensSchema)
  localScreens(@CurrentAuth() auth: AuthContext, @ZBody(localScreensSchema) body: z.infer<typeof localScreensSchema>, @Req() req: Request) {
    return this.pairing.createLocalScreens(auth, body.count, req.ip);
  }

  @ApiBearerAuth()
  @Get('pairing/:pairingId')
  @RequirePermissions(PERMISSIONS.DEVICES_MANAGE)
  pairingAdminStatus(@CurrentAuth() auth: AuthContext, @Param('pairingId', ParseUUIDPipe) id: string) {
    return this.pairing.adminStatus(auth, id);
  }

  @ApiBearerAuth()
  @Get()
  @RequirePermissions(PERMISSIONS.DEVICES_READ)
  @ApiZodQuery(deviceListQuerySchema)
  list(@CurrentAuth() auth: AuthContext, @ZQuery(deviceListQuerySchema) q: DeviceListQuery) {
    return this.devices.list(auth.organizationId, q);
  }

  @ApiBearerAuth()
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="screens.csv"')
  @RequirePermissions(PERMISSIONS.DEVICES_READ)
  exportCsv(@CurrentAuth() auth: AuthContext, @ZQuery(deviceListQuerySchema) q: DeviceListQuery) {
    return this.devices.exportCsv(auth.organizationId, q);
  }

  @ApiBearerAuth()
  @Get('locations')
  @RequirePermissions(PERMISSIONS.DEVICES_READ)
  locations(@CurrentAuth() auth: AuthContext) {
    return this.devices.locations(auth.organizationId);
  }

  @ApiBearerAuth()
  @Get(':id')
  @RequirePermissions(PERMISSIONS.DEVICES_READ)
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.get(auth.organizationId, id);
  }

  @ApiBearerAuth()
  @Get(':id/status')
  @RequirePermissions(PERMISSIONS.DEVICES_READ)
  status(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.status(auth.organizationId, id);
  }

  @ApiBearerAuth()
  @Patch(':id')
  @RequirePermissions(PERMISSIONS.DEVICES_MANAGE)
  @ApiZodBody(updateDeviceSchema)
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZBody(updateDeviceSchema) body: UpdateDeviceInput) {
    return this.devices.update(auth, id, body);
  }

  @ApiBearerAuth()
  @Post(':id/revoke')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.DEVICES_REVOKE)
  revoke(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.revoke(auth, id);
  }

  /** Individual screen control (play/pause/stop/seek/volume) for the screen's current content. */
  @ApiBearerAuth()
  @Post(':id/control')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @RequirePermissions(PERMISSIONS.BROADCASTS_CONTROL)
  @ApiZodBody(deviceControlSchema)
  control(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZBody(deviceControlSchema) body: z.infer<typeof deviceControlSchema>) {
    return this.devices.control(auth, id, body.action, body);
  }
}
