import { AdminRole } from '../models/AdminRole.js';

const managerPermissions = [
  'dashboard:read', 'orders:read', 'orders:status', 'orders:receipt', 'orders:payment-history',
  'pos:use', 'kitchen:read', 'kitchen:status', 'kitchen:priority', 'kitchen:history', 'menu:read', 'menu:manage', 'customers:read',
  'inventory:read', 'inventory:manage', 'reports:read', 'staff:read', 'staff:manage', 'contact:read', 'contact:manage',
  'notifications:read',
];
const ownerOnlyPermissions = [
  'users:manage', 'settings:read', 'settings:manage', 'menu:delete', 'staff:delete',
  'orders:payment:manage', 'notifications:manage',
];
export const ROLE_PERMISSIONS = Object.freeze({
  OWNER: Object.freeze(['*']),
  MANAGER: Object.freeze(managerPermissions),
  // Keep the established staff login useful while withholding financial reports,
  // owner settings, account administration, and staff write access.
  STAFF: Object.freeze([
    'orders:read', 'orders:status', 'orders:receipt', 'orders:payment-history', 'pos:use',
    'kitchen:read', 'kitchen:status', 'kitchen:priority', 'kitchen:history', 'menu:read', 'inventory:read',
    'staff:read', 'notifications:read', 'reports:inventory',
  ]),
  CASHIER: Object.freeze([
    'orders:read', 'orders:status', 'orders:receipt', 'orders:payment-history', 'pos:use',
  ]),
  KITCHEN: Object.freeze(['kitchen:read', 'kitchen:status']),
});

const allPermissions = new Set([...Object.values(ROLE_PERMISSIONS).flat(), ...ownerOnlyPermissions]);

export function isSupportedAdminRole(role) {
  return Object.hasOwn(ROLE_PERMISSIONS, role);
}

export function roleHasPermission(role, permission) {
  const permissions = ROLE_PERMISSIONS[role];
  return Boolean(permissions && (permissions.includes('*') || permissions.includes(permission)));
}

export function permissionsForRole(role) {
  const permissions = ROLE_PERMISSIONS[role];
  if (!permissions) return [];
  return permissions.includes('*')
    ? [...new Set([...Object.values(ROLE_PERMISSIONS).flat(), ...ownerOnlyPermissions].filter((permission) => permission !== '*'))]
    : [...permissions];
}

export async function resolveAdminRole(role, roles = AdminRole) {
  if (typeof role !== 'string' || !/^[A-Z][A-Z0-9_]{0,39}$/.test(role)) return null;
  if (isSupportedAdminRole(role)) return { role, permissions: permissionsForRole(role) };
  const storedRole = await roles.findOne({ key: role }).select('key permissions').lean();
  if (!storedRole) return null;
  const permissions = Array.isArray(storedRole.permissions)
    ? [...new Set(storedRole.permissions.filter((permission) => permission !== '*' && allPermissions.has(permission)))]
    : [];
  return { role, permissions };
}
