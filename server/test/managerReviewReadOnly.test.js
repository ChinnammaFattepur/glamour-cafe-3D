import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createManagerReviewReadOnlyGuard } from '../src/middleware/managerReviewReadOnly.js';
import { createAdminAuthRouter } from '../src/routes/adminAuth.js';
import { hashPassword } from '../src/auth/adminSecurity.js';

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

test('read-only guard keeps read methods available and blocks writes across route groups', async () => {
  const app = express();
  app.use(createManagerReviewReadOnlyGuard(true));
  app.all('*', (_req, res) => res.status(200).json({ reached: true }));
  const routeGroups = [
    '/api/orders', '/api/admin/orders', '/api/admin/pos', '/api/admin/sales',
    '/api/admin/inventory', '/api/admin/workspace/recipes', '/api/admin/kitchen',
    '/api/products', '/api/admin/management/menu', '/api/admin/management/staff',
    '/api/admin/management/admins', '/api/admin/auth/logout', '/api/contact', '/api/admin/contact',
  ];

  await withServer(app, async (base) => {
    for (const path of routeGroups) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const response = await fetch(`${base}${path}`, { method });
        assert.equal(response.status, 403, `${method} ${path}`);
        assert.deepEqual(await response.json(), {
          code: 'MANAGER_REVIEW_READ_ONLY',
          message: 'Read-only manager-review mode is enabled. Changes are disabled.',
        });
      }
    }
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      const response = await fetch(`${base}/api/admin/dashboard`, { method });
      assert.equal(response.status, 200, method);
    }
  });
});

test('normal mode passes write requests through unchanged', async () => {
  const app = express();
  app.use(createManagerReviewReadOnlyGuard(false));
  app.post('/api/orders', (_req, res) => res.status(201).json({ created: true }));
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/api/orders`, { method: 'POST' });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { created: true });
  });
});

test('real admin login remains authenticated and skips last-login persistence only in review mode', async () => {
  const previousSecret = process.env.ADMIN_JWT_SECRET;
  const previousMode = process.env.MANAGER_REVIEW_READ_ONLY;
  process.env.ADMIN_JWT_SECRET = 'manager-review-test-secret-with-32-bytes';
  const passwordHash = await hashPassword('valid-review-password');
  const admin = {
    _id: 'review-admin-id', id: 'review-admin-id', name: 'Review Admin',
    email: 'review@example.test', role: 'OWNER', isActive: true,
    sessionVersion: 0, passwordHash, saveCalls: 0,
    async save() { this.saveCalls += 1; },
  };
  const adminModel = {
    findOne: () => ({ select: async () => admin }),
  };
  const app = express();
  app.use(express.json());
  app.use(createManagerReviewReadOnlyGuard(true));
  app.use('/api/admin/auth', createAdminAuthRouter({
    allowedOrigins: ['http://127.0.0.1:5173'], adminModel,
  }));

  try {
    process.env.MANAGER_REVIEW_READ_ONLY = 'true';
    await withServer(app, async (base) => {
      const response = await fetch(`${base}/api/admin/auth/login`, {
        method: 'POST',
        headers: {
          Origin: 'http://127.0.0.1:5173', 'X-Glamour-Admin': '1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: admin.email, password: 'valid-review-password' }),
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('set-cookie') || '', /glamour_admin_session=/);
      assert.equal((await response.json()).admin.id, admin.id);
      assert.equal(admin.saveCalls, 0);
    });

    process.env.MANAGER_REVIEW_READ_ONLY = 'false';
    await withServer(app, async (base) => {
      const response = await fetch(`${base}/api/admin/auth/login`, {
        method: 'POST',
        headers: {
          Origin: 'http://127.0.0.1:5173', 'X-Glamour-Admin': '1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: admin.email, password: 'valid-review-password' }),
      });
      assert.equal(response.status, 200);
      assert.equal(admin.saveCalls, 1);
    });
  } finally {
    if (previousSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = previousSecret;
    if (previousMode === undefined) delete process.env.MANAGER_REVIEW_READ_ONLY;
    else process.env.MANAGER_REVIEW_READ_ONLY = previousMode;
  }
});
