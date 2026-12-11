import type { Permission, RoleKey } from '@screencast/shared-types';

export interface AuthContext {
  userId: string;
  email: string;
  name: string;
  organizationId: string;
  role: RoleKey;
  permissions: Set<Permission>;
  isSuperAdmin: boolean;
  sessionId: string;
  /** Set when the request authenticated with an organization API key instead of a user session. */
  apiKeyId?: string;
}

export interface AccessTokenClaims {
  sub: string;
  org: string;
  sid: string;
  typ: 'access';
}
