import { HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AppError, notFound } from '../common/errors';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AuthContext } from '../auth/auth.types';

const LIVE_SUBSCRIPTION = ['TRIALING', 'ACTIVE', 'PAST_DUE'] as const;
export const TRIAL_PLAN_KEY = 'professional';
export const TRIAL_DAYS = 14;
const FALLBACK_PLAN_KEY = 'starter';

/**
 * Plans, screen quotas and usage. Quotas are enforced when a screen is paired.
 * No payment provider is connected in this build: plan changes are made by the platform operator
 * (PLATFORM_MANAGE) after an upgrade request; nothing is charged automatically.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.prisma.client;
  }

  async current(organizationId: string) {
    const sub = await this.db.subscription.findFirst({ where: { organizationId, status: { in: [...LIVE_SUBSCRIPTION] } }, orderBy: { createdAt: 'desc' }, include: { plan: true } });
    const plan = sub?.plan ?? (await this.db.subscriptionPlan.findUnique({ where: { key: FALLBACK_PLAN_KEY } }));
    const quota = sub?.screenQuotaOverride ?? plan?.maxScreens ?? 10;
    const used = await this.db.device.count({ where: { organizationId, deletedAt: null, status: { not: 'REVOKED' } } });
    const trialExpired = sub?.status === 'TRIALING' && !!sub.currentPeriodEnd && sub.currentPeriodEnd < new Date();
    return { subscription: sub, plan, quota, used, remaining: Math.max(0, quota - used), trialExpired };
  }

  async assertCanAddScreen(organizationId: string) {
    const c = await this.current(organizationId);
    if (c.trialExpired) throw new AppError(HttpStatus.PAYMENT_REQUIRED, 'TRIAL_EXPIRED', 'Your trial has ended. Request a plan on the Billing page to pair more screens.');
    if (c.used >= c.quota) throw new AppError(HttpStatus.PAYMENT_REQUIRED, 'PLAN_LIMIT_REACHED', `Your ${c.plan?.name ?? 'current'} plan allows ${c.quota} screens and ${c.used} are in use. Remove a screen or request a larger plan.`, { quota: c.quota, used: c.used });
  }

  async startTrial(organizationId: string) {
    const plan = await this.db.subscriptionPlan.findUnique({ where: { key: TRIAL_PLAN_KEY } });
    if (!plan) return null;
    const now = new Date();
    return this.db.subscription.create({ data: { organizationId, planId: plan.id, status: 'TRIALING', currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + TRIAL_DAYS * 86_400_000) } });
  }

  async overview(organizationId: string) {
    const c = await this.current(organizationId);
    const plans = await this.db.subscriptionPlan.findMany({ where: { active: true }, orderBy: { maxScreens: 'asc' } });
    const invoices = await this.db.invoice.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, take: 24 });
    return {
      plan: c.plan,
      status: c.subscription?.status ?? 'NONE',
      periodEnd: c.subscription?.currentPeriodEnd ?? null,
      quota: c.quota,
      used: c.used,
      remaining: c.remaining,
      trialExpired: c.trialExpired,
      plans,
      invoices,
      paymentProvider: null,
      note: 'No payment provider is connected. Plan changes are applied by the platform operator after a request.',
    };
  }

  async requestUpgrade(auth: AuthContext, planKey: string, message?: string) {
    const plan = await this.db.subscriptionPlan.findUnique({ where: { key: planKey } });
    if (!plan || !plan.active) throw notFound('Plan');
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'billing.upgrade_requested', resourceType: 'plan', resourceId: plan.id, metadata: { planKey, message: message ?? null, requiresApproval: plan.requiresApproval } });
    await this.notifications.notifyOrg(auth.organizationId, { type: 'billing.upgrade_requested', severity: 'INFO', title: `Plan request sent: ${plan.name}`, body: plan.requiresApproval ? 'This plan needs a capacity review before it is activated.' : 'The platform operator will apply it and confirm.' });
    return { requested: true, plan: plan.key };
  }

  // ── platform operator ──
  /** Platform operator view: every organization with its plan and screen usage. */
  async platformOrganizations() {
    const orgs = await this.db.organization.findMany({
      where: { deletedAt: null },
      orderBy: { createdAt: 'asc' },
      take: 500,
      select: { id: true, name: true, slug: true, createdAt: true, subscriptions: { orderBy: { createdAt: 'desc' }, take: 1, include: { plan: true } }, _count: { select: { members: true } } },
    });
    const used = await this.db.device.groupBy({ by: ['organizationId'], where: { deletedAt: null, status: { not: 'REVOKED' } }, _count: { _all: true } });
    const byOrg = new Map(used.map((u) => [u.organizationId, u._count._all]));
    return orgs.map((o) => {
      const sub = o.subscriptions[0];
      return { id: o.id, name: o.name, slug: o.slug, createdAt: o.createdAt, members: o._count.members, screens: byOrg.get(o.id) ?? 0, plan: sub?.plan.key ?? null, planName: sub?.plan.name ?? null, status: sub?.status ?? 'NONE', quota: sub?.screenQuotaOverride ?? sub?.plan.maxScreens ?? null };
    });
  }

  async pendingRequests() {
    return this.db.auditLog.findMany({ where: { action: 'billing.upgrade_requested' }, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  async setSubscription(actor: AuthContext, organizationId: string, input: { planKey: string; status: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED'; screenQuotaOverride?: number | null }) {
    const org = await this.db.organization.findUnique({ where: { id: organizationId } });
    if (!org) throw notFound('Organization');
    const plan = await this.db.subscriptionPlan.findUnique({ where: { key: input.planKey } });
    if (!plan) throw notFound('Plan');
    await this.db.subscription.updateMany({ where: { organizationId, status: { in: [...LIVE_SUBSCRIPTION] } }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    const now = new Date();
    const sub = await this.db.subscription.create({ data: { organizationId, planId: plan.id, status: input.status, screenQuotaOverride: input.screenQuotaOverride ?? null, currentPeriodStart: now, currentPeriodEnd: input.status === 'TRIALING' ? new Date(now.getTime() + TRIAL_DAYS * 86_400_000) : null } });
    await this.audit.record({ organizationId, actorType: 'USER', actorId: actor.userId, actorLabel: actor.email, action: 'billing.subscription_set', resourceType: 'subscription', resourceId: sub.id, metadata: input });
    return sub;
  }
}
