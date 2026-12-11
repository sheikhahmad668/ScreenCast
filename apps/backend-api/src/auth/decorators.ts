import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission } from '@screencast/shared-types';
import type { AuthContext } from './auth.types';

export const IS_PUBLIC = 'isPublic';
export const PERMS = 'permissions';
export const ALLOW_API_KEY = 'allowApiKey';

/** Route needs no user authentication (still rate limited). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Route requires ALL listed permissions within the caller's organization. */
export const RequirePermissions = (...perms: Permission[]) => SetMetadata(PERMS, perms);
/** Route (or controller) may also be called with an organization API key (deny by default). */
export const AllowApiKey = () => SetMetadata(ALLOW_API_KEY, true);

export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  return ctx.switchToHttp().getRequest().auth;
});
