import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminRole, createAdminUser, getAdminRoles, getAdminUsers, updateAdminUser } from './adminUsers.js';

test('role management service uses the protected roles endpoint for listing and creation', async (context) => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  context.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    if (options.method === 'POST') return new Response(JSON.stringify({ role: { key: 'SUPERVISOR', name: 'Supervisor' } }), { status: 201 });
    return new Response(JSON.stringify({ roles: [{ key: 'CASHIER', name: 'Cashier', system: true }] }), { status: 200 });
  };

  const listed = await getAdminRoles();
  const created = await createAdminRole('Supervisor');
  assert.equal(listed[0].key, 'CASHIER');
  assert.equal(created.key, 'SUPERVISOR');
  assert.deepEqual(requests.map(({ options }) => options.method || 'GET'), ['GET', 'POST']);
  assert.ok(requests.every(({ url }) => url.endsWith('/admin/users/roles')));
  assert.ok(requests.every(({ options }) => options.credentials === 'include' && options.headers['X-Glamour-Admin'] === '1'));
  assert.equal(JSON.parse(requests[1].options.body).name, 'Supervisor');
});

test('account management service lists and updates accounts through the existing protected API', async (context) => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  context.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    if (options.method === 'POST') return new Response(JSON.stringify({ admin: { id: 'new', role: 'CASHIER', email: 'cashier@example.test' } }), { status: 201 });
    if (options.method === 'PATCH') return new Response(JSON.stringify({ account: { id: 'managed', role: 'KITCHEN', email: 'kitchen@example.test', isActive: false } }), { status: 200 });
    return new Response(JSON.stringify({ accounts: [{ id: 'managed', role: 'CASHIER', email: 'cashier@example.test', isActive: true }] }), { status: 200 });
  };

  const listed = await getAdminUsers();
  const created = await createAdminUser({ name: 'Cafe Cashier', email: 'cashier@example.test', role: 'CASHIER', password: 'a-long-local-password' });
  const edited = await updateAdminUser('managed', { name: 'Kitchen One', role: 'KITCHEN' });
  const passwordReset = await updateAdminUser('managed', { password: 'another-local-password' });
  const updated = await updateAdminUser('managed', { isActive: false });
  assert.equal(listed[0].id, 'managed');
  assert.equal(created.role, 'CASHIER');
  assert.equal(edited.role, 'KITCHEN');
  assert.equal(passwordReset.id, 'managed');
  assert.equal(updated.isActive, false);
  assert.deepEqual(requests.map(({ options }) => options.method || 'GET'), ['GET', 'POST', 'PATCH', 'PATCH', 'PATCH']);
  assert.equal(requests[0].url, '/api/admin/users');
  assert.equal(requests[1].url, '/api/admin/users');
  assert.equal(requests.every(({ options }) => options.credentials === 'include'), true);
  assert.equal(requests.every(({ options }) => options.headers['X-Glamour-Admin'] === '1'), true);
  assert.equal(JSON.parse(requests[1].options.body).password, 'a-long-local-password');
  assert.equal(JSON.parse(requests[2].options.body).role, 'KITCHEN');
  assert.equal(JSON.parse(requests[3].options.body).password, 'another-local-password');
  assert.equal(JSON.parse(requests[4].options.body).isActive, false);
});
