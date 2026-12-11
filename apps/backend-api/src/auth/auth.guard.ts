import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Permission } from '@screencast/shared-types';
import { AppError } from '../common/errors';
import { AccessService } from './access.service';
import { ALLOW_API_KEY, IS_PUBLIC, PERMS } from './decorators';
import { TokenService } from './token.service';
import { ApiKeysService } from '../apikeys/apikeys.service';

/**
 * Global guard: authenticates the bearer access token, resolves membership + permissions and
 * enforces @RequirePermissions on the SERVER (UI hiding is cosmetic only).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly access: AccessService,
    private readonly apiKeys: ApiKeysService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers.authorization;
    const apiKey = req.headers['x-api-key'];
    let auth;
    if (typeof apiKey === 'string' && apiKey) {
      // Integrations: organization API key, limited to its scopes; never valid for account routes.
      if (!this.reflector.getAllAndOverride<boolean>(ALLOW_API_KEY, [ctx.getHandler(), ctx.getClass()])) {
        throw new AppError(HttpStatus.FORBIDDEN, 'USER_SESSION_REQUIRED', 'This endpoint requires a signed-in user.');
      }
      auth = await this.apiKeys.authenticate(apiKey);
    } else {
      if (!header?.startsWith('Bearer ')) {
        throw new AppError(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', 'Sign in to continue.');
      }
      const claims = this.tokens.verifyAccess(header.slice(7));
      auth = await this.access.resolve(claims.sub, claims.org, claims.sid);
    }
    req.auth = auth;
    const required = this.reflector.getAllAndOverride<Permission[]>(PERMS, [ctx.getHandler(), ctx.getClass()]) ?? [];
    const missing = required.filter((p) => !auth.permissions.has(p));
    if (missing.length) {
      throw new AppError(HttpStatus.FORBIDDEN, 'INSUFFICIENT_PERMISSIONS', 'Your role does not allow this action.', { missing });
    }
    return true;
  }
}
