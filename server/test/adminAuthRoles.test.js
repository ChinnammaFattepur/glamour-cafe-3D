import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createAdminAuthRouter } from '../src/routes/adminAuth.js';
import { signAdminToken, verifyAdminToken, hashPassword } from '../src/auth/adminSecurity.js';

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

test('existing authentication system issues valid sessions for every supported role', async () => {
  const oldSecret = process.env.ADMIN_JWT_SECRET;
  const oldReadOnly = process.env.MANAGER_REVIEW_READ_ONLY;
  process.env.ADMIN_JWT_SECRET = 'role-test-secret-with-more-than-thirty-two-bytes';
  process.env.MANAGER_REVIEW_READ_ONLY = 'false';
  const passwordHash = await hashPassword('valid-role-test-password');
  const account = { _id: 'role-account-id', id: 'role-account-id', name: 'Role Test', email: 'role@example.test', role: 'OWNER', isActive: true, sessionVersion: 2, passwordHash, save: async () => {} };
  const adminModel = { findOne: () => ({ select: async () => account }) };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/auth', createAdminAuthRouter({ allowedOrigins: [origin], adminModel }));
  try {
    await withServer(app, async (base) => {
      for (const role of ['OWNER', 'MANAGER', 'STAFF', 'CASHIER', 'KITCHEN']) {
        account.role = role;
        const response = await fetch(`${base}/api/admin/auth/login`, {
          method: 'POST',
          headers: { Origin: origin, 'X-Glamour-Admin': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: account.email, password: 'valid-role-test-password' }),
        });
        assert.equal(response.status, 200, role);
        const data = await response.json();
        assert.equal(data.admin.role, role);
        assert.ok(Array.isArray(data.admin.permissions));
        assert.match(response.headers.get('set-cookie') || '', /glamour_admin_session=/);
      }
      const invalid = await fetch(`${base}/api/admin/auth/login`, {
        method: 'POST',
        headers: { Origin: origin, 'X-Glamour-Admin': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: account.email, password: 'incorrect-role-password' }),
      });
      assert.equal(invalid.status, 401);
    });
  } finally {
    if (oldSecret === undefined) delete process.env.ADMIN_JWT_SECRET; else process.env.ADMIN_JWT_SECRET = oldSecret;
    if (oldReadOnly === undefined) delete process.env.MANAGER_REVIEW_READ_ONLY; else process.env.MANAGER_REVIEW_READ_ONLY = oldReadOnly;
  }
});

test('inactive users and expired/revoked sessions remain rejected', async () => {
  const oldSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'role-test-secret-with-more-than-thirty-two-bytes';
  const secret = process.env.ADMIN_JWT_SECRET;
  const now = 2_000_000_000;
  const expired = signAdminToken({ id: 'id', role: 'CASHIER', sessionVersion: 2 }, secret, now - 1000, 60);
  assert.equal(verifyAdminToken(expired, secret, now), null);

  const activeToken = signAdminToken({ id: 'id', role: 'CASHIER', sessionVersion: 2 }, secret, now, 60);
  assert.ok(verifyAdminToken(activeToken, secret, now));
  const revokedToken = signAdminToken({ id: 'id', role: 'CASHIER', sessionVersion: 2 }, secret, now, 60);
  const oldFindById = (await import('../src/models/AdminUser.js')).AdminUser.findById;
  try {
    const { AdminUser } = await import('../src/models/AdminUser.js');
    AdminUser.findById = () => ({ select: () => ({ lean: async () => ({ _id: 'id', name: 'Cashier', email: 'cashier@example.test', role: 'CASHIER', isActive: false, sessionVersion: 2 }) }) });
    const app = express();
    app.get('/protected', (await import('../src/middleware/adminAuth.js')).requireAdmin, (_req, res) => res.sendStatus(204));
    await withServer(app, async (base) => {
      const response = await fetch(`${base}/protected`, { headers: { Cookie: `glamour_admin_session=${revokedToken}` } });
      assert.equal(response.status, 401);
    });
  } finally {
    const { AdminUser } = await import('../src/models/AdminUser.js');
    AdminUser.findById = oldFindById;
    if (oldSecret === undefined) delete process.env.ADMIN_JWT_SECRET; else process.env.ADMIN_JWT_SECRET = oldSecret;
  }
});
