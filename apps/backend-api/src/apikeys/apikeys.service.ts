import { HttpStatus, Injectable } from '@nestjs/common';
import type { Permission } from '@screencast/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { AppError, notFound } from '../common/errors';
import { pepperHash, randomToken } from '../common/crypto';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../auth/auth.types';

const CACHE_MS = 30_000;

/**
 * Organization API keys for integrations. The key is shown once; only an HMAC of it is stored.
 * A key acts with exactly its scopes, only on routes marked @AllowApiKey().
 */
@Injectable()
export class ApiKeysService {
  private cache = new Map<string, { at: number; auth: AuthContext }>();
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.prisma.client;
  }

  async authenticate(key: string): Promise<AuthContext> {
    const h = pepperHash(key);
    const hit = this.cache.get(h);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.auth;
    const row = await this.db.apiKey.findUnique({ where: { keyHash: h }, include: { organization: { select: { status: true, deletedAt: true } } } });
    if (!row || row.revokedAt || (row.expiresAt && row.expiresAt < new Date()) || row.organization.status !== 'ACTIVE' || row.organization.deletedAt) {
      throw new AppError(HttpStatus.UNAUTHORIZED, 'INVALID_API_KEY', 'This API key is invalid, expired or revoked.');
    }
    void this.db.apiKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    const auth: AuthContext = {
      userId: row.createdById ?? row.id,
      email: `api-key:${row.prefix}`,
      name: row.name,
      organizationId: row.organizationId,
      role: 'VIEWER',
      permissions: new Set(row.scopes as Permission[]),
      isSuperAdmin: false,
      sessionId: '',
      apiKeyId: row.id,
    };
    this.cache.set(h, { at: Date.now(), auth });
    return auth;
  }

  async list(organizationId: string) {
    const rows = await this.db.apiKey.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' } });
    return rows.map(({ keyHash: _h, ...r }) => r);
  }

  async create(auth: AuthContext, input: { name: string; scopes: string[]; expiresInDays?: number }) {
    const secret = `sgk_${randomToken(32)}`;
    const row = await this.db.apiKey.create({
      data: { organizationId: auth.organizationId, name: input.name, prefix: secret.slice(0, 12), keyHash: pepperHash(secret), scopes: input.scopes, createdById: auth.userId, expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86_400_000) : null },
    });
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'apikey.create', resourceType: 'api_key', resourceId: row.id, metadata: { scopes: input.scopes } });
    const { keyHash: _h, ...rest } = row;
    return { ...rest, key: secret };
  }

  async revoke(auth: AuthContext, id: string) {
    const r = await this.db.apiKey.updateMany({ where: { id, organizationId: auth.organizationId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!r.count) throw notFound('API key');
    this.cache.clear();
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'apikey.revoke', resourceType: 'api_key', resourceId: id });
    return { revoked: true };
  }
}
