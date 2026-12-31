import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { AdminUser } from '../src/models/AdminUser.js';
import { createAdminAuthRouter } from '../src/routes/adminAuth.js';

async function withServer(app, run) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('Atlas authorization error during mocked admin lookup returns sanitized 503', async () => {
  const previousSecret = process.env.ADMIN_JWT_SECRET;
  const previousFindOne = AdminUser.findOne;
  const previousConsoleError = console.error;
  process.env.ADMIN_JWT_SECRET = 'mock-test-secret-with-at-least-thirty-two-bytes';
  let query = null;
  let diagnostic = null;
  console.error = (...args) => { diagnostic = args; };
  AdminUser.findOne = (filter) => {
    query = filter;
    return { select: async () => { throw Object.assign(new Error('private Atlas error detail'), { code: 8000 }); } };
  };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/auth', createAdminAuthRouter({ allowedOrigins: ['http://127.0.0.1:5173'] }));
  app.use((error, _req, res, _next) => res.status(500).json({ message: 'Unexpected server error.' }));

  try {
    await withServer(app, async (base) => {
      const response = await fetch(`${base}/api/admin/auth/login`, {
        method: 'POST',
        headers: { Origin: 'http://127.0.0.1:5173', 'X-Glamour-Admin': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin.Test@example.com', password: 'mock-only-password' }),
      });
      assert.equal(response.status, 503);
      assert.equal((await response.json()).message, 'Admin authentication is temporarily unavailable.');
      assert.deepEqual(query, { email: 'admin.test@example.com' });
      assert.deepEqual(diagnostic, [
        'Admin login failed with Atlas authorization error.',
        { operation: 'admin_user_lookup', code: 8000 },
      ]);
    });
  } finally {
    AdminUser.findOne = previousFindOne;
    console.error = previousConsoleError;
    if (previousSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = previousSecret;
  }
});
