import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { Order } from '../src/models/Order.js';
import { PaymentLedgerEntry } from '../src/models/PaymentLedgerEntry.js';
import { createAdminPosRouter, hasOpenCashierIndex } from '../src/routes/adminPos.js';
import { normalizePosOrderInput, posOrderId, posRequestHash, pricePosItems } from '../src/services/posOrderService.js';

async function withServer(app, run) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

const chain = (value) => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, skip() { return this; }, lean: async () => value });

test('POS checkout validates items and calculates exact server-owned minor-unit totals', () => {
  const parsed = normalizePosOrderInput({ fulfillment: 'TAKEAWAY', paymentMethod: 'UPI', items: [{ productId: 'latte', quantity: 2 }], total: 1 });
  assert.equal(parsed.value.items[0].quantity, 2);
  const quote = pricePosItems(parsed.value.items, [{ _id: 'latte', name: 'Cafe Latte', price: 123.45, isActive: true }]);
  assert.equal(quote.value.subtotalMinor, 24690);
  assert.equal(quote.value.grandTotalMinor, 24690);
  assert.equal(quote.value.total, 246.9);
  assert.equal(quote.value.items[0].lineTotalMinor, 24690);
  assert.equal(normalizePosOrderInput({ fulfillment: 'PICKUP', items: [{ productId: 'latte', quantity: 0 }] }).error !== undefined, true);
  assert.equal(normalizePosOrderInput({ fulfillment: 'DINE_IN', items: [{ productId: 'latte', quantity: 1 }], tableId: 'made-up-table' }).error, 'Table selection is unavailable until the table module is configured.');
  assert.ok(pricePosItems([{ productId: 'off', quantity: 1 }], [{ _id: 'off', name: 'Unavailable', price: 50, isActive: false }]).error);
});

test('POS pricing aggregates duplicate products and rejects invalid or unsafe configured prices', () => {
  const normalized = normalizePosOrderInput({
    fulfillment: 'TAKEAWAY',
    items: [{ productId: 'latte', quantity: 2 }, { productId: 'latte', quantity: 3 }],
  });
  assert.deepEqual(normalized.value.items, [{ productId: 'latte', quantity: 5 }]);
  assert.ok(normalizePosOrderInput({
    fulfillment: 'TAKEAWAY',
    items: [{ productId: 'latte', quantity: 11 }, { productId: 'latte', quantity: 10 }],
  }).error);

  const invalidPrice = pricePosItems([{ productId: 'latte', quantity: 1 }], [
    { _id: 'latte', name: 'Cafe Latte', price: Number.POSITIVE_INFINITY, isActive: true },
  ]);
  assert.equal(invalidPrice.error, 'A menu product has an invalid configured price.');
  const unsafeMinorUnits = pricePosItems([{ productId: 'latte', quantity: 1 }], [
    { _id: 'latte', name: 'Cafe Latte', price: Number.MAX_VALUE, isActive: true },
  ]);
  assert.equal(unsafeMinorUnits.error, 'Order total exceeds the supported amount.');
});

