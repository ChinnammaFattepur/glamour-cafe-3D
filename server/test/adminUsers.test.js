import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createAdminUsersRouter } from '../src/routes/adminUsers.js';
import { createManagerReviewReadOnlyGuard } from '../src/middleware/managerReviewReadOnly.js';

const origin = 'http://127.0.0.1:5173';
async function withServer(app, run) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally {
    const closed = new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await closed;
  }
}
function auth(role) { return (req, _res, next) => { req.admin = { id: 'current-user', role }; next(); }; }
function roleStore(initial = []) {
  const items = [...initial];
  const query = (selected = items) => ({
    select: () => ({ sort: () => ({ lean: async () => selected }), lean: async () => selected }),
  });
  return {
    find: () => query(),
    findOne: ({ key }) => query(items.find((item) => item.key === key) || null),
    exists: async ({ key }) => items.some((item) => item.key === key),
    create: async (role) => { items.push(role); return role; },
  };
}
function appFor({ role, users, roles = roleStore(), readOnly = false }) {
  const app = express();
  app.use(express.json());
  app.use(createManagerReviewReadOnlyGuard(readOnly));
  app.use('/api/admin/users', createAdminUsersRouter({ allowedOrigins: [origin], authenticate: auth(role), users, roles, hash: async (password) => `scrypt-test:${password.length}` }));
  app.use((error, _req, res, _next) => res.status(500).json({ message: 'Unexpected server error.' }));
  return app;
}
const body = { name: 'Cafe Cashier', email: 'cashier@example.test', password: 'a-long-local-password', role: 'CASHIER' };
const headers = { Origin: origin, 'X-Glamour-Admin': '1', 'Content-Type': 'application/json' };

test('OWNER can provision built-in role accounts with a hash and safe response', async () => {
  const created = [];
  const users = {
    exists: async () => false,
    create: async (user) => { created.push(user); return { _id: 'new-user-id', ...user }; },
  };
  await withServer(appFor({ role: 'OWNER', users }), async (base) => {
    for (const role of ['CASHIER', 'KITCHEN', 'MANAGER']) {
      const response = await fetch(`${base}/api/admin/users`, { method: 'POST', headers, body: JSON.stringify({ ...body, role }) });
      assert.equal(response.status, 201);
      const data = await response.json();
      assert.equal(data.admin.role, role);
      assert.equal(data.admin.email, body.email);
      assert.equal(Object.hasOwn(data.admin, 'passwordHash'), false);
    }
    assert.deepEqual(created, ['CASHIER', 'KITCHEN', 'MANAGER'].map((role) => ({ name: body.name, email: body.email, role, passwordHash: 'scrypt-test:21', isActive: true })));
  });
});

