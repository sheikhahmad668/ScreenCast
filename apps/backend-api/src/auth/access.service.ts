import { HttpStatus, Injectable } from '@nestjs/common';
import type { Permission, RoleKey } from '@screencast/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { AppError } from '../common/errors';
import type { AuthContext } from './auth.types';

interface CacheEntry {
  at: number;
  value: Omit<AuthContext, 'sessionId'>;
}

/**
 * Resolves user + membership + permissions for every request. Results are cached for a short
 * time so role changes and session revocations take effect within CACHE_MS.
 */
@Injectable()
export class AccessService {
  private cache = new Map<string, CacheEntry>();
  private static CACHE_MS = 15_000;
  constructor(private readonly prisma: PrismaService) {}

  invalidate(userId?: string) {
    if (!userId) return this.cache.clear();
    for (const k of this.cache.keys()) if (k.startsWith(userId)) this.cache.delete(k);
  }

  async resolve(userId: string, organizationId: string, sessionId: string): Promise<AuthContext> {
    const session = await this.prisma.client.userSession.findUnique({ where: { id: sessionId }, select: { revokedAt: true, expiresAt: true, userId: true } });
    if (!session || session.userId !== userId || session.revokedAt || session.expiresAt < new Date()) {
      throw new AppError(HttpStatus.UNAUTHORIZED, 'SESSION_REVOKED', 'This session was signed out. Please sign in again.');
    }
    const key = `${userId}:${organizationId}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < AccessService.CACHE_MS) return { ...hit.value, sessionId };

    const member = await this.prisma.client.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      include: {
        user: true,
        organization: true,
        role: { include: { permissions: { include: { permission: true } } } },
      },
    });
    if (!member || member.status !== 'ACTIVE' || member.user.deletedAt || member.organization.deletedAt) {
      throw new AppError(HttpStatus.FORBIDDEN, 'NOT_A_MEMBER', 'You do not have access to this organization.');
    }
    if (member.organization.status !== 'ACTIVE') {
      throw new AppError(HttpStatus.FORBIDDEN, 'ORG_SUSPENDED', 'This organization is suspended.');
    }
    const value = {
      userId,
      email: member.user.email,
      name: member.user.name,
      organizationId,
      role: member.role.key as RoleKey,
      permissions: new Set(member.role.permissions.map((rp) => rp.permission.key as Permission)),
      isSuperAdmin: member.user.isSuperAdmin,
    };
    this.cache.set(key, { at: Date.now(), value });
    return { ...value, sessionId };
  }
}
