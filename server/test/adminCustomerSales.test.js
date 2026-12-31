import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createAdminCustomersRouter, customerListPipeline } from '../src/routes/adminCustomers.js';
import { createAdminSalesRouter, salesDateRange, salesPipeline } from '../src/routes/adminSales.js';

async function withServer(app, run) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}
const authenticateAs = (role = 'OWNER') => (req, _res, next) => {
  req.admin = { id: 'admin-1', role };
  next();
};
const allowAdmin = authenticateAs();

test('customer directory and history are denied to STAFF before data access', async () => {
  let called = false;
  const model = {
    aggregate: async () => { called = true; return []; },
    find: () => { called = true; throw new Error('STAFF must not query customer history'); },
    countDocuments: async () => { called = true; return 0; },
  };
  const app = express();
  app.use('/api/admin/customers', createAdminCustomersRouter({
    OrderModel: model,
    authenticate: authenticateAs('STAFF'),
  }));
  await withServer(app, async (base) => {
    assert.equal((await fetch(`${base}/api/admin/customers`)).status, 403);
    assert.equal((await fetch(`${base}/api/admin/customers/91999999999/orders`)).status, 403);
    assert.equal(called, false);
  });
});

test('MANAGER retains authorized customer directory and history access', async () => {
  const model = {
    aggregate: async (pipeline) => pipeline.some((stage) => stage.$addFields)
      ? [{ identified: [{ items: [], topCustomers: [], total: [], summary: [] }], unidentified: [] }]
      : [{ totalOrders: 1, collectedSpend: 120, refundedOrderValue: 0, customerName: 'Test Customer', customerPhone: '+91 99999 99999' }],
    find: () => {
      const chain = {
        sort: () => chain,
        skip: () => chain,
        limit: () => chain,
        select: () => chain,
        lean: async () => [{ _id: 'order-1', orderNumber: 'GC-1', customer: { name: 'Test Customer' }, items: [], total: 120, fulfillment: 'PICKUP', status: 'COMPLETED', payment: { status: 'PAID' } }],
      };
      return chain;
    },
    countDocuments: async () => 1,
  };
  const app = express();
  app.use('/api/admin/customers', createAdminCustomersRouter({ OrderModel: model, authenticate: authenticateAs('MANAGER') }));
  await withServer(app, async (base) => {
    const directory = await fetch(`${base}/api/admin/customers`);
    const history = await fetch(`${base}/api/admin/customers/919999999999/orders`);
    assert.equal(directory.status, 200);
    assert.equal(history.status, 200);
    assert.equal((await history.json()).summary.collectedSpend, 120);
  });
});

test('customer API rejects invalid pagination before model access and requires authentication', async () => {
  let called = false;
  const app = express();
  app.use('/api/admin/customers', createAdminCustomersRouter({ OrderModel: { aggregate: async () => { called = true; return []; } }, authenticate: allowAdmin }));
  await withServer(app, async (base) => {
    assert.equal((await fetch(`${base}/api/admin/customers?page=0`)).status, 400);
    assert.equal(called, false);
  });
  const previous = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'customer-sales-test-secret-with-more-than-32-bytes';
  try {
    const protectedApp = express();
    protectedApp.use('/api/admin/customers', createAdminCustomersRouter({ OrderModel: {} }));
    await withServer(protectedApp, async (base) => assert.equal((await fetch(`${base}/api/admin/customers`)).status, 401));
  } finally {
    if (previous === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = previous;
  }
});

test('customer listing returns order-derived records and reports unavailable profile fields', async () => {
  let pipeline;
  const model = { aggregate: async (value) => { pipeline = value; return [{ identified: [{ items: [{ id: '919999999999', name: 'Test Customer', phone: '+91 99999 99999', totalOrders: 2, collectedSpend: 240 }], topCustomers: [], total: [{ value: 1 }], summary: [{ identifiedCustomers: 1, returningCustomers: 1, identifiedOrders: 2, collectedSpend: 240 }] }], unidentified: [{ value: 1 }] }]; } };
  const app = express();
  app.use('/api/admin/customers', createAdminCustomersRouter({ OrderModel: model, authenticate: allowAdmin }));
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/api/admin/customers?search=Test&page=1&limit=10`);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.customers[0].name, 'Test Customer');
    assert.equal(data.summary.collectedSpend, 240);
    assert.equal(data.availability.email, false);
    assert.match(JSON.stringify(pipeline), /payment\.status/);
    assert.match(JSON.stringify(pipeline), /customerKey/);
  });
});

test('customer history uses stored snapshots and newest customer details', async () => {
  let aggregatePipeline;
  const model = {
    find: (filter) => {
      assert.equal(Object.keys(filter)[0], 'customer.phone');
      assert.equal(filter['customer.phone'] instanceof RegExp, true);
      const chain = {
        sort: () => chain,
        skip: () => chain,
        limit: () => chain,
        select: () => chain,
        lean: async () => [{
          _id: 'order-1',
          orderNumber: 'GC-1',
          customer: { name: 'Snapshot Name', phone: '+91 99999 99999' },
          items: [{ name: 'Coffee', quantity: 1, unitPrice: 120 }],
          total: 120,
          fulfillment: 'TAKEAWAY',
          status: 'COMPLETED',
          payment: { method: 'UPI', status: 'PAID' },
          createdAt: new Date('2024-01-10T10:00:00Z'),
        }],
      };
      return chain;
    },
    countDocuments: async () => 1,
    aggregate: async (pipeline) => {
      aggregatePipeline = pipeline;
      return [{ totalOrders: 1, collectedSpend: 120, refundedOrderValue: 0, customerName: 'Snapshot Name', customerPhone: '+91 99999 99999' }];
    },
  };
  const app = express();
  app.use('/api/admin/customers', createAdminCustomersRouter({ OrderModel: model, authenticate: allowAdmin }));
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/api/admin/customers/91999999999/orders`);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.customer.name, 'Snapshot Name');
    assert.equal(data.summary.collectedSpend, 120);
    assert.equal(data.orders[0].paymentStatus, 'PAID');
    assert.match(JSON.stringify(aggregatePipeline), /createdAt/);
  });
});

