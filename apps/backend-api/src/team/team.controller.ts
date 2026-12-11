import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { acceptInviteSchema, inviteSchema, memberUpdateSchema, PERMISSIONS } from '@screencast/shared-types';
import { z } from 'zod';
import { cookieSecure, env } from '../config/env';
import { CurrentAuth, Public, RequirePermissions } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { REFRESH_COOKIE } from '../auth/auth.controller';
import { ApiZodBody, ZBody } from '../common/zod';
import { TeamService } from './team.service';

const tokenQuery = z.object({ token: z.string().min(20).max(200) });

@ApiTags('team')
@Controller()
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @ApiBearerAuth()
  @Get('team/members')
  @RequirePermissions(PERMISSIONS.USERS_READ)
  members(@CurrentAuth() auth: AuthContext) {
    return this.team.members(auth.organizationId);
  }

  @ApiBearerAuth()
  @Patch('team/members/:id')
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiZodBody(memberUpdateSchema)
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @ZBody(memberUpdateSchema) body: z.infer<typeof memberUpdateSchema>) {
    return this.team.updateMember(auth, id, body);
  }

  @ApiBearerAuth()
  @Delete('team/members/:id')
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.team.removeMember(auth, id);
  }

  @ApiBearerAuth()
  @Get('team/invitations')
  @RequirePermissions(PERMISSIONS.USERS_READ)
  invitations(@CurrentAuth() auth: AuthContext) {
    return this.team.invitations(auth.organizationId);
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('team/invitations')
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiZodBody(inviteSchema)
  invite(@CurrentAuth() auth: AuthContext, @ZBody(inviteSchema) body: z.infer<typeof inviteSchema>) {
    return this.team.invite(auth, body);
  }

  @ApiBearerAuth()
  @Delete('team/invitations/:id')
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  revoke(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.team.revokeInvitation(auth, id);
  }

  /** Public: invitation details for the accept page (POST so the token stays out of URLs/logs). */
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('invitations/preview')
  @HttpCode(200)
  @ApiZodBody(tokenQuery)
  preview(@ZBody(tokenQuery) body: z.infer<typeof tokenQuery>) {
    return this.team.preview(body.token);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('invitations/accept')
  @HttpCode(200)
  @ApiZodBody(acceptInviteSchema)
  async accept(@ZBody(acceptInviteSchema) body: z.infer<typeof acceptInviteSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const s = await this.team.accept(body, { ip: req.ip, userAgent: req.headers['user-agent'] });
    res.cookie(REFRESH_COOKIE, s.refreshToken, { httpOnly: true, secure: cookieSecure(), sameSite: 'strict', path: '/api/v1/auth', expires: s.refreshExpiresAt });
    return { accessToken: s.accessToken, expiresIn: s.expiresIn, organizationId: s.organizationId };
  }
}