test('MANAGER cannot provision accounts and read-only mode takes precedence over OWNER permission', async () => {
  let writes = 0;
  const users = { exists: async () => false, create: async () => { writes += 1; return { _id: 'id' }; } };
  await withServer(appFor({ role: 'MANAGER', users }), async (base) => {
    const response = await fetch(`${base}/api/admin/users`, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(response.status, 403);
  });
  await withServer(appFor({ role: 'OWNER', users, readOnly: true }), async (base) => {
    const response = await fetch(`${base}/api/admin/users`, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'MANAGER_REVIEW_READ_ONLY');
  });
  assert.equal(writes, 0);
});

test('provisioning rejects role escalation, duplicate email, and missing CSRF/origin proof', async () => {
  let creates = 0;
  const users = { exists: async ({ email }) => email === 'duplicate@example.test', create: async () => { creates += 1; } };
  await withServer(appFor({ role: 'OWNER', users }), async (base) => {
    const escalated = await fetch(`${base}/api/admin/users`, { method: 'POST', headers, body: JSON.stringify({ ...body, role: 'OWNER' }) });
    assert.equal(escalated.status, 400);
    const duplicate = await fetch(`${base}/api/admin/users`, { method: 'POST', headers, body: JSON.stringify({ ...body, email: 'duplicate@example.test' }) });
    assert.equal(duplicate.status, 409);
    const noCsrf = await fetch(`${base}/api/admin/users`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(noCsrf.status, 403);
  });
  assert.equal(creates, 0);
});

test('OWNER can list managed accounts without password or session fields', async () => {
  const users = {
    find: (filter) => {
      assert.deepEqual(filter.role.$in.sort(), ['CASHIER', 'KITCHEN', 'MANAGER']);
      return { select: (fields) => {
        assert.equal(fields.includes('passwordHash'), false);
        return { sort: () => ({ lean: async () => [{
          _id: '64a000000000000000000001', name: 'Cafe Cashier', email: 'cashier@example.test',
          role: 'CASHIER', isActive: true, passwordHash: 'must-not-serialize', sessionVersion: 7,
        }] }) };
      } };
    },
  };
  await withServer(appFor({ role: 'OWNER', users }), async (base) => {
    const response = await fetch(`${base}/api/admin/users`);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.accounts[0].email, 'cashier@example.test');
    assert.equal(Object.hasOwn(payload.accounts[0], 'passwordHash'), false);
    assert.equal(Object.hasOwn(payload.accounts[0], 'sessionVersion'), false);
  });
});

test('OWNER can safely update managed accounts and changes invalidate their sessions', async () => {
  let saved;
  const users = {
    exists: async () => false,
    findOneAndUpdate: (filter, update, options) => {
      assert.deepEqual(filter, { _id: '64a000000000000000000001', role: { $in: ['CASHIER', 'KITCHEN', 'MANAGER'] } });
      assert.equal(options.runValidators, true);
      saved = update;
      return { select: () => ({ lean: async () => ({
        _id: filter._id, name: update.$set.name, email: update.$set.email, role: update.$set.role,
        isActive: update.$set.isActive, lastLoginAt: null, updatedAt: null,
      }) }) };
    },
  };
  await withServer(appFor({ role: 'OWNER', users }), async (base) => {
    const response = await fetch(`${base}/api/admin/users/64a000000000000000000001`, {
      method: 'PATCH', headers,
      body: JSON.stringify({ name: 'Updated Cashier', email: 'updated@example.test', role: 'KITCHEN', isActive: false, password: 'another-secure-password' }),
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.account.role, 'KITCHEN');
    assert.equal(payload.account.isActive, false);
    assert.equal(saved.$set.passwordHash, 'scrypt-test:23');
    assert.equal(saved.$inc.sessionVersion, 1);
  });
});

test('account management blocks role escalation, legacy or OWNER edits, non-OWNER access, and read-only writes', async () => {
  let writes = 0;
  const users = {
    find: () => ({ select: () => ({ sort: () => ({ lean: async () => [] }) }) }),
    exists: async () => false,
    findOneAndUpdate: () => { writes += 1; return { select: () => ({ lean: async () => null }) }; },
  };
  await withServer(appFor({ role: 'OWNER', users }), async (base) => {
    const escalation = await fetch(`${base}/api/admin/users/64a000000000000000000001`, {
      method: 'PATCH', headers, body: JSON.stringify({ role: 'OWNER' }),
    });
    assert.equal(escalation.status, 400);
    const protectedTarget = await fetch(`${base}/api/admin/users/64a000000000000000000001`, {
      method: 'PATCH', headers, body: JSON.stringify({ isActive: false }),
    });
    assert.equal(protectedTarget.status, 404);
  });
  await withServer(appFor({ role: 'MANAGER', users }), async (base) => {
    assert.equal((await fetch(`${base}/api/admin/users`)).status, 403);
  });
  await withServer(appFor({ role: 'OWNER', users, readOnly: true }), async (base) => {
    const response = await fetch(`${base}/api/admin/users/64a000000000000000000001`, {
      method: 'PATCH', headers, body: JSON.stringify({ isActive: false }),
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'MANAGER_REVIEW_READ_ONLY');
  });
  assert.equal(writes, 1);
});

test('OWNER can create a valid custom role and it is stored with no permissions', async () => {
  const roles = roleStore();
  const users = { exists: async () => false, create: async (user) => ({ _id: 'new-user-id', ...user }) };
  await withServer(appFor({ role: 'OWNER', users, roles }), async (base) => {
    const response = await fetch(`${base}/api/admin/users/roles`, {
      method: 'POST', headers, body: JSON.stringify({ name: 'Floor Supervisor' }),
    });
    assert.equal(response.status, 201);
    assert.deepEqual((await response.json()).role, {
      key: 'FLOOR_SUPERVISOR', name: 'Floor Supervisor', system: false, permissionsConfigured: false,
    });
    const listed = await fetch(`${base}/api/admin/users/roles`);
    const rolesPayload = await listed.json();
    assert.ok(rolesPayload.roles.some((item) => item.key === 'FLOOR_SUPERVISOR'));
    assert.deepEqual(await roles.findOne({ key: 'FLOOR_SUPERVISOR' }).select('permissions').lean(), {
      key: 'FLOOR_SUPERVISOR', name: 'Floor Supervisor', permissions: [],
    });

    const account = await fetch(`${base}/api/admin/users`, {
      method: 'POST', headers, body: JSON.stringify({ ...body, email: 'floor@example.test', role: 'FLOOR_SUPERVISOR' }),
    });
    assert.equal(account.status, 201);
    const accountPayload = await account.json();
    assert.deepEqual(accountPayload.admin.permissions, []);
  });
});

test('custom role creation rejects invalid and duplicate names and is owner-only', async () => {
  const roles = roleStore([{ key: 'SUPERVISOR', name: 'Supervisor', permissions: [] }]);
  const users = { exists: async () => false, create: async () => { throw new Error('unexpected account create'); } };
  await withServer(appFor({ role: 'OWNER', users, roles }), async (base) => {
    for (const name of ['', 'A', '2nd Shift', 'Owner']) {
      const response = await fetch(`${base}/api/admin/users/roles`, { method: 'POST', headers, body: JSON.stringify({ name }) });
      assert.ok([400, 409].includes(response.status), `${name}: ${response.status}`);
    }
    const duplicate = await fetch(`${base}/api/admin/users/roles`, { method: 'POST', headers, body: JSON.stringify({ name: 'supervisor' }) });
    assert.equal(duplicate.status, 409);
  });
  await withServer(appFor({ role: 'MANAGER', users, roles }), async (base) => {
    const response = await fetch(`${base}/api/admin/users/roles`, { method: 'POST', headers, body: JSON.stringify({ name: 'Assistant' }) });
    assert.equal(response.status, 403);
  });
  await withServer(appFor({ role: 'SUPERVISOR', users, roles }), async (base) => {
    const response = await fetch(`${base}/api/admin/users/roles`);
    assert.equal(response.status, 403);
  });
});
