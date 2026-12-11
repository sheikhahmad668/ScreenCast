import { Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PERMISSIONS, playlistSchema, type PlaylistInput } from '@screencast/shared-types';
import { CurrentAuth, RequirePermissions } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ApiZodBody, ZBody } from '../common/zod';
import { PlaylistsService } from './playlists.service';

@ApiTags('playlists')
@ApiBearerAuth()
@Controller('playlists')
export class PlaylistsController {
  constructor(private readonly playlists: PlaylistsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.VIDEOS_READ)
  list(@CurrentAuth() auth: AuthContext) {
    return this.playlists.list(auth.organizationId);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.VIDEOS_READ)
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.playlists.get(auth.organizationId, id);
  }

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequirePermissions(PERMISSIONS.VIDEOS_MANAGE)
  @ApiZodBody(playlistSchema)
  create(@CurrentAuth() auth: AuthContext, @ZBody(playlistSchema) body: PlaylistInput) {
    return this.playlists.create(auth, body);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.VIDEOS_MANAGE)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.playlists.remove(auth, id);
  }
}
