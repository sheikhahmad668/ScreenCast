/**
 * Seeds reference data required in EVERY environment: system roles, permissions,
 * subscription plans and provider status rows.
 *
 * No demo organizations, users, devices or statistics are seeded: every number in the
 * dashboard comes from real registrations, devices and broadcasts.
 */
import 'dotenv/config';
import { ALL_PERMISSIONS, ROLE_KEYS, ROLE_LABELS, ROLE_PERMISSIONS } from '@screencast/shared-types';
import { createPrismaClient } from '../src';

const prisma = createPrismaClient({ poolSize: 2 });

const PLANS = [
  { key: 'starter', name: 'Starter', maxScreens: 10, priceMonthlyCents: 2900, priceAnnualCents: 29000 },
  { key: 'professional', name: 'Professional', maxScreens: 100, priceMonthlyCents: 19900, priceAnnualCents: 199000 },
  { key: 'business', name: 'Business', maxScreens: 1000, priceMonthlyCents: 149900, priceAnnualCents: 1499000 },
  { key: 'enterprise', name: 'Enterprise', maxScreens: 10000, priceMonthlyCents: null, priceAnnualCents: null },
  { key: 'global-enterprise', name: 'Global Enterprise', maxScreens: 100000, priceMonthlyCents: null, priceAnnualCents: null, requiresApproval: true },
];

async function main() {
  for (const key of ALL_PERMISSIONS) {
    await prisma.permission.upsert({ where: { key }, update: {}, create: { key } });
  }
  const perms = await prisma.permission.findMany();
  const permId = new Map(perms.map((p) => [p.key, p.id]));

  for (const key of ROLE_KEYS) {
    const existing = await prisma.role.findFirst({ where: { key, organizationId: null } });
    const role = existing
      ? await prisma.role.update({ where: { id: existing.id }, data: { name: ROLE_LABELS[key], isSystem: true } })
      : await prisma.role.create({ data: { key, name: ROLE_LABELS[key], isSystem: true } });
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: ROLE_PERMISSIONS[key].map((p) => ({ roleId: role.id, permissionId: permId.get(p)! })),
    });
  }

  for (const plan of PLANS) {
    await prisma.subscriptionPlan.upsert({ where: { key: plan.key }, update: plan, create: plan });
  }

  for (const provider of ['YOUTUBE', 'VIMEO', 'FACEBOOK', 'TIKTOK', 'INSTAGRAM', 'X', 'MP4', 'HLS', 'DASH'] as const) {
    await prisma.providerStatus.upsert({ where: { provider }, update: {}, create: { provider } });
  }

  console.log(`Seeded ${ALL_PERMISSIONS.length} permissions, ${ROLE_KEYS.length} roles, ${PLANS.length} plans.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
