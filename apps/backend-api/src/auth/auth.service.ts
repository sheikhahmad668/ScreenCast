import { HttpStatus, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { randomUUID } from 'node:crypto';
import type { LoginInput, RegisterInput } from '@screencast/shared-types';
import { env } from '../config/env';
import { AppError } from '../common/errors';
import { pepperHash, randomToken } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { TokenService } from './token.service';
import { decryptSecret, encryptSecret, newTotpSecret, otpauthUrl, verifyTotp } from './totp';
import { AccessService } from './access.service';

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 }; // OWASP-recommended argon2id baseline
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
// Pre-computed hash used to equalise timing when the e-mail does not exist.
let dummyHash: Promise<string> | null = null;

function slugify(name: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'org';
  return `${base}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  /** Creates user + organization + ORG_ADMIN membership + default settings atomically. */
  async register(input: RegisterInput, meta: ClientMeta) {
    const exists = await this.prisma.client.user.findUnique({ where: { email: input.email } });
    if (exists) throw new AppError(HttpStatus.CONFLICT, 'EMAIL_TAKEN', 'An account with this email already exists. Try signing in.');
    const passwordHash = await hash(input.password, ARGON);
    const adminRole = await this.prisma.client.role.findFirst({ where: { key: 'ORG_ADMIN', organizationId: null } });
    if (!adminRole) throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'NOT_SEEDED', 'System roles are missing. Run the database seed.');
    const { user, org } = await this.prisma.client.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email: input.email, name: input.name, passwordHash } });
      const org = await tx.organization.create({ data: { name: input.organizationName, slug: slugify(input.organizationName) } });
      await tx.organizationMember.create({ data: { organizationId: org.id, userId: user.id, roleId: adminRole.id } });
      await tx.organizationSetting.create({ data: { organizationId: org.id } });
      // Every new organization starts with a 14-day Professional trial (100 screens).
      const trial = await tx.subscriptionPlan.findUnique({ where: { key: 'professional' } });
      if (trial) {
        const now = new Date();
        await tx.subscription.create({ data: { organizationId: org.id, planId: trial.id, status: 'TRIALING', currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 14 * 86_400_000) } });
      }
      return { user, org };
    });
    await this.audit.record({ organizationId: org.id, actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'auth.register', resourceType: 'organization', resourceId: org.id, ...meta });
    return this.issueSession(user.id, org.id, meta);
  }

  async login(input: LoginInput, meta: ClientMeta) {
    const user = await this.prisma.client.user.findUnique({ where: { email: input.email } });
    const invalid = new AppError(HttpStatus.UNAUTHORIZED, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    if (!user || user.deletedAt) {
      dummyHash ??= hash('dummy-password-for-timing', ARGON);
      await verify(await dummyHash, input.password).catch(() => false);
      throw invalid;
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new AppError(HttpStatus.TOO_MANY_REQUESTS, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again in a few minutes.');
    }
    const ok = await verify(user.passwordHash, input.password).catch(() => false);
    if (!ok) {
      const failed = user.failedLoginCount + 1;
      await this.prisma.client.user.update({
        where: { id: user.id },
        data: { failedLoginCount: failed, lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null },
      });
      await this.audit.record({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'auth.login_failed', ...meta });
      throw invalid;
    }
    const membership = await this.prisma.client.organizationMember.findFirst({
      where: { userId: user.id, status: 'ACTIVE', organization: { deletedAt: null } },
      orderBy: { createdAt: 'asc' },
    });
    if (!membership) throw new AppError(HttpStatus.FORBIDDEN, 'NO_ORGANIZATION', 'Your account is not a member of any active organization.');
    if (user.mfaEnabled) {
      // Password accepted; the session is only issued after the second factor (POST /auth/login/mfa).
      return { mfaRequired: true as const, mfaToken: this.tokens.signMfa(user.id, membership.organizationId) };
    }
    await this.prisma.client.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await this.audit.record({ organizationId: membership.organizationId, actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'auth.login', ...meta });
    return this.issueSession(user.id, membership.organizationId, meta);
  }

  /** Second sign-in step: a code from the authenticator app, or a single-use recovery code. */
  async loginMfa(mfaToken: string, code: string, meta: ClientMeta) {
    const claims = this.tokens.verifyMfa(mfaToken);
    const user = await this.prisma.client.user.findUnique({ where: { id: claims.sub } });
    if (!user || !user.mfaEnabled || !user.mfaSecretEnc || user.deletedAt) throw new AppError(HttpStatus.UNAUTHORIZED, 'MFA_INVALID', 'Two-step sign-in is not available for this account.');
    if (user.lockedUntil && user.lockedUntil > new Date()) throw new AppError(HttpStatus.TOO_MANY_REQUESTS, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again in a few minutes.');
    const ok = await this.checkSecondFactor(user.id, user.mfaSecretEnc, user.mfaRecoveryCodes ?? [], code);
    if (!ok) {
      const failed = user.failedLoginCount + 1;
      await this.prisma.client.user.update({ where: { id: user.id }, data: { failedLoginCount: failed, lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null } });
      await this.audit.record({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'auth.mfa_failed', ...meta });
      throw new AppError(HttpStatus.UNAUTHORIZED, 'MFA_INVALID', 'That code is not valid. Check your authenticator app and try again.');
    }
    await this.prisma.client.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await this.audit.record({ organizationId: claims.org, actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'auth.login', metadata: { mfa: true }, ...meta });
    return this.issueSession(user.id, claims.org, meta);
  }

  private async checkSecondFactor(userId: string, secretEnc: string, recovery: string[], code: string) {
    if (/^\d{6}$/.test(code.replace(/\s/g, ''))) return verifyTotp(decryptSecret(secretEnc), code);
    const h = pepperHash(code.trim().toLowerCase());
    if (!recovery.includes(h)) return false;
    // Recovery codes are single use.
    await this.prisma.client.user.update({ where: { id: userId }, data: { mfaRecoveryCodes: recovery.filter((r) => r !== h) } });
    return true;
  }

  async mfaSetup(userId: string) {
    const user = await this.prisma.client.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.mfaEnabled) throw new AppError(HttpStatus.CONFLICT, 'MFA_ALREADY_ENABLED', 'Two-step sign-in is already on.');
    const secret = newTotpSecret();
    await this.prisma.client.user.update({ where: { id: userId }, data: { mfaPendingSecretEnc: encryptSecret(secret) } });
    return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
  }

  async mfaEnable(userId: string, code: string, meta: ClientMeta) {
    const user = await this.prisma.client.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mfaPendingSecretEnc) throw new AppError(HttpStatus.CONFLICT, 'MFA_NOT_STARTED', 'Start the setup first.');
    const secret = decryptSecret(user.mfaPendingSecretEnc);
    if (!verifyTotp(secret, code)) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'MFA_INVALID', 'That code is not valid. Check the time on your phone and try again.');
    const recoveryCodes = Array.from({ length: 10 }, () => randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, 'x').slice(0, 8)).map((c) => `${c.slice(0, 4)}-${c.slice(4)}`);
    await this.prisma.client.user.update({
      where: { id: userId },
      data: { mfaEnabled: true, mfaSecretEnc: encryptSecret(secret), mfaPendingSecretEnc: null, mfaRecoveryCodes: recoveryCodes.map((c) => pepperHash(c)) },
    });
    await this.audit.record({ actorType: 'USER', actorId: userId, actorLabel: user.email, action: 'auth.mfa_enabled', ...meta });
    return { enabled: true, recoveryCodes };
  }

  async mfaDisable(userId: string, code: string, meta: ClientMeta) {
    const user = await this.prisma.client.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mfaEnabled || !user.mfaSecretEnc) return { enabled: false };
    if (!(await this.checkSecondFactor(userId, user.mfaSecretEnc, user.mfaRecoveryCodes ?? [], code))) {
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'MFA_INVALID', 'That code is not valid.');
    }
    await this.prisma.client.user.update({ where: { id: userId }, data: { mfaEnabled: false, mfaSecretEnc: null, mfaPendingSecretEnc: null, mfaRecoveryCodes: [] } });
    await this.audit.record({ actorType: 'USER', actorId: userId, actorLabel: user.email, action: 'auth.mfa_disabled', ...meta });
    return { enabled: false };
  }

  /** Active sign-in sessions of the current user (one row per device/browser family). */
  async sessions(userId: string, currentSessionId: string) {
    const rows = await this.prisma.client.userSession.findMany({ where: { userId, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 50 });
    const current = await this.prisma.client.userSession.findUnique({ where: { id: currentSessionId }, select: { familyId: true } });
    return rows.map((r) => ({ id: r.id, familyId: r.familyId, userAgent: r.userAgent, ip: r.ip, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt, expiresAt: r.expiresAt, current: r.familyId === current?.familyId }));
  }

  async revokeSession(userId: string, sessionId: string, meta: ClientMeta) {
    const s = await this.prisma.client.userSession.findFirst({ where: { id: sessionId, userId } });
    if (!s) throw new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Session not found.');
    await this.prisma.client.userSession.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    this.access.invalidate(userId);
    await this.audit.record({ actorType: 'USER', actorId: userId, action: 'auth.session_revoked', resourceType: 'session', resourceId: sessionId, ...meta });
    return { revoked: true };
  }

  /** Public so invitations can sign the new member straight in. */
  startSession(userId: string, organizationId: string, meta: ClientMeta) {
    return this.issueSession(userId, organizationId, meta);
  }

  private async issueSession(userId: string, organizationId: string, meta: ClientMeta, familyId: string = randomUUID()) {
    const refreshToken = randomToken(48);
    const session = await this.prisma.client.userSession.create({
      data: {
        userId,
        familyId,
        refreshTokenHash: pepperHash(refreshToken),
        ip: meta.ip,
        userAgent: meta.userAgent?.slice(0, 512),
        expiresAt: new Date(Date.now() + env().REFRESH_TOKEN_TTL_DAYS * 86_400_000),
      },
    });
    const accessToken = this.tokens.signAccess({ sub: userId, org: organizationId, sid: session.id });
    return { accessToken, refreshToken, organizationId, expiresIn: env().ACCESS_TOKEN_TTL_SECONDS, refreshExpiresAt: session.expiresAt };
  }

  /**
   * Refresh-token rotation. Presenting an already-rotated token is treated as theft:
   * the whole session family is revoked.
   */
  async refresh(refreshToken: string | undefined, organizationId: string | undefined, meta: ClientMeta) {
    const unauthorized = new AppError(HttpStatus.UNAUTHORIZED, 'INVALID_REFRESH', 'Your session has ended. Please sign in again.');
    if (!refreshToken) throw unauthorized;
    const session = await this.prisma.client.userSession.findUnique({ where: { refreshTokenHash: pepperHash(refreshToken) } });
    if (!session) throw unauthorized;
    if (session.rotatedAt || session.revokedAt) {
      await this.prisma.client.userSession.updateMany({ where: { familyId: session.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record({ actorType: 'USER', actorId: session.userId, action: 'auth.refresh_reuse_detected', ...meta });
      throw unauthorized;
    }
    if (session.expiresAt < new Date()) throw unauthorized;
    // Pick org: requested org if member, else first active membership.
    const memberships = await this.prisma.client.organizationMember.findMany({
      where: { userId: session.userId, status: 'ACTIVE', organization: { deletedAt: null } },
      orderBy: { createdAt: 'asc' },
    });
    const org = memberships.find((m) => m.organizationId === organizationId) ?? memberships[0];
    if (!org) throw unauthorized;
    const claimed = await this.prisma.client.userSession.updateMany({
      where: { id: session.id, rotatedAt: null, revokedAt: null },
      data: { rotatedAt: new Date(), revokedAt: new Date(), lastUsedAt: new Date() },
    });
    if (claimed.count !== 1) throw unauthorized; // concurrent refresh lost the race
    return this.issueSession(session.userId, org.organizationId, meta, session.familyId);
  }

  async logout(sessionId: string, userId: string, meta: ClientMeta) {
    const s = await this.prisma.client.userSession.findUnique({ where: { id: sessionId } });
    if (s && s.userId === userId) {
      await this.prisma.client.userSession.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    this.access.invalidate(userId);
    await this.audit.record({ actorType: 'USER', actorId: userId, action: 'auth.logout', ...meta });
  }

  async me(userId: string, organizationId: string) {
    const user = await this.prisma.client.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, email: true, name: true, timezone: true, isSuperAdmin: true, emailVerifiedAt: true, mfaEnabled: true, createdAt: true },
    });
    const memberships = await this.prisma.client.organizationMember.findMany({
      where: { userId, status: 'ACTIVE' },
      include: { organization: { select: { id: true, name: true, slug: true } }, role: { select: { key: true, name: true } } },
    });
    const current = memberships.find((m) => m.organizationId === organizationId);
    return {
      user,
      organization: current?.organization,
      role: current?.role,
      organizations: memberships.map((m) => ({ ...m.organization, role: m.role.key })),
    };
  }
}