test('POS Order model keeps legacy online orders valid and adds POS fields additively', () => {
  const online = new Order({ _id: 'online-test', orderNumber: 'GC-ONLINE-TEST', customer: { name: 'Online Customer', phone: '9876543210' }, fulfillment: 'PICKUP', items: [{ productId: 'latte', name: 'Cafe Latte', unitPrice: 123, quantity: 1 }], total: 123, payment: { method: 'PAY_AT_CAFE', status: 'DUE' }, status: 'RECEIVED' });
  assert.equal(online.validateSync(), undefined);
  assert.equal(online.channel, 'ONLINE');
  const onlineDelivery = new Order({ _id: 'online-delivery-test', orderNumber: 'GC-ONLINE-DELIVERY-TEST', customer: { name: 'Delivery Customer', phone: '9876543211' }, fulfillment: 'DELIVERY', address: 'Cafe delivery address', items: [{ productId: 'latte', name: 'Cafe Latte', unitPrice: 123, quantity: 1 }], total: 123, payment: { method: 'CASH_ON_DELIVERY', status: 'DUE' }, status: 'RECEIVED' });
  assert.equal(onlineDelivery.validateSync(), undefined);
  assert.equal(onlineDelivery.channel, 'ONLINE');
  const pos = new Order({ _id: 'pos-test', orderNumber: 'GC-POS-TEST', channel: 'POS', cashierId: 'staff-1', cashierSessionId: 'session-1', customer: { name: 'Walk-in Customer' }, fulfillment: 'DINE_IN', items: [{ productId: 'latte', name: 'Cafe Latte', unitPrice: 123, lineTotalMinor: 12300, quantity: 1 }], total: 123, pricing: { currency: 'INR', subtotalMinor: 12300, discountMinor: 0, taxMinor: 0, grandTotalMinor: 12300 }, payment: { method: 'CASH', status: 'DUE' }, status: 'RECEIVED' });
  assert.equal(pos.validateSync(), undefined);
  assert.equal(pos.channel, 'POS');
});

test('POS payment ledger records traceable tenders without a client-controlled success status', () => {
  const entry = new PaymentLedgerEntry({ _id: 'payment-1', orderId: 'pos-1', cashierSessionId: 'session-1', cashierId: 'staff-1', kind: 'CAPTURE', method: 'UPI', amountMinor: 12300, idempotencyKey: 'payment-unique-key-0001', recordedBy: 'staff-1', recordedByRole: 'STAFF', occurredAt: new Date() });
  assert.equal(entry.validateSync(), undefined);
  assert.equal(PaymentLedgerEntry.schema.path('status'), undefined);
});

test('POS menu, checkout and order creation use authenticated menu records and are idempotent', async () => {
  const categories = [{ _id: 'coffee-id', name: 'Coffee' }];
  const products = [{ _id: 'latte', name: 'Cafe Latte', description: 'Fresh espresso and milk', price: 123.45, image: '/assets/images/latte.png', categoryId: 'coffee-id', isActive: true }];
  const storedOrders = new Map();
  const activeSession = { _id: 'session-1', cashierId: 'staff-1', cashierName: 'Cashier One', status: 'OPEN', openingCashMinor: 10000 };
  let createCount = 0;
  const menuItems = { find(filter) { const found = products.filter((product) => product.isActive && (!filter._id || filter._id.$in.includes(product._id)) && (!filter.categoryId || filter.categoryId === product.categoryId) && (!filter.name || filter.name.$regex.test(product.name))); return { select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => found }; } };
  const menuCategories = { find: () => ({ select() { return this; }, sort() { return this; }, lean: async () => categories }) };
  const orders = {
    findById: (id) => chain(storedOrders.get(id) || null),
    findOne: (filter) => chain([...storedOrders.values()].find((order) => order.channel === filter.channel && (order._id === filter.$or[0]._id || order.orderNumber === filter.$or[1].orderNumber)) || null),
    find: (filter) => chain([...storedOrders.values()].filter((order) => order.channel === filter.channel && (!filter.cashierId || order.cashierId === filter.cashierId))),
    countDocuments: async (filter) => [...storedOrders.values()].filter((order) => order.channel === filter.channel && (!filter.cashierId || order.cashierId === filter.cashierId)).length,
    create: async (input) => { createCount += 1; const doc = { ...input, createdAt: new Date(), updatedAt: new Date() }; storedOrders.set(doc._id, doc); return doc; },
  };
  const cashierSessions = { findOne: () => chain(activeSession) };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/pos', createAdminPosRouter({
    allowedOrigins: ['http://localhost:5173'], authenticate: (req, _res, next) => { req.admin = { id: 'staff-1', name: 'Cashier One', email: 'cashier@test.local', role: 'STAFF' }; next(); },
    menuItems, menuCategories, orders, cashierSessions, paymentEntries: { aggregate: async () => [] }, checkOpenCashierIndex: async () => true,
  }));
  await withServer(app, async (base) => {
    const menu = await fetch(`${base}/api/admin/pos/menu`);
    assert.equal(menu.status, 200);
    assert.equal((await menu.json()).categories[0].name, 'Coffee');
    const headers = { Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1', 'Content-Type': 'application/json', 'Idempotency-Key': 'register-one-order-key-0001' };
    const body = { fulfillment: 'TAKEAWAY', paymentMethod: 'CASH', items: [{ productId: 'latte', quantity: 2 }], total: 1, tax: 999, discount: 999 };
    const checkout = await fetch(`${base}/api/admin/pos/checkout`, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(checkout.status, 200);
    assert.equal((await checkout.json()).total, 246.9);
    const first = await fetch(`${base}/api/admin/pos/orders`, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(first.status, 201);
    const firstData = await first.json();
    assert.equal(firstData.order.channel, 'POS');
    assert.equal(firstData.order.total, 246.9);
    assert.equal(firstData.order.payment.status, 'DUE');
    const replay = await fetch(`${base}/api/admin/pos/orders`, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).replayed, true);
    assert.equal(createCount, 1);
    const history = await fetch(`${base}/api/admin/pos/orders`);
    assert.equal(history.status, 200);
    assert.equal((await history.json()).orders.length, 1);
    const details = await fetch(`${base}/api/admin/pos/orders/${firstData.order.orderNumber}`);
    assert.equal(details.status, 200);
    assert.equal((await details.json()).order.id, firstData.order.id);
    const conflict = await fetch(`${base}/api/admin/pos/orders`, { method: 'POST', headers, body: JSON.stringify({ ...body, items: [{ productId: 'latte', quantity: 1 }] }) });
    assert.equal(conflict.status, 409);
    assert.equal(posOrderId('staff-1', 'register-one-order-key-0001'), firstData.order.id);
  });
});

