import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { paginationSchema, PERMISSIONS, validateVideoSchema } from '@screencast/shared-types';
import { CurrentAuth, RequirePermissions } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { VideosService } from './videos.service';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('videos')
@ApiBearerAuth()
@Controller('videos')
export class VideosController {
  constructor(
    private readonly videos: VideosService,
    private readonly prisma: PrismaService,
  ) {}

  /** Identify provider, parse id, check capabilities and fetch official metadata. Does not store anything. */
  @Post('validate')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RequirePermissions(PERMISSIONS.VIDEOS_READ)
  @ApiZodBody(validateVideoSchema)
  validate(@ZBody(validateVideoSchema) body: { url: string }) {
    return this.videos.validate(body.url);
  }

  @Get()
  @RequirePermissions(PERMISSIONS.VIDEOS_READ)
  @ApiZodQuery(paginationSchema)
  list(@CurrentAuth() auth: AuthContext, @ZQuery(paginationSchema) q: { page: number; pageSize: number }) {
    return this.videos.list(auth.organizationId, q.page, q.pageSize);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.VIDEOS_MANAGE)
  @ApiZodBody(validateVideoSchema)
  create(@CurrentAuth() auth: AuthContext, @ZBody(validateVideoSchema) body: { url: string }) {
    return this.videos.createFromUrl(auth.organizationId, auth.userId, body.url);
  }

  /** Provider capability matrix and live provider status. */
  @Get('providers')
  @RequirePermissions(PERMISSIONS.VIDEOS_READ)
  async providers() {
    const status = await this.prisma.client.providerStatus.findMany();
    const byProvider = new Map(status.map((s) => [s.provider, s]));
    return this.videos.providers().map((p) => ({ ...p, health: byProvider.get(p.provider as never)?.status ?? 'UNKNOWN', lastCheckedAt: byProvider.get(p.provider as never)?.lastCheckedAt ?? null }));
  }
}
