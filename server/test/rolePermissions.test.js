import test from 'node:test';
import assert from 'node:assert/strict';
import { AdminUser } from '../src/models/AdminUser.js';
import { permissionsForRole, resolveAdminRole, roleHasPermission } from '../src/auth/rolePermissions.js';

test('central role matrix grants exact cashier, kitchen and manager boundaries', () => {
  assert.equal(roleHasPermission('OWNER', 'users:manage'), true);
  assert.equal(roleHasPermission('OWNER', 'settings:manage'), true);

  assert.equal(roleHasPermission('MANAGER', 'inventory:manage'), true);
  assert.equal(roleHasPermission('MANAGER', 'reports:read'), true);
  assert.equal(roleHasPermission('MANAGER', 'users:manage'), false);
  assert.equal(roleHasPermission('MANAGER', 'settings:manage'), false);
  for (const permission of [
    'dashboard:read', 'pos:use', 'orders:read', 'orders:status', 'kitchen:read', 'menu:read', 'menu:manage',
    'customers:read', 'inventory:read', 'inventory:manage', 'reports:read', 'staff:read', 'staff:manage',
    'notifications:read', 'contact:read', 'contact:manage', 'orders:payment-history',
  ]) assert.equal(roleHasPermission('MANAGER', permission), true, `Manager needs ${permission}`);
  for (const permission of [
    'users:manage', 'settings:read', 'settings:manage', 'menu:delete', 'staff:delete',
    'orders:payment:manage', 'notifications:manage',
  ]) assert.equal(roleHasPermission('MANAGER', permission), false, `Manager must not have ${permission}`);

  assert.equal(roleHasPermission('CASHIER', 'pos:use'), true);
  assert.equal(roleHasPermission('CASHIER', 'orders:receipt'), true);
  assert.equal(roleHasPermission('CASHIER', 'inventory:read'), false);
  assert.equal(roleHasPermission('CASHIER', 'staff:read'), false);
  assert.equal(roleHasPermission('CASHIER', 'reports:read'), false);

  assert.equal(roleHasPermission('KITCHEN', 'kitchen:read'), true);
  assert.equal(roleHasPermission('KITCHEN', 'kitchen:status'), true);
  assert.equal(roleHasPermission('KITCHEN', 'kitchen:history'), false);
  assert.equal(roleHasPermission('KITCHEN', 'pos:use'), false);
  assert.equal(roleHasPermission('KITCHEN', 'orders:payment-history'), false);
  assert.equal(roleHasPermission('KITCHEN', 'inventory:read'), false);
});

test('OWNER session permissions include owner-only navigation and management capabilities', () => {
  const ownerPermissions = permissionsForRole('OWNER');
  for (const permission of ['users:manage', 'settings:read', 'settings:manage', 'menu:delete', 'staff:delete', 'orders:payment:manage', 'notifications:manage']) {
    assert.equal(ownerPermissions.includes(permission), true, `${permission} must be returned to the OWNER frontend session`);
    assert.equal(roleHasPermission('OWNER', permission), true);
  }
});

test('legacy STAFF remains supported without being reinterpreted as CASHIER or KITCHEN', () => {
  assert.equal(AdminUser.schema.path('role').doValidateSync('STAFF'), undefined);
  assert.equal(roleHasPermission('STAFF', 'pos:use'), true);
  assert.equal(roleHasPermission('STAFF', 'kitchen:read'), true);
  assert.equal(roleHasPermission('STAFF', 'inventory:read'), true);
  assert.equal(roleHasPermission('STAFF', 'users:manage'), false);
  assert.equal(roleHasPermission('STAFF', 'reports:read'), false);
  assert.equal(roleHasPermission('UNKNOWN', 'pos:use'), false);
  assert.equal(permissionsForRole('UNKNOWN').length, 0);
});

test('new auth and audit schema role values are accepted without database migration', () => {
  for (const role of ['OWNER', 'MANAGER', 'STAFF', 'CASHIER', 'KITCHEN']) {
    assert.equal(AdminUser.schema.path('role').doValidateSync(role), undefined);
  }
  assert.equal(AdminUser.schema.path('role').enumValues.length, 0);
  assert.equal(AdminUser.schema.path('role').doValidateSync('FLOOR_SUPERVISOR'), undefined);
  assert.ok(AdminUser.schema.path('role').doValidateSync('invalid-role'));
});

test('custom database roles resolve only stored permissions and default to no access', async () => {
  const customRoles = [{ key: 'FLOOR_SUPERVISOR', permissions: [] }];
  const roles = { findOne: ({ key }) => ({ select: () => ({ lean: async () => customRoles.find((role) => role.key === key) || null }) }) };
  assert.deepEqual(await resolveAdminRole('FLOOR_SUPERVISOR', roles), { role: 'FLOOR_SUPERVISOR', permissions: [] });
  assert.deepEqual(await resolveAdminRole('MISSING_ROLE', roles), null);
  customRoles[0].permissions = ['orders:read', 'users:manage', '*', 'not:a:permission'];
  assert.deepEqual(await resolveAdminRole('FLOOR_SUPERVISOR', roles), { role: 'FLOOR_SUPERVISOR', permissions: ['orders:read', 'users:manage'] });
});