test('POS duplicate-key race returns the existing matching order without a second create', async () => {
  const body = { fulfillment: 'TAKEAWAY', items: [{ productId: 'latte', quantity: 1 }] };
  const normalized = normalizePosOrderInput(body);
  const idempotencyKey = 'concurrent-register-order-key-0001';
  const id = posOrderId('staff-1', idempotencyKey);
  const existing = {
    _id: id,
    orderNumber: 'GC-POS-RACE-1',
    channel: 'POS',
    fulfillment: 'TAKEAWAY',
    customer: normalized.value.customer,
    items: [{ productId: 'latte', name: 'Cafe Latte', unitPrice: 123.45, lineTotalMinor: 12345, quantity: 1 }],
    total: 123.45,
    idempotencyRequestHash: posRequestHash(normalized.value),
    payment: { method: 'CASH', status: 'DUE' },
    status: 'RECEIVED',
  };
  let lookupCount = 0;
  let createCount = 0;
  const orders = {
    findById: () => chain(++lookupCount === 1 ? null : existing),
    create: async () => { createCount += 1; throw Object.assign(new Error('duplicate key'), { code: 11000 }); },
  };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/pos', createAdminPosRouter({
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => { req.admin = { id: 'staff-1', name: 'Cashier One', role: 'STAFF' }; next(); },
    menuItems: { find: () => chain([{ _id: 'latte', name: 'Cafe Latte', price: 123.45, isActive: true }]) },
    menuCategories: {},
    orders,
    cashierSessions: { findOne: () => chain({ _id: 'session-1', status: 'OPEN' }) },
    paymentEntries: {},
    checkOpenCashierIndex: async () => true,
  }));
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/api/admin/pos/orders`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1', 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).replayed, true);
    assert.equal(createCount, 1);
    assert.equal(lookupCount, 2);
  });
});

test('POS order creation rejects missing sessions, unavailable products and invalid customer input before persistence', async () => {
  const products = [
    { _id: 'available-latte', name: 'Cafe Latte', price: 123.45, isActive: true },
    { _id: 'inactive-mocha', name: 'Inactive Mocha', price: 210, isActive: false },
  ];
  let activeSession = null;
  let createCount = 0;
  const storedOrders = new Map();
  const cashierSessions = { findOne: () => chain(activeSession) };
  const menuItems = {
    find: (filter) => ({
      lean: async () => products.filter((product) => product.isActive === true && filter._id.$in.includes(product._id)),
    }),
  };
  const orders = {
    findById: (id) => chain(storedOrders.get(id) || null),
    create: async (value) => {
      createCount += 1;
      const created = { ...value, createdAt: new Date(), updatedAt: new Date() };
      storedOrders.set(created._id, created);
      return created;
    },
  };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/pos', createAdminPosRouter({
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => { req.admin = { id: 'staff-1', name: 'Cashier One', role: 'STAFF' }; next(); },
    menuItems, menuCategories: {}, orders, cashierSessions, paymentEntries: {},
    checkOpenCashierIndex: async () => true,
  }));
  const headers = { Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1', 'Content-Type': 'application/json' };
  const validBody = { fulfillment: 'TAKEAWAY', paymentMethod: 'CASH', customer: { name: 'Walk-in Customer', phone: '9876543210' }, items: [{ productId: 'available-latte', quantity: 2 }], total: 0.01, tax: 999999, discount: 999999 };

  await withServer(app, async (base) => {
    const send = (key, body = validBody) => fetch(`${base}/api/admin/pos/orders`, { method: 'POST', headers: { ...headers, 'Idempotency-Key': key }, body: JSON.stringify(body) });
    const noSession = await send('missing-session-key-0001');
    assert.equal(noSession.status, 409);
    assert.equal(createCount, 0);

    activeSession = { _id: 'session-1', cashierId: 'staff-1', cashierName: 'Cashier One', status: 'OPEN' };
    const missingProduct = await send('missing-product-key-0001', { ...validBody, items: [{ productId: 'not-in-menu', quantity: 1 }] });
    assert.equal(missingProduct.status, 409);
    const inactiveProduct = await send('inactive-product-key-0001', { ...validBody, items: [{ productId: 'inactive-mocha', quantity: 1 }] });
    assert.equal(inactiveProduct.status, 409);
    const invalidQuantity = await send('invalid-quantity-key-0001', { ...validBody, items: [{ productId: 'available-latte', quantity: 0 }] });
    assert.equal(invalidQuantity.status, 400);
    const invalidCustomer = await send('invalid-customer-key-0001', { ...validBody, customer: { name: '', phone: 'bad' } });
    assert.equal(invalidCustomer.status, 400);
    assert.equal(createCount, 0);

    const createdResponse = await send('created-order-key-0001');
    assert.equal(createdResponse.status, 201);
    const { order } = await createdResponse.json();
    assert.equal(order.channel, 'POS');
    assert.equal(order.total, 246.9, 'Backend pricing ignores the submitted total, tax and discount.');
    assert.equal(order.pricing.grandTotalMinor, 24690);
    assert.equal(order.status, 'RECEIVED');
    assert.equal(order.payment.status, 'DUE');
    assert.equal(order.cashierId, 'staff-1');
    assert.equal(order.cashierSessionId, 'session-1');
    assert.equal(createCount, 1);
  });
});

test('POS writes enforce CSRF and authenticated route access', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/admin/pos', createAdminPosRouter({
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => { req.admin = { id: 'owner-1', name: 'Owner', email: 'owner@test.local', role: 'OWNER' }; next(); },
    menuItems: {}, menuCategories: {}, orders: {}, cashierSessions: {}, paymentEntries: {},
  }));
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/api/admin/pos/sessions/open`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ openingCashMinor: 0 }) });
    assert.equal(response.status, 403);
  });
});

