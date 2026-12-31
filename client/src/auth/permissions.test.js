import test from 'node:test';
import assert from 'node:assert/strict';
import { hasPermission } from './permissions.js';

test('frontend section gates consume the backend session permission list and fail closed', () => {
  const cashier = { role: 'CASHIER', permissions: ['pos:use', 'orders:read'] };
  const owner = { role: 'OWNER', permissions: ['users:manage'] };
  assert.equal(hasPermission(cashier, 'pos:use'), true);
  assert.equal(hasPermission(cashier, 'reports:read'), false);
  assert.equal(hasPermission(owner, 'users:manage'), true);
  assert.equal(hasPermission({ role: 'MANAGER', permissions: ['staff:read'] }, 'users:manage'), false);
  assert.equal(hasPermission({ role: 'OWNER' }, 'users:manage'), false);
  assert.equal(hasPermission(null, 'pos:use'), false);
});
