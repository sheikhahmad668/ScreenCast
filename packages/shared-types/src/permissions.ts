import type { RoleKey } from './enums';

/** Every permission the backend enforces. Seeded into the `permissions` table. */
export const PERMISSIONS = {
  ORG_READ: 'org:read',
  ORG_MANAGE: 'org:manage',
  USERS_READ: 'users:read',
  USERS_MANAGE: 'users:manage',
  DEVICES_READ: 'devices:read',
  DEVICES_MANAGE: 'devices:manage',
  DEVICES_REVOKE: 'devices:revoke',
  GROUPS_READ: 'groups:read',
  GROUPS_MANAGE: 'groups:manage',
  VIDEOS_READ: 'videos:read',
  VIDEOS_MANAGE: 'videos:manage',
  BROADCASTS_READ: 'broadcasts:read',
  BROADCASTS_MANAGE: 'broadcasts:manage',
  BROADCASTS_CONTROL: 'broadcasts:control',
  BROADCASTS_EMERGENCY_STOP: 'broadcasts:emergency_stop',
  ANALYTICS_READ: 'analytics:read',
  AUDIT_READ: 'audit:read',
  NOTIFICATIONS_READ: 'notifications:read',
  PLATFORM_MANAGE: 'platform:manage',
} as const;
export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
export const ALL_PERMISSIONS = Object.values(PERMISSIONS) as Permission[];

const P = PERMISSIONS;
const READ_ONLY: Permission[] = [
  P.ORG_READ,
  P.DEVICES_READ,
  P.GROUPS_READ,
  P.VIDEOS_READ,
  P.BROADCASTS_READ,
  P.NOTIFICATIONS_READ,
];

/** Default system role -> permission mapping (seeded into role_permissions). */
export const ROLE_PERMISSIONS: Record<RoleKey, Permission[]> = {
  SUPER_ADMIN: ALL_PERMISSIONS,
  ORG_ADMIN: ALL_PERMISSIONS.filter((p) => p !== P.PLATFORM_MANAGE),
  BROADCAST_MANAGER: [
    ...READ_ONLY,
    P.VIDEOS_MANAGE,
    P.BROADCASTS_MANAGE,
    P.BROADCASTS_CONTROL,
    P.BROADCASTS_EMERGENCY_STOP,
    P.ANALYTICS_READ,
  ],
  DEVICE_MANAGER: [...READ_ONLY, P.DEVICES_MANAGE, P.DEVICES_REVOKE, P.GROUPS_MANAGE],
  ANALYST: [...READ_ONLY, P.ANALYTICS_READ],
  VIEWER: READ_ONLY,
};

export const ROLE_LABELS: Record<RoleKey, string> = {
  SUPER_ADMIN: 'Super Administrator',
  ORG_ADMIN: 'Organization Administrator',
  BROADCAST_MANAGER: 'Broadcast Manager',
  DEVICE_MANAGER: 'Device Manager',
  ANALYST: 'Analyst',
  VIEWER: 'Viewer',
};