test('POS cashier session opening refuses to run before its partial unique index exists', async () => {
  const collection = (indexes, collectionName = 'pos_cashier_sessions') => ({ collectionName, indexes: async () => indexes });
  const requiredIndex = { name: 'pos_one_open_session_per_cashier', unique: true, key: { cashierId: 1 }, partialFilterExpression: { status: 'OPEN' } };
  assert.equal(await hasOpenCashierIndex({ collection: collection([]) }), false);
  assert.equal(await hasOpenCashierIndex({ collection: collection([requiredIndex]) }), true);
  assert.equal(await hasOpenCashierIndex({ collection: collection([{ ...requiredIndex, name: 'cashier_one_open' }]) }), false);
  assert.equal(await hasOpenCashierIndex({ collection: collection([{ ...requiredIndex, key: { cashier: 1 } }]) }), false);
  assert.equal(await hasOpenCashierIndex({ collection: collection([{ ...requiredIndex, key: { cashierId: 1, status: 1 } }]) }), false);
  assert.equal(await hasOpenCashierIndex({ collection: collection([{ ...requiredIndex, unique: false }]) }), false);
  const { unique: _unique, ...withoutUnique } = requiredIndex;
  assert.equal(await hasOpenCashierIndex({ collection: collection([withoutUnique]) }), false);
  assert.equal(await hasOpenCashierIndex({ collection: collection([{ ...requiredIndex, partialFilterExpression: { status: 'CLOSED' } }]) }), false);
  assert.equal(await hasOpenCashierIndex({ collection: collection([{ ...requiredIndex, partialFilterExpression: { status: { $eq: 'OPEN' } } }]) }), false);
  assert.equal(await hasOpenCashierIndex({ collection: collection([{ ...requiredIndex, partialFilterExpression: { status: 'OPEN', cashierId: { $exists: true } } }]) }), false);
  assert.equal(await hasOpenCashierIndex({ collection: collection([requiredIndex], 'other_collection') }), false);
  assert.equal(await hasOpenCashierIndex({ collection: { collectionName: 'pos_cashier_sessions', indexes: async () => { throw new Error('index inspection failed'); } } }), false);
});

