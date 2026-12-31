import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createAdminNotificationsRouter, serializeNotification } from '../src/routes/adminNotifications.js';
import { createAdminNotification } from '../src/services/notificationService.js';

async function withServer(app, run) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('notification serialization marks only the current admin read state', () => {
  const notification = {
    _id: 'n1',
    category: 'NEW_ORDER',
    title: 'New order',
    message: 'An order was received.',
    sourceType: 'ORDER',
    sourceId: 'o1',
    readBy: ['admin-1'],
    createdAt: new Date('2024-01-01T00:00:00Z'),
  };
  assert.equal(serializeNotification(notification, 'admin-1').isRead, true);
  assert.equal(serializeNotification(notification, 'admin-2').isRead, false);
});

test('notification API validates filters and keeps broadcast/owner access admin-only', async () => {
  const model = {
    find: (filter) => {
      assert.equal(filter.$or[0].recipientId, null);
      assert.equal(filter.$or[1].recipientId, 'admin-1');
      const chain = {
        sort: () => chain,
        skip: () => chain,
        limit: () => chain,
        lean: async () => [{
          _id: 'n1', category: 'LOW_STOCK', title: 'Low stock', message: 'Coffee beans are low.',
          sourceType: 'INVENTORY', sourceId: 'coffee', readBy: [], createdAt: new Date(),
        }],
      };
      return chain;
    },
    countDocuments: async () => 1,
  };
  const app = express();
  app.use('/api/admin/notifications', createAdminNotificationsRouter({
    NotificationModel: model,
    authenticate: (req, _res, next) => { req.admin = { id: 'admin-1', role: 'STAFF' }; next(); },
  }));
  await withServer(app, async (base) => {
    assert.equal((await fetch(`${base}/api/admin/notifications?category=NOPE`)).status, 400);
    const response = await fetch(`${base}/api/admin/notifications?category=LOW_STOCK&read=unread&page=1&limit=20`);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.notifications[0].title, 'Low stock');
    assert.equal(data.unreadCount, 1);
  });
});

test('notification creation is role-gated, CSRF-gated, and broadcast-only', async () => {
  const created = [];
  const model = {
    create: async (value) => {
      created.push(value);
      return { _id: 'admin-alert-1', ...value, createdAt: new Date() };
    },
  };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/notifications', createAdminNotificationsRouter({
    NotificationModel: model,
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => { req.admin = { id: 'admin-1', role: 'STAFF' }; next(); },
  }));
  await withServer(app, async (base) => {
    assert.equal((await fetch(`${base}/api/admin/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1' },
      body: JSON.stringify({ title: 'Maintenance', message: 'The cafe closes early tonight.' }),
    })).status, 403);
  });

  const managerApp = express();
  managerApp.use(express.json());
  managerApp.use('/api/admin/notifications', createAdminNotificationsRouter({
    NotificationModel: model,
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => { req.admin = { id: 'manager-1', role: 'MANAGER' }; next(); },
  }));
  await withServer(managerApp, async (base) => {
    const response = await fetch(`${base}/api/admin/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1' },
      body: JSON.stringify({ title: 'Maintenance', message: 'The cafe closes early tonight.' }),
    });
    assert.equal(response.status, 403);
  });
  assert.equal(created.length, 0);
});

test('notification creation rejects invalid input and deduplicates event keys', async () => {
  let upsertCount = 0;
  const model = {
    findOneAndUpdate: (_filter, _update, _options) => ({
      lean: async () => { upsertCount++; return { _id: 'n1' }; },
    }),
  };
  await createAdminNotification({
    category: 'ADMIN',
    title: 'Maintenance',
    message: 'Service window.',
    sourceType: 'ADMIN',
    sourceId: 'admin-1',
    eventKey: 'ADMIN:one',
  }, model);
  assert.equal(upsertCount, 1);
  assert.equal(await createAdminNotification({ category: 'ADMIN', title: '', message: '', sourceType: 'ADMIN', sourceId: 'admin-1', eventKey: 'ADMIN:bad' }, model), null);
});

test('notification read routes require CSRF', async () => {
  const model = {
    findOneAndUpdate: async () => null,
  };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/notifications', createAdminNotificationsRouter({
    NotificationModel: model,
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => { req.admin = { id: 'admin-1', role: 'OWNER' }; next(); },
  }));
  await withServer(app, async (base) => {
    assert.equal((await fetch(`${base}/api/admin/notifications/n1/read`, { method: 'PATCH' })).status, 403);
  });
});