test('sales date ranges validate exact UTC days and cap custom range length', () => {
  assert.equal(salesDateRange({ period: 'custom', from: '2024-02-30', to: '2024-03-01' }).error !== undefined, true);
  assert.equal(salesDateRange({ period: 'custom', from: '2024-01-02', to: '2024-01-01' }).error !== undefined, true);
  assert.equal(salesDateRange({ period: 'custom', from: '2023-01-01', to: '2024-01-02' }).error !== undefined, true);
  const range = salesDateRange({ period: '7d' }, new Date('2024-01-10T12:00:00Z'));
  assert.equal(range.fromKey, '2024-01-04');
  assert.equal(range.toKey, '2024-01-10');
});

test('sales API validates filters and distinguishes collected revenue from order value', async () => {
  let pipeline;
  const model = { aggregate: async (value) => { pipeline = value; return [{
    summary: [{ orderCount: 3, nonCancelledOrders: 2, cancelledOrders: 1, orderValue: 500, collectedRevenue: 300, unpaidOrderValue: 200, refundedOrderValue: 0 }],
    trend: [{ _id: '2024-01-10', orderValue: 500, collectedRevenue: 300, orderCount: 2 }],
    payments: [{ _id: 'CASH', amount: 300, orders: 1 }], topItems: [], rows: [], rowCount: [{ value: 3 }],
  }]; } };
  const app = express();
  app.use('/api/admin/sales', createAdminSalesRouter({ OrderModel: model, authenticate: allowAdmin, now: () => new Date('2024-01-10T12:00:00Z') }));
  await withServer(app, async (base) => {
    assert.equal((await fetch(`${base}/api/admin/sales?period=bad`)).status, 400);
    const response = await fetch(`${base}/api/admin/sales?period=custom&from=2024-01-10&to=2024-01-10`);
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.summary.collectedRevenue, 300);
    assert.equal(data.summary.orderValue, 500);
    assert.equal(data.summary.averageOrderValue, 250);
    assert.equal(data.metricNotes.customerCount.includes('Unavailable'), true);
    const serialized = JSON.stringify(pipeline);
    assert.match(serialized, /payment\.status/);
    assert.match(serialized, /CANCELLED/);
  });
});

test('sales and customer aggregations derive exclusively from existing order snapshots', () => {
  const range = salesDateRange({ period: '30d' }, new Date('2024-02-01T00:00:00Z'));
  const salesStages = JSON.stringify(salesPipeline({ ...range, page: 1, limit: 10 }));
  const customerStages = JSON.stringify(customerListPipeline({ search: '', page: 1, limit: 10 }));
  assert.match(salesStages, /payment\.status/);
  assert.match(salesStages, /items/);
  assert.match(customerStages, /customer\.phone/);
  assert.doesNotMatch(salesStages, /\$out|\$merge/);
  assert.doesNotMatch(customerStages, /\$out|\$merge/);
});
