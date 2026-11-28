/**
 * Permission catalogue. Roles are stored in the database as lists of these keys,
 * so new staff roles (receptionist, accountant, manager, ...) need no code change.
 */

export const PERMISSION_GROUPS = [
  {
    group: 'Dashboard',
    permissions: [{ key: 'dashboard:view', label: 'View overview dashboard' }],
  },
  {
    group: 'Bookings',
    permissions: [
      { key: 'bookings:read', label: 'View bookings' },
      { key: 'bookings:create', label: 'Create bookings' },
      { key: 'bookings:update', label: 'Modify bookings (dates, rooms, guests, pricing)' },
      { key: 'bookings:status', label: 'Confirm, check in, check out, mark no-show' },
      { key: 'bookings:cancel', label: 'Cancel bookings and decide cancellation requests' },
      { key: 'bookings:export', label: 'Export bookings' },
    ],
  },
  {
    group: 'Payments',
    permissions: [
      { key: 'payments:read', label: 'View payments' },
      { key: 'payments:record', label: 'Record payments' },
      { key: 'payments:verify', label: 'Verify or reject guest-submitted payments' },
      { key: 'payments:refund', label: 'Record refunds and void transactions' },
    ],
  },
  {
    group: 'Rooms & inventory',
    permissions: [
      { key: 'rooms:read', label: 'View rooms and room board' },
      { key: 'rooms:manage', label: 'Manage categories, rooms, photos and blocks' },
      { key: 'inventory:read', label: 'View inventory calendar' },
      { key: 'inventory:manage', label: 'Manage restrictions and stop-sell' },
    ],
  },
  {
    group: 'Pricing',
    permissions: [
      { key: 'pricing:read', label: 'View pricing' },
      { key: 'pricing:manage', label: 'Manage prices and rate rules' },
      { key: 'promotions:manage', label: 'Manage promotions and coupons' },
    ],
  },
  {
    group: 'Finance & analytics',
    permissions: [
      { key: 'finance:read', label: 'View booking register and financial reports' },
      { key: 'finance:export', label: 'Export financial reports' },
      { key: 'finance:import', label: 'Import legacy Excel register' },
      { key: 'analytics:read', label: 'View analytics' },
    ],
  },
  {
    group: 'Website',
    permissions: [{ key: 'content:manage', label: 'Manage website content and media' }],
  },
  {
    group: 'Channels',
    permissions: [
      { key: 'channels:read', label: 'View channel connections and sync logs' },
      { key: 'channels:manage', label: 'Manage channel connections, mappings and sync' },
    ],
  },
  {
    group: 'Administration',
    permissions: [
      { key: 'users:manage', label: 'Manage staff and guest accounts' },
      { key: 'roles:manage', label: 'Manage roles and permissions' },
      { key: 'audit:read', label: 'View audit logs' },
      { key: 'notifications:read', label: 'View notifications' },
      { key: 'settings:manage', label: 'Manage hotel settings and policies' },
    ],
  },
] as const;

type Group = (typeof PERMISSION_GROUPS)[number];
export type Permission = Group['permissions'][number]['key'];

export const ALL_PERMISSIONS: Permission[] = PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.key));

/** Wildcard granting every permission (ADMIN). */
export const WILDCARD_PERMISSION = '*';

export const SYSTEM_ROLES = {
  ADMIN: 'ADMIN',
  GUEST: 'GUEST',
} as const;

export function hasPermission(granted: readonly string[], required: Permission | Permission[]): boolean {
  if (granted.includes(WILDCARD_PERMISSION)) return true;
  const list = Array.isArray(required) ? required : [required];
  return list.every((p) => granted.includes(p));
}

export function hasAnyPermission(granted: readonly string[], required: Permission[]): boolean {
  if (granted.includes(WILDCARD_PERMISSION)) return true;
  return required.some((p) => granted.includes(p));
}

export function isPermission(value: string): value is Permission {
  return (ALL_PERMISSIONS as string[]).includes(value);
}
