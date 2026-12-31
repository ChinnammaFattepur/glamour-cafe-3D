import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createAdminDashboardRouter, dashboardDateRange } from '../src/routes/adminDashboard.js';

async function withServer(app, run) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('dashboard date ranges use business timezone day boundaries', () => {
  const now = new Date('2024-01-01T20:00:00.000Z');
  const result = dashboardDateRange({ range: 'today' }, now, 'Asia/Kolkata');
  assert.equal(result.current.startKey, '2024-01-02');
  assert.equal(result.current.endKey, '2024-01-02');
  assert.equal(result.current.start.toISOString(), '2024-01-01T18:30:00.000Z');
  assert.equal(result.current.endExclusive.toISOString(), '2024-01-02T18:30:00.000Z');
  assert.equal(result.previous.startKey, '2024-01-01');
  assert.equal(result.previous.endKey, '2024-01-01');
  const previousMonth = dashboardDateRange({ range: 'previousMonth' }, new Date('2024-03-15T10:00:00.000Z'), 'Asia/Kolkata');
  assert.equal(previousMonth.current.startKey, '2024-02-01');
  assert.equal(previousMonth.current.endKey, '2024-02-29');
  assert.equal(previousMonth.previous.startKey, '2024-01-01');
  assert.equal(previousMonth.previous.endKey, '2024-01-31');
});

test('dashboard custom ranges reject invalid dates and ranges over 366 days', () => {
  assert.ok(dashboardDateRange({ range: 'custom', from: '2024-02-30', to: '2024-03-01' }, new Date(), 'Asia/Kolkata').error);
  assert.ok(dashboardDateRange({ range: 'custom', from: '2023-01-01', to: '2024-01-02' }, new Date(), 'Asia/Kolkata').error);
  assert.ok(dashboardDateRange({ range: 'nonsense' }).error);
});

test('dashboard summary remains protected by admin authentication', async () => {
  const previousSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'dashboard-test-secret-with-more-than-thirty-two-bytes';
  const app = express();
  app.use('/api/admin/dashboard', createAdminDashboardRouter({ OrderModel: {}, timeZone: 'Asia/Kolkata' }));
  try {
    await withServer(app, async (base) => {
      const response = await fetch(`${base}/api/admin/dashboard/summary?range=today`);
      assert.equal(response.status, 401);
    });
  } finally {
    if (previousSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = previousSecret;
  }
});

test('authenticated dashboard summary validates input and uses database aggregation', async () => {
  let aggregatePipeline;
  let findQuery;
  const orderModel = {
    aggregate: async (pipeline) => {
      aggregatePipeline = pipeline;
      return [{ summary: [{ totalOrders: 2, orderValue: 300, collectedRevenue: 200, pendingOrders: 1 }], comparison: [], statuses: [], fulfillment: [], payments: [], trend: [], topProducts: [], categories: [] }];
    },
    find: (query) => {
      findQuery = query;
      return { sort: () => ({ limit: () => ({ select: () => ({ lean: async () => [{ _id: 'db-order-1', orderNumber: 'GC1', customer: { name: 'Test Customer' }, fulfillment: 'PICKUP', items: [{ name: 'Coffee' }], total: 300, payment: { status: 'DUE' }, status: 'RECEIVED' }] }) }) }) };
    },
  };
  const app = express();
  app.use('/api/admin/dashboard', createAdminDashboardRouter({ OrderModel: orderModel, authenticate: (req, _res, next) => { req.admin = { role: 'OWNER' }; next(); }, timeZone: 'Asia/Kolkata' }));
  await withServer(app, async (base) => {
    const invalid = await fetch(`${base}/api/admin/dashboard/summary?range=custom&from=2024-01-10&to=2024-01-01`);
    assert.equal(invalid.status, 400);
    const response = await fetch(`${base}/api/admin/dashboard/summary?range=custom&from=2024-01-02&to=2024-01-02`);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.summary.collectedRevenue, 200);
    assert.equal(data.summary.orderValue, 300);
    assert.equal(data.summary.averageOrderValue, 150);
    assert.equal(data.recentOrders[0].firstItem, 'Coffee');
    assert.equal(data.range.timeZone, 'Asia/Kolkata');
    assert.ok(findQuery.createdAt.$gte instanceof Date);
    const pipelineText = JSON.stringify(aggregatePipeline);
    assert.match(pipelineText, /payment\.status/);
    assert.match(pipelineText, /CANCELLED/);
    assert.match(pipelineText, /menu_categories/);
  });
});

test('dashboard failures log safe metadata without raw error details', async () => {
  const privateError = Object.assign(new Error('private database message'), {
    code: 8000,
    uri: 'mongodb://private-user:private-password@example.invalid/private-db',
  });
  const diagnostics = [];
  const app = express();
  app.use('/api/admin/dashboard', createAdminDashboardRouter({
    OrderModel: { aggregate: async () => { throw privateError; } },
    authenticate: (req, _res, next) => { req.admin = { role: 'OWNER' }; next(); },
    log: (...args) => diagnostics.push(args),
  }));
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/api/admin/dashboard/summary?range=today`);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 'Dashboard data could not be loaded.' });
    assert.deepEqual(diagnostics, [[
      'Admin dashboard summary failed.',
      { errorName: 'Error', errorCode: 8000 },
    ]]);
    assert.doesNotMatch(JSON.stringify(diagnostics), /private database message|private-user|private-password|private-db/);
  });
});
