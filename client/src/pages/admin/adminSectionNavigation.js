import { hasPermission } from '../../auth/permissions.js';

export function resolveAdminSectionFromHash(hash, admin, navItems, fallback) {
  if (typeof hash !== 'string' || !hash.startsWith('#')) return fallback;
  const target = navItems.find((item) => item.href === hash && hasPermission(admin, item.permission));
  return target?.label || fallback;
}

export function getVisibleAdminNavigation(admin, navItems) {
  return navItems.filter((item) => hasPermission(admin, item.permission));
}
