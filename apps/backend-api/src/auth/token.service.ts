import { Injectable, HttpStatus } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from '../common/errors';
import type { AccessTokenClaims } from './auth.types';

@Injectable()
export class TokenService {
  signAccess(claims: Omit<AccessTokenClaims, 'typ'>) {
    return jwt.sign({ ...claims, typ: 'access' }, env().JWT_ACCESS_SECRET, {
      algorithm: 'HS256',
      expiresIn: env().ACCESS_TOKEN_TTL_SECONDS,
      issuer: 'screencast-global-pro',
      audience: 'screencast-admin',
    });
  }
  /** Short-lived proof that the password step succeeded; only accepted by POST /auth/login/mfa. */
  signMfa(userId: string, organizationId: string) {
    return jwt.sign({ sub: userId, org: organizationId, typ: 'mfa' }, env().JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: 300, issuer: 'screencast-global-pro', audience: 'screencast-mfa' });
  }
  verifyMfa(token: string): { sub: string; org: string } {
    try {
      const c = jwt.verify(token, env().JWT_ACCESS_SECRET, { algorithms: ['HS256'], issuer: 'screencast-global-pro', audience: 'screencast-mfa' }) as { sub: string; org: string; typ: string };
      if (c.typ !== 'mfa') throw new Error('wrong token type');
      return c;
    } catch {
      throw new AppError(HttpStatus.UNAUTHORIZED, 'MFA_EXPIRED', 'The sign-in step expired. Enter your password again.');
    }
  }
  verifyAccess(token: string): AccessTokenClaims {
    try {
      const c = jwt.verify(token, env().JWT_ACCESS_SECRET, {
        algorithms: ['HS256'],
        issuer: 'screencast-global-pro',
        audience: 'screencast-admin',
      }) as AccessTokenClaims;
      if (c.typ !== 'access') throw new Error('wrong token type');
      return c;
    } catch {
      throw new AppError(HttpStatus.UNAUTHORIZED, 'INVALID_TOKEN', 'Your session has expired. Please sign in again.');
    }
  }
}
