export function hasPermission(admin, permission) {
  return Boolean(
    admin
    && typeof permission === 'string'
    && Array.isArray(admin.permissions)
    && admin.permissions.includes(permission),
  );
}
