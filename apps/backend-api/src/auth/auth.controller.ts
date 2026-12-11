import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { loginSchema, mfaCodeSchema, mfaLoginSchema, registerSchema, type LoginInput, type RegisterInput } from '@screencast/shared-types';
import { z } from 'zod';
import { cookieSecure, env } from '../config/env';
import { ApiZodBody, ZBody } from '../common/zod';
import { AuthService, ClientMeta } from './auth.service';
import { CurrentAuth, Public } from './decorators';
import type { AuthContext } from './auth.types';

export const REFRESH_COOKIE = 'scgp_rt';
const refreshBody = z.object({ organizationId: z.string().uuid().optional() });

function meta(req: Request): ClientMeta {
  return { ip: req.ip, userAgent: req.headers['user-agent'] };
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private setRefreshCookie(res: Response, token: string, expires: Date) {
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: cookieSecure(),
      sameSite: 'strict',
      path: '/api/v1/auth',
      expires,
    });
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  @ApiZodBody(registerSchema)
  async register(@ZBody(registerSchema) body: RegisterInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const s = await this.auth.register(body, meta(req));
    this.setRefreshCookie(res, s.refreshToken, s.refreshExpiresAt);
    return { accessToken: s.accessToken, expiresIn: s.expiresIn, organizationId: s.organizationId };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  @ApiZodBody(loginSchema)
  async login(@ZBody(loginSchema) body: LoginInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const s = await this.auth.login(body, meta(req));
    if ('mfaRequired' in s) return s;
    this.setRefreshCookie(res, s.refreshToken, s.refreshExpiresAt);
    return { accessToken: s.accessToken, expiresIn: s.expiresIn, organizationId: s.organizationId };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login/mfa')
  @HttpCode(200)
  @ApiZodBody(mfaLoginSchema)
  async loginMfa(@ZBody(mfaLoginSchema) body: z.infer<typeof mfaLoginSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const s = await this.auth.loginMfa(body.mfaToken, body.code, meta(req));
    this.setRefreshCookie(res, s.refreshToken, s.refreshExpiresAt);
    return { accessToken: s.accessToken, expiresIn: s.expiresIn, organizationId: s.organizationId };
  }

  @ApiBearerAuth()
  @Post('mfa/setup')
  @HttpCode(200)
  mfaSetup(@CurrentAuth() auth: AuthContext) {
    return this.auth.mfaSetup(auth.userId);
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('mfa/enable')
  @HttpCode(200)
  @ApiZodBody(mfaCodeSchema)
  mfaEnable(@CurrentAuth() auth: AuthContext, @ZBody(mfaCodeSchema) body: z.infer<typeof mfaCodeSchema>, @Req() req: Request) {
    return this.auth.mfaEnable(auth.userId, body.code, meta(req));
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('mfa/disable')
  @HttpCode(200)
  @ApiZodBody(mfaCodeSchema)
  mfaDisable(@CurrentAuth() auth: AuthContext, @ZBody(mfaCodeSchema) body: z.infer<typeof mfaCodeSchema>, @Req() req: Request) {
    return this.auth.mfaDisable(auth.userId, body.code, meta(req));
  }

  @ApiBearerAuth()
  @Get('sessions')
  sessions(@CurrentAuth() auth: AuthContext) {
    return this.auth.sessions(auth.userId, auth.sessionId);
  }

  @ApiBearerAuth()
  @Delete('sessions/:id')
  revokeSession(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.auth.revokeSession(auth.userId, id, meta(req));
  }

  /** Rotates the refresh cookie and returns a new short-lived access token. */
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  @ApiZodBody(refreshBody)
  async refresh(@ZBody(refreshBody) body: z.infer<typeof refreshBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      const s = await this.auth.refresh(req.cookies?.[REFRESH_COOKIE], body.organizationId, meta(req));
      this.setRefreshCookie(res, s.refreshToken, s.refreshExpiresAt);
      return { accessToken: s.accessToken, expiresIn: s.expiresIn, organizationId: s.organizationId };
    } catch (e) {
      res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
      throw e;
    }
  }

  @ApiBearerAuth()
  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(auth.sessionId, auth.userId, meta(req));
    res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
  }

  @ApiBearerAuth()
  @Get('me')
  async me(@CurrentAuth() auth: AuthContext) {
    const me = await this.auth.me(auth.userId, auth.organizationId);
    return { ...me, permissions: [...auth.permissions] };
  }
}
