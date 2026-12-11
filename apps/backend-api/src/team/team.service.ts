import { HttpStatus, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import type { RoleKey } from '@screencast/shared-types';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { AppError, notFound } from '../common/errors';
import { pepperHash, randomToken } from '../common/crypto';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../auth/access.service';
import { AuthService, type ClientMeta } from '../auth/auth.service';
import type { AuthContext } from '../auth/auth.types';

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
const INVITE_DAYS = 7;

/**
 * Team management: members, roles and invitations. No email provider is configured in this
 * build, so an invitation returns a one-time link for the administrator to share; only the
 * link's hash is stored.
 */
@Injectable()
export class TeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly auth: AuthService,
  ) {}

  private get db() {
    return this.prisma.client;
  }

  private async role(key: RoleKey) {
    const r = await this.db.role.findFirst({ where: { key, organizationId: null } });
    if (!r) throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'NOT_SEEDED', 'System roles are missing. Run the database seed.');
    return r;
  }

  async members(organizationId: string) {
    const rows = await this.db.organizationMember.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'asc' },
      include: { user: { select: { id: true, email: true, name: true, lastLoginAt: true, mfaEnabled: true } }, role: { select: { key: true, name: true } } },
    });
    return rows.map((m) => ({ id: m.id, status: m.status, role: m.role, user: m.user, joinedAt: m.createdAt }));
  }

  /** Keeps at least one active organization administrator. */
  private async assertNotLastAdmin(organizationId: string, memberId: string) {
    const admins = await this.db.organizationMember.findMany({ where: { organizationId, status: 'ACTIVE', role: { key: 'ORG_ADMIN' } }, select: { id: true } });
    if (admins.length === 1 && admins[0].id === memberId) {
      throw new AppError(HttpStatus.CONFLICT, 'LAST_ADMIN', 'An organization needs at least one active administrator.');
    }
  }

  async updateMember(auth: AuthContext, memberId: string, input: { roleKey?: RoleKey; status?: 'ACTIVE' | 'DISABLED' }) {
    const m = await this.db.organizationMember.findFirst({ where: { id: memberId, organizationId: auth.organizationId }, include: { role: true } });
    if (!m) throw notFound('Member');
    if (m.userId === auth.userId) throw new AppError(HttpStatus.CONFLICT, 'SELF_CHANGE', 'You cannot change your own role or access. Ask another administrator.');
    if ((input.roleKey && input.roleKey !== 'ORG_ADMIN') || input.status === 'DISABLED') {
      if (m.role.key === 'ORG_ADMIN') await this.assertNotLastAdmin(auth.organizationId, m.id);
    }
    const data: { roleId?: string; status?: 'ACTIVE' | 'DISABLED' } = {};
    if (input.roleKey) data.roleId = (await this.role(input.roleKey)).id;
    if (input.status) data.status = input.status;
    await this.db.organizationMember.update({ where: { id: m.id }, data });
    if (input.status === 'DISABLED') {
      // Signs the member out everywhere immediately.
      await this.db.userSession.updateMany({ where: { userId: m.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    this.access.invalidate(m.userId);
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'member.update', resourceType: 'member', resourceId: m.id, metadata: { from: m.role.key, ...input } });
    return { updated: true };
  }

  async removeMember(auth: AuthContext, memberId: string) {
    const m = await this.db.organizationMember.findFirst({ where: { id: memberId, organizationId: auth.organizationId }, include: { role: true } });
    if (!m) throw notFound('Member');
    if (m.userId === auth.userId) throw new AppError(HttpStatus.CONFLICT, 'SELF_CHANGE', 'You cannot remove yourself.');
    if (m.role.key === 'ORG_ADMIN') await this.assertNotLastAdmin(auth.organizationId, m.id);
    await this.db.organizationMember.delete({ where: { id: m.id } });
    this.access.invalidate(m.userId);
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'member.remove', resourceType: 'member', resourceId: m.id });
    return { removed: true };
  }

  async invitations(organizationId: string) {
    const rows = await this.db.userInvitation.findMany({ where: { organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    const roles = await this.db.role.findMany({ where: { id: { in: rows.map((r) => r.roleId) } } });
    const byId = new Map(roles.map((r) => [r.id, r]));
    return rows.map((r) => ({ id: r.id, email: r.email, role: { key: byId.get(r.roleId)?.key, name: byId.get(r.roleId)?.name }, expiresAt: r.expiresAt, createdAt: r.createdAt }));
  }

  async invite(auth: AuthContext, input: { email: string; roleKey: RoleKey }) {
    const existing = await this.db.organizationMember.findFirst({ where: { organizationId: auth.organizationId, user: { email: input.email } } });
    if (existing) throw new AppError(HttpStatus.CONFLICT, 'ALREADY_MEMBER', 'This person is already a member of your organization.');
    const role = await this.role(input.roleKey);
    const token = `inv_${randomToken(32)}`;
    // Re-inviting the same address replaces older pending invitations.
    await this.db.userInvitation.updateMany({ where: { organizationId: auth.organizationId, email: input.email, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    const inv = await this.db.userInvitation.create({
      data: { organizationId: auth.organizationId, email: input.email, roleId: role.id, tokenHash: pepperHash(token), invitedById: auth.userId, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) },
    });
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'member.invite', resourceType: 'invitation', resourceId: inv.id, metadata: { email: input.email, role: input.roleKey } });
    return { id: inv.id, email: inv.email, expiresAt: inv.expiresAt, inviteUrl: `${env().ADMIN_PUBLIC_URL}/invite?token=${encodeURIComponent(token)}`, delivery: 'link' as const };
  }

  async revokeInvitation(auth: AuthContext, id: string) {
    const r = await this.db.userInvitation.updateMany({ where: { id, organizationId: auth.organizationId, acceptedAt: null }, data: { revokedAt: new Date() } });
    if (!r.count) throw notFound('Invitation');
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'member.invite_revoked', resourceType: 'invitation', resourceId: id });
    return { revoked: true };
  }

  private async loadInvitation(token: string) {
    const inv = await this.db.userInvitation.findUnique({ where: { tokenHash: pepperHash(token) }, include: { organization: { select: { name: true, status: true } } } });
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date() || inv.organization.status !== 'ACTIVE') {
      throw new AppError(HttpStatus.NOT_FOUND, 'INVITATION_INVALID', 'This invitation is invalid, expired or already used. Ask your administrator for a new one.');
    }
    return inv;
  }

  /** Public preview for the invitation page. */
  async preview(token: string) {
    const inv = await this.loadInvitation(token);
    const role = await this.db.role.findUnique({ where: { id: inv.roleId } });
    const user = await this.db.user.findUnique({ where: { email: inv.email }, select: { id: true } });
    return { organizationName: inv.organization.name, email: inv.email, role: role?.name, existingAccount: !!user, expiresAt: inv.expiresAt };
  }

  /**
   * Accepts an invitation. New people choose a name and password; people who already have an
   * account confirm with their current password. Either way they are signed in afterwards.
   */
  async accept(input: { token: string; name?: string; password?: string }, meta: ClientMeta) {
    const inv = await this.loadInvitation(input.token);
    if (!input.password) throw new AppError(HttpStatus.BAD_REQUEST, 'PASSWORD_REQUIRED', 'Enter a password.');
    let user = await this.db.user.findUnique({ where: { email: inv.email } });
    if (user) {
      if (!(await verify(user.passwordHash, input.password).catch(() => false))) throw new AppError(HttpStatus.UNAUTHORIZED, 'INVALID_CREDENTIALS', 'Password is incorrect for this existing account.');
      if (user.mfaEnabled) throw new AppError(HttpStatus.CONFLICT, 'SIGN_IN_FIRST', 'This account uses two-step sign-in. Sign in first, then open the invitation link again.');
    } else {
      if (!input.name) throw new AppError(HttpStatus.BAD_REQUEST, 'NAME_REQUIRED', 'Enter your name.');
      user = await this.db.user.create({ data: { email: inv.email, name: input.name, passwordHash: await hash(input.password, ARGON), emailVerifiedAt: new Date() } });
    }
    const claimed = await this.db.userInvitation.updateMany({ where: { id: inv.id, acceptedAt: null, revokedAt: null }, data: { acceptedAt: new Date() } });
    if (claimed.count !== 1) throw new AppError(HttpStatus.CONFLICT, 'INVITATION_USED', 'This invitation was already used.');
    await this.db.organizationMember.upsert({
      where: { organizationId_userId: { organizationId: inv.organizationId, userId: user.id } },
      create: { organizationId: inv.organizationId, userId: user.id, roleId: inv.roleId, invitedById: inv.invitedById },
      update: { roleId: inv.roleId, status: 'ACTIVE' },
    });
    this.access.invalidate(user.id);
    await this.audit.record({ organizationId: inv.organizationId, actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'member.joined', resourceType: 'invitation', resourceId: inv.id, ...meta });
    return this.auth.startSession(user.id, inv.organizationId, meta);
  }
}