test('POS cashier session API refuses opening when index inspection reports the required index missing', async () => {
  let createCount = 0;
  const app = express();
  app.use(express.json());
  app.use('/api/admin/pos', createAdminPosRouter({
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => { req.admin = { id: 'staff-no-index', name: 'Cashier', role: 'STAFF' }; next(); },
    menuItems: {}, menuCategories: {}, orders: {}, paymentEntries: {},
    cashierSessions: { findOne: () => chain(null), create: async () => { createCount += 1; } },
    checkOpenCashierIndex: async () => false,
  }));
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/api/admin/pos/sessions/open`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ openingCashMinor: 50000 }),
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).message, /uniqueness is not installed/);
    assert.equal(createCount, 0);
  });
});

test('POS cashier session allows one active shift and calculates close totals from ledger entries', async () => {
  let current = null;
  let createCount = 0;
  const cashierSessions = {
    findOne: () => chain(current?.status === 'OPEN' ? current : null),
    create: async (value) => { createCount += 1; current = value; return current; },
    findById: () => chain(current),
    findOneAndUpdate: (filter, update) => ({ lean: async () => {
      if (!current || current._id !== filter._id || current.status !== filter.status || (filter.cashierId && current.cashierId !== filter.cashierId)) return null;
      current = { ...current, ...update.$set };
      return current;
    } }),
  };
  const paymentEntries = { aggregate: async () => [
    { _id: { kind: 'CAPTURE', method: 'CASH' }, amountMinor: 2500 },
    { _id: { kind: 'CAPTURE', method: 'UPI' }, amountMinor: 1400 },
    { _id: { kind: 'REFUND', method: 'CASH' }, amountMinor: 300 },
  ] };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/pos', createAdminPosRouter({
    allowedOrigins: ['http://localhost:5173'], authenticate: (req, _res, next) => { req.admin = { id: 'staff-1', name: 'Cashier One', email: 'cashier@test.local', role: 'STAFF' }; next(); },
    menuItems: {}, menuCategories: {}, orders: {}, cashierSessions, paymentEntries, checkOpenCashierIndex: async () => true,
  }));
  const headers = { Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1', 'Content-Type': 'application/json' };
  await withServer(app, async (base) => {
    const opened = await fetch(`${base}/api/admin/pos/sessions/open`, { method: 'POST', headers, body: JSON.stringify({ openingCashMinor: 10000 }) });
    assert.equal(opened.status, 201);
    const duplicate = await fetch(`${base}/api/admin/pos/sessions/open`, { method: 'POST', headers, body: JSON.stringify({ openingCashMinor: 10000 }) });
    assert.equal(duplicate.status, 409);
    assert.equal(createCount, 1);
    const closed = await fetch(`${base}/api/admin/pos/sessions/${current._id}/close`, { method: 'POST', headers, body: JSON.stringify({ actualCashMinor: 12000, expectedCashMinor: 999999 }) });
    assert.equal(closed.status, 200);
    const data = await closed.json();
    assert.equal(data.session.status, 'CLOSED');
    assert.equal(data.session.cashSalesMinor, 2500);
    assert.equal(data.session.digitalSalesMinor, 1400);
    assert.equal(data.session.refundTotalMinor, 300);
    assert.equal(data.session.expectedCashMinor, 12200);
    assert.equal(data.session.cashDifferenceMinor, -200);
    const secondClose = await fetch(`${base}/api/admin/pos/sessions/${current._id}/close`, { method: 'POST', headers, body: JSON.stringify({ actualCashMinor: 12000 }) });
    assert.equal(secondClose.status, 409);
  });
});

test('POS route rejects anonymous requests using the existing admin authentication middleware', async () => {
  const previousSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'pos-test-secret-with-more-than-thirty-two-bytes';
  const app = express();
  app.use('/api/admin/pos', createAdminPosRouter({ menuItems: {}, menuCategories: {}, orders: {}, cashierSessions: {}, paymentEntries: {} }));
  try {
    await withServer(app, async (base) => {
      const response = await fetch(`${base}/api/admin/pos/menu`);
      assert.equal(response.status, 401);
    });
  } finally {
    if (previousSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = previousSecret;
  }
});

test('POS menu search queries both product name and description case-insensitively', async () => {
  let recordedFilter;
  const menuItems = {
    find: (filter) => {
      recordedFilter = filter;
      return {
        select: () => ({
          sort: () => ({
            limit: () => ({
              lean: async () => [{ _id: 'm1', name: 'Velvet Mocha', description: 'Roasted espresso and cocoa', price: 210, categoryId: 'cat1', isActive: true }],
            }),
          }),
        }),
      };
    },
  };
  const menuCategories = {
    find: () => ({ select: () => ({ sort: () => ({ lean: async () => [{ _id: 'cat1', name: 'Coffee' }] }) }) }),
  };
  const app = express();
  app.use('/api/admin/pos', createAdminPosRouter({
    authenticate: (req, _res, next) => { req.admin = { id: 'staff-1', name: 'Cashier', role: 'STAFF' }; next(); },
    menuItems, menuCategories, orders: {}, cashierSessions: {}, paymentEntries: {},
  }));
  await withServer(app, async (base) => {
    const res = await fetch(`${base}/api/admin/pos/menu?search=cocoa&categoryId=cat1`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.products.length, 1);
    assert.equal(recordedFilter.isActive, true);
    assert.equal(recordedFilter.categoryId, 'cat1');
    assert.equal(recordedFilter.$or.length, 2);
    assert.equal(recordedFilter.$or[0].name.$options, 'i');
    assert.equal(recordedFilter.$or[1].description.$options, 'i');
  });
});
