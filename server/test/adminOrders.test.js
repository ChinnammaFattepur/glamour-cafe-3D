import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  buildOrdersDateFilter,
  buildOrdersQuery,
  createAdminOrdersRouter,
  serializeAdminOrder,
  validatePaymentTransition,
  validateStatusTransition,
} from '../src/routes/adminOrders.js';
import { Order } from '../src/models/Order.js';
import { AdminUser } from '../src/models/AdminUser.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { ADMIN_COOKIE_NAME, signAdminToken } from '../src/auth/adminSecurity.js';

test('Order schema supports CONFIRMED, REFUNDED, and hides statusHistory by default', () => {
  const order = new Order({
    _id: 'ord-1',
    orderNumber: 'GC-TEST-1',
    customer: { name: 'Asha', phone: '9876543210' },
    fulfillment: 'PICKUP',
    items: [{ productId: 'chai', name: 'Masala Chai', unitPrice: 120, quantity: 1 }],
    total: 120,
    payment: { method: 'PAY_AT_CAFE', status: 'REFUNDED' },
    status: 'CONFIRMED',
  });
  assert.equal(order.validateSync(), undefined);
  assert.equal(Order.schema.path('statusHistory').options.select, false);
});

test('status transition validation enforces linear workflow and role permissions', () => {
  const chain = [
    ['RECEIVED', 'CONFIRMED'],
    ['CONFIRMED', 'PREPARING'],
    ['PREPARING', 'READY'],
    ['READY', 'COMPLETED'],
  ];
  for (const role of ['OWNER', 'MANAGER', 'STAFF']) {
    for (const [currentStatus, nextStatus] of chain) {
      assert.deepEqual(validateStatusTransition({ currentStatus, nextStatus, role }), { ok: true });
    }
  }

  // Skipping steps or reversing is rejected
  const skip = validateStatusTransition({ currentStatus: 'RECEIVED', nextStatus: 'READY', role: 'OWNER' });
  assert.equal(skip.statusCode, 400);
  assert.match(skip.error, /CONFIRMED/);

  const reverse = validateStatusTransition({ currentStatus: 'READY', nextStatus: 'PREPARING', role: 'MANAGER' });
  assert.equal(reverse.statusCode, 400);

  const terminal = validateStatusTransition({ currentStatus: 'COMPLETED', nextStatus: 'CANCELLED', role: 'OWNER' });
  assert.equal(terminal.statusCode, 400);

  // Cancellation allowed for OWNER & MANAGER, forbidden for STAFF
  assert.deepEqual(validateStatusTransition({ currentStatus: 'RECEIVED', nextStatus: 'CANCELLED', role: 'OWNER' }), { ok: true });
  assert.deepEqual(validateStatusTransition({ currentStatus: 'PREPARING', nextStatus: 'CANCELLED', role: 'MANAGER' }), { ok: true });
  const staffCancel = validateStatusTransition({ currentStatus: 'RECEIVED', nextStatus: 'CANCELLED', role: 'STAFF' });
  assert.equal(staffCancel.statusCode, 403);
});

test('payment transition validation restricts financial status changes to OWNER and enforces DUE -> PAID -> REFUNDED', () => {
  assert.deepEqual(validatePaymentTransition({ currentPaymentStatus: 'DUE', nextPaymentStatus: 'PAID', role: 'OWNER' }), { ok: true });
  const managerPay = validatePaymentTransition({ currentPaymentStatus: 'DUE', nextPaymentStatus: 'PAID', role: 'MANAGER' });
  assert.equal(managerPay.statusCode, 403);
  const managerRefund = validatePaymentTransition({ currentPaymentStatus: 'PAID', nextPaymentStatus: 'REFUNDED', role: 'MANAGER' });
  assert.equal(managerRefund.statusCode, 403);

  // STAFF cannot update payment or refund
  const staffPay = validatePaymentTransition({ currentPaymentStatus: 'DUE', nextPaymentStatus: 'PAID', role: 'STAFF' });
  assert.equal(staffPay.statusCode, 403);

  const staffRefund = validatePaymentTransition({ currentPaymentStatus: 'PAID', nextPaymentStatus: 'REFUNDED', role: 'STAFF' });
  assert.equal(staffRefund.statusCode, 403);

  // Cannot refund unpaid order or revert refunded
  const refundDue = validatePaymentTransition({ currentPaymentStatus: 'DUE', nextPaymentStatus: 'REFUNDED', role: 'OWNER' });
  assert.equal(refundDue.statusCode, 400);

  const afterRefund = validatePaymentTransition({ currentPaymentStatus: 'REFUNDED', nextPaymentStatus: 'PAID', role: 'OWNER' });
  assert.equal(afterRefund.statusCode, 400);
});

test('buildOrdersQuery and buildOrdersDateFilter parse search, filters, sorting, and pagination', () => {
  const now = new Date('2026-12-24T12:00:00.000Z');
  const today = buildOrdersDateFilter({ dateRange: 'today' }, now);
  assert.equal(today.filter.$gte.toISOString(), '2026-12-24T00:00:00.000Z');
  assert.equal(today.filter.$lte.toISOString(), '2026-12-24T23:59:59.999Z');

  assert.match(buildOrdersDateFilter({ dateRange: 'custom', from: '2026-12-25', to: '2026-12-20' }).error, /before end date/);

  const parsed = buildOrdersQuery({
    search: 'GC-123.+',
    status: 'CONFIRMED',
    paymentStatus: 'PAID',
    fulfillment: 'DELIVERY',
    dateRange: '7d',
    sort: 'total-high',
    page: '2',
    limit: '15',
  }, now);

  assert.equal(parsed.page, 2);
  assert.equal(parsed.limit, 15);
  assert.equal(parsed.skip, 15);
  assert.deepEqual(parsed.sort, { total: -1, createdAt: -1, _id: 1 });
  assert.deepEqual(parsed.filter.status, { $in: ['CONFIRMED', 'ACCEPTED'] });
  assert.equal(parsed.filter['payment.status'], 'PAID');
  assert.equal(parsed.filter.fulfillment, 'DELIVERY');
  assert.equal(parsed.filter.$or[0].orderNumber.$regex, 'GC-123\\.\\+');
  assert.equal(buildOrdersQuery({ page: '1000' }).page, 1000);
  for (const page of ['0', '-1', 'invalid', '1001']) {
    assert.match(buildOrdersQuery({ page }).error, /page or limit/i);
  }
});

test('serializeAdminOrder includes customer, items, payment, and audit history', () => {
  const serialized = serializeAdminOrder({
    _id: 'ord-99',
    orderNumber: 'GC-99',
    customer: { name: 'Riya', phone: '+91 9876543210' },
    fulfillment: 'DELIVERY',
    address: 'MG Road, Mysuru',
    items: [{ productId: 'latte', name: 'Latte', unitPrice: 200, quantity: 2 }],
    total: 400,
    payment: { method: 'CASH_ON_DELIVERY', status: 'DUE' },
    status: 'CONFIRMED',
    statusHistory: [{
      field: 'status',
      previousStatus: 'RECEIVED',
      newStatus: 'CONFIRMED',
      updatedBy: { id: 'adm-1', name: 'Asha', email: 'asha@glamour.test', role: 'STAFF' },
      note: 'Verified with kitchen',
      updatedAt: new Date('2026-12-24T10:00:00.000Z'),
    }],
    createdAt: new Date('2026-12-24T09:55:00.000Z'),
    updatedAt: new Date('2026-12-24T10:00:00.000Z'),
  }, new Map([['latte', './assets/images/latte.png']]));

  assert.equal(serialized.customer.phone, '+91 9876543210');
  assert.equal(serialized.address, 'MG Road, Mysuru');
  assert.equal(serialized.items[0].image, './assets/images/latte.png');
  assert.equal(serialized.statusHistory[0].updatedBy.role, 'STAFF');
  assert.equal(serialized.statusHistory[0].previousStatus, 'RECEIVED');
  assert.equal(serialized.statusHistory[0].newStatus, 'CONFIRMED');
});

test('serializeAdminOrder preserves POS cashier name and legacy cashier ID', () => {
  const named = serializeAdminOrder({ _id: 'pos-named', orderNumber: 'GC-POS-NAMED', channel: 'POS', cashierId: 'staff-1', cashierName: 'Counter Staff', customer: { name: 'Walk-in' }, fulfillment: 'TAKEAWAY', items: [{ productId: 'latte', name: 'Latte', unitPrice: 100, quantity: 1 }], total: 100, payment: { method: 'CASH', status: 'DUE' }, status: 'RECEIVED' });
  const legacy = serializeAdminOrder({ _id: 'pos-legacy', orderNumber: 'GC-POS-LEGACY', channel: 'POS', cashierId: 'staff-legacy', customer: { name: 'Walk-in' }, fulfillment: 'TAKEAWAY', items: [{ productId: 'latte', name: 'Latte', unitPrice: 100, quantity: 1 }], total: 100, payment: { method: 'CASH', status: 'DUE' }, status: 'RECEIVED' });
  assert.equal(named.cashierName, 'Counter Staff');
  assert.equal(named.cashierId, 'staff-1');
  assert.equal(legacy.cashierName, undefined);
  assert.equal(legacy.cashierId, 'staff-legacy');
});

test('HTTP router enforces auth, CSRF, RBAC, audit logging, and separate payment updates', async () => {
  const prevSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'test-secret-with-more-than-thirty-two-bytes-length';

  const origAdminFindById = AdminUser.findById;
  const origOrderFindById = Order.findById;
  const origOrderFindOneAndUpdate = Order.findOneAndUpdate;
  const origMenuFind = MenuItem.find;

  const admins = {
    'owner-1': { _id: 'owner-1', name: 'Owner User', email: 'owner@test.local', role: 'OWNER', isActive: true, sessionVersion: 1 },
    'manager-1': { _id: 'manager-1', name: 'Manager User', email: 'manager@test.local', role: 'MANAGER', isActive: true, sessionVersion: 1 },
    'staff-1': { _id: 'staff-1', name: 'Staff User', email: 'staff@test.local', role: 'STAFF', isActive: true, sessionVersion: 1 },
  };

  let storeOrder = {
    _id: 'ord-http-1',
    orderNumber: 'GC-HTTP-1',
    customer: { name: 'Kiran', phone: '9876500001' },
    fulfillment: 'PICKUP',
    items: [{ productId: 'chai', name: 'Masala Chai', unitPrice: 120, quantity: 1 }],
    total: 120,
    payment: { method: 'PAY_AT_CAFE', status: 'DUE' },
    status: 'RECEIVED',
    statusHistory: [],
    createdAt: new Date('2026-12-24T09:00:00.000Z'),
    updatedAt: new Date('2026-12-24T09:00:00.000Z'),
  };

  AdminUser.findById = (id) => ({
    select() { return { lean: async () => admins[id] || null }; },
  });
  Order.findById = () => ({
    select() { return { lean: async () => structuredClone(storeOrder) }; },
  });
  Order.findOneAndUpdate = (query, update) => ({
    select() {
      return {
        lean: async () => {
          if (query.status && storeOrder.status !== query.status) return null;
          if (query['payment.status'] && storeOrder.payment.status !== query['payment.status']) return null;
          if (update.$set?.status) storeOrder.status = update.$set.status;
          if (update.$set?.['payment.status']) storeOrder.payment.status = update.$set['payment.status'];
          if (update.$push?.statusHistory) storeOrder.statusHistory.push(update.$push.statusHistory);
          storeOrder.updatedAt = new Date();
          return structuredClone(storeOrder);
        },
      };
    },
  });
  MenuItem.find = () => ({ select() { return { lean: async () => [] }; } });

  const app = express();
  app.use(express.json());
  app.use('/api/admin/orders', createAdminOrdersRouter({ allowedOrigins: ['http://localhost:5173'] }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/admin/orders`;

  const cookieFor = (id) => {
    const admin = admins[id];
    const token = signAdminToken({ id: admin._id, role: admin.role, sessionVersion: admin.sessionVersion }, process.env.ADMIN_JWT_SECRET);
    return `${ADMIN_COOKIE_NAME}=${token}`;
  };

  try {
    // 1. Unauthenticated access rejected with 401
    const unauth = await fetch(`${baseUrl}/ord-http-1`);
    assert.equal(unauth.status, 401);

    // 2. CSRF protection rejects missing origin/header
    const noCsrf = await fetch(`${baseUrl}/ord-http-1/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookieFor('owner-1') },
      body: JSON.stringify({ status: 'CONFIRMED' }),
    });
    assert.equal(noCsrf.status, 403);

    // 3. STAFF can confirm RECEIVED -> CONFIRMED and records audit history; payment stays DUE
    const staffConfirm = await fetch(`${baseUrl}/ord-http-1/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
        Cookie: cookieFor('staff-1'),
      },
      body: JSON.stringify({ status: 'CONFIRMED', note: 'Accepted at counter' }),
    });
    assert.equal(staffConfirm.status, 200);
    const confirmedBody = await staffConfirm.json();
    assert.equal(confirmedBody.order.status, 'CONFIRMED');
    assert.equal(confirmedBody.order.payment.status, 'DUE');
    assert.equal(confirmedBody.order.statusHistory.length, 1);
    assert.equal(confirmedBody.order.statusHistory[0].previousStatus, 'RECEIVED');
    assert.equal(confirmedBody.order.statusHistory[0].newStatus, 'CONFIRMED');
    assert.equal(confirmedBody.order.statusHistory[0].updatedBy.role, 'STAFF');

    // 4. STAFF cannot cancel or update payment status
    const staffCancel = await fetch(`${baseUrl}/ord-http-1/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
        Cookie: cookieFor('staff-1'),
      },
      body: JSON.stringify({ status: 'CANCELLED' }),
    });
    assert.equal(staffCancel.status, 403);

    const staffPay = await fetch(`${baseUrl}/ord-http-1/payment`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
        Cookie: cookieFor('staff-1'),
      },
      body: JSON.stringify({ paymentStatus: 'PAID' }),
    });
    assert.equal(staffPay.status, 403);

    // 5. MANAGER cannot change financial payment status.
    const managerPay = await fetch(`${baseUrl}/ord-http-1/payment`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
        Cookie: cookieFor('manager-1'),
      },
      body: JSON.stringify({ paymentStatus: 'PAID' }),
    });
    assert.equal(managerPay.status, 403);
    assert.equal(storeOrder.payment.status, 'DUE');

    const ownerPay = await fetch(`${baseUrl}/ord-http-1/payment`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
        Cookie: cookieFor('owner-1'),
      },
      body: JSON.stringify({ paymentStatus: 'PAID' }),
    });
    assert.equal(ownerPay.status, 200);
    const paidBody = await ownerPay.json();
    assert.equal(paidBody.order.payment.status, 'PAID');
    assert.equal(paidBody.order.status, 'CONFIRMED');
    assert.equal(paidBody.order.statusHistory[1].field, 'paymentStatus');
    assert.equal(paidBody.order.statusHistory[1].updatedBy.role, 'OWNER');

    // 6. OWNER can cancel CONFIRMED -> CANCELLED and issue REFUNDED
    const ownerCancel = await fetch(`${baseUrl}/ord-http-1/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
        Cookie: cookieFor('owner-1'),
      },
      body: JSON.stringify({ status: 'CANCELLED', note: 'Customer requested cancel' }),
    });
    assert.equal(ownerCancel.status, 200);
    const cancelledBody = await ownerCancel.json();
    assert.equal(cancelledBody.order.status, 'CANCELLED');

    const ownerRefund = await fetch(`${baseUrl}/ord-http-1/payment`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
        Cookie: cookieFor('owner-1'),
      },
      body: JSON.stringify({ paymentStatus: 'REFUNDED' }),
    });
    assert.equal(ownerRefund.status, 200);
    const refundedBody = await ownerRefund.json();
    assert.equal(refundedBody.order.payment.status, 'REFUNDED');
    assert.equal(refundedBody.order.statusHistory.length, 4);

    // 7. Invalid transition over HTTP returns 400
    const afterCancel = await fetch(`${baseUrl}/ord-http-1/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
        Cookie: cookieFor('owner-1'),
      },
      body: JSON.stringify({ status: 'PREPARING' }),
    });
    assert.equal(afterCancel.status, 400);

    storeOrder.channel = 'POS';
    storeOrder.payment = { method: 'CASH', status: 'DUE' };
    const posPaymentStatusBypass = await fetch(`${baseUrl}/ord-http-1/payment`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
        Cookie: cookieFor('owner-1'),
      },
      body: JSON.stringify({ paymentStatus: 'PAID' }),
    });
    assert.equal(posPaymentStatusBypass.status, 409);
    assert.equal(storeOrder.payment.status, 'DUE');
    storeOrder.channel = 'ONLINE';

    // 8. STAFF, MANAGER, OWNER can read individual order details
    for (const roleKey of ['staff-1', 'manager-1', 'owner-1']) {
      const detail = await fetch(`${baseUrl}/ord-http-1`, { headers: { Cookie: cookieFor(roleKey) } });
      assert.equal(detail.status, 200);
      const detailJson = await detail.json();
      assert.equal(detailJson.order.orderNumber, 'GC-HTTP-1');
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    AdminUser.findById = origAdminFindById;
    Order.findById = origOrderFindById;
    Order.findOneAndUpdate = origOrderFindOneAndUpdate;
    MenuItem.find = origMenuFind;
    if (prevSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = prevSecret;
  }
});

test('order status and payment updates do not commit when response enrichment fails', async () => {
  const previousSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'test-secret-with-more-than-thirty-two-bytes-length';
  const originalAdminFindById = AdminUser.findById;
  const originalOrderFindById = Order.findById;
  const originalOrderFindOneAndUpdate = Order.findOneAndUpdate;
  const originalMenuFind = MenuItem.find;
  const admin = { _id: 'owner-fail-1', id: 'owner-fail-1', name: 'Owner', email: 'owner@test.local', role: 'OWNER', isActive: true, sessionVersion: 1 };
  const order = {
    _id: 'order-enrichment-fail', orderNumber: 'GC-ENRICH-FAIL', channel: 'ONLINE',
    customer: { name: 'Test Customer', phone: '' }, fulfillment: 'PICKUP',
    items: [{ productId: 'latte', name: 'Cafe Latte', unitPrice: 100, quantity: 1 }],
    total: 100, payment: { method: 'PAY_AT_CAFE', status: 'DUE' }, status: 'RECEIVED',
    statusHistory: [], createdAt: new Date(), updatedAt: new Date(),
  };
  let updateAttempts = 0;
  AdminUser.findById = () => ({ select: () => ({ lean: async () => admin }) });
  Order.findById = () => ({ select: () => ({ lean: async () => structuredClone(order) }) });
  Order.findOneAndUpdate = () => {
    updateAttempts += 1;
    return { select: () => ({ lean: async () => structuredClone(order) }) };
  };
  MenuItem.find = () => ({ select: () => ({ lean: async () => { throw new Error('simulated menu read failure'); } }) });

  const app = express();
  app.use(express.json());
  app.use('/api/admin/orders', createAdminOrdersRouter({ allowedOrigins: ['http://localhost:5173'] }));
  app.use((_error, _req, res, _next) => res.status(500).json({ message: 'Request failed.' }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const token = signAdminToken({ id: admin.id, role: admin.role, sessionVersion: admin.sessionVersion }, process.env.ADMIN_JWT_SECRET);
  const headers = {
    'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1',
    Cookie: `${ADMIN_COOKIE_NAME}=${token}`,
  };
  try {
    const status = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/orders/order-enrichment-fail/status`, {
      method: 'PATCH', headers, body: JSON.stringify({ status: 'CONFIRMED' }),
    });
    assert.equal(status.status, 500);
    const payment = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/orders/order-enrichment-fail/payment`, {
      method: 'PATCH', headers, body: JSON.stringify({ paymentStatus: 'PAID' }),
    });
    assert.equal(payment.status, 500);
    assert.equal(updateAttempts, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    AdminUser.findById = originalAdminFindById;
    Order.findById = originalOrderFindById;
    Order.findOneAndUpdate = originalOrderFindOneAndUpdate;
    MenuItem.find = originalMenuFind;
    if (previousSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = previousSecret;
  }
});

test('admin orders endpoints serialize POS orders, filter TAKEAWAY/DINE_IN, and block unconfigured POS payment capture', async () => {
  const prevSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'orders-pos-integration-test-secret-32b';
  const origAdminFindById = AdminUser.findById;
  const origOrderFind = Order.find;
  const origOrderCount = Order.countDocuments;
  const origOrderAgg = Order.aggregate;
  const origOrderFindById = Order.findById;
  const origMenuFind = MenuItem.find;

  const ownerAdmin = { _id: 'owner-1', name: 'Owner', email: 'owner@test.local', role: 'OWNER', isActive: true, status: 'ACTIVE', sessionVersion: 1 };
  const posOrder = {
    _id: 'pos-ord-1',
    orderNumber: 'POS-9001',
    channel: 'POS',
    cashierId: 'cashier-9',
    cashierSessionId: 'sess-9',
    customer: { name: 'Walk-in Customer', phone: '' },
    fulfillment: 'TAKEAWAY',
    items: [{ productId: 'esp-1', name: 'Espresso', unitPrice: 120, lineTotalMinor: 24000, quantity: 2 }],
    total: 240,
    pricing: { subtotalMinor: 24000, discountMinor: 0, taxMinor: 0, grandTotalMinor: 24000, discountConfigured: false, taxConfigured: false },
    payment: { method: 'CASH', status: 'DUE' },
    status: 'RECEIVED',
    statusHistory: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  let capturedQuery = null;
  AdminUser.findById = (id) => ({ select() { return { lean: async () => (id === ownerAdmin._id ? ownerAdmin : null) }; } });
  Order.find = (query) => {
    capturedQuery = query;
    return {
      select() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit() { return this; },
      lean: async () => [posOrder],
    };
  };
  Order.countDocuments = async () => 1;
  Order.aggregate = async () => [{ _id: null, totalOrders: 1, totalRevenue: 240, nonCancelledOrders: 1, activeOrders: 1, completedOrders: 0, cancelledOrders: 0, dueOrders: 1, paidRevenue: 0 }];
  Order.findById = (id) => ({ select() { return { lean: async () => (id === posOrder._id ? structuredClone(posOrder) : null) }; } });
  MenuItem.find = () => ({ select() { return { lean: async () => [] }; } });

  const app = express();
  app.use(express.json());
  app.use('/api/admin/orders', createAdminOrdersRouter({ allowedOrigins: ['http://localhost:5173'] }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/admin/orders`;
  const token = signAdminToken({ id: ownerAdmin._id, role: ownerAdmin.role, sessionVersion: ownerAdmin.sessionVersion }, process.env.ADMIN_JWT_SECRET);
  const headers = { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1', Cookie: `${ADMIN_COOKIE_NAME}=${token}` };

  try {
    const listRes = await fetch(`${baseUrl}?fulfillment=TAKEAWAY&search=POS-9001`, { headers: { Cookie: headers.Cookie } });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(capturedQuery.fulfillment, 'TAKEAWAY');
    assert.equal(listJson.orders[0].channel, 'POS');
    assert.equal(listJson.orders[0].cashierId, 'cashier-9');
    assert.equal(listJson.orders[0].payment.method, 'CASH');

    const detailRes = await fetch(`${baseUrl}/${posOrder._id}`, { headers: { Cookie: headers.Cookie } });
    assert.equal(detailRes.status, 200);
    const detailJson = await detailRes.json();
    assert.equal(detailJson.order.channel, 'POS');
    assert.equal(detailJson.order.pricing.grandTotalMinor, 24000);

    const payRes = await fetch(`${baseUrl}/${posOrder._id}/payment`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ paymentStatus: 'PAID' }),
    });
    assert.equal(payRes.status, 409);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    AdminUser.findById = origAdminFindById;
    Order.find = origOrderFind;
    Order.countDocuments = origOrderCount;
    Order.aggregate = origOrderAgg;
    Order.findById = origOrderFindById;
    MenuItem.find = origMenuFind;
    if (prevSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = prevSecret;
  }
});

test('HTTP router supports listing, search, filters, pagination, and full operational status chain', async () => {
  const prevSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'test-secret-with-more-than-thirty-two-bytes-length';

  const origAdminFindById = AdminUser.findById;
  const origOrderFind = Order.find;
  const origOrderCount = Order.countDocuments;
  const origOrderAgg = Order.aggregate;
  const origOrderFindById = Order.findById;
  const origOrderFindOneAndUpdate = Order.findOneAndUpdate;
  const origMenuFind = MenuItem.find;

  const staffAdmin = { _id: 'staff-2', name: 'Staff Two', email: 'staff2@test.local', role: 'STAFF', isActive: true, sessionVersion: 1 };
  const sampleOrders = [
    {
      _id: 'o-1', orderNumber: 'GC-101', customer: { name: 'Asha', phone: '9876543210' },
      fulfillment: 'PICKUP', items: [{ productId: 'chai', name: 'Masala Chai', unitPrice: 120, quantity: 1 }],
      total: 120, payment: { method: 'PAY_AT_CAFE', status: 'DUE' }, status: 'RECEIVED', statusHistory: [],
      createdAt: new Date('2026-12-24T09:00:00.000Z'), updatedAt: new Date('2026-12-24T09:00:00.000Z'),
    },
    {
      _id: 'o-2', orderNumber: 'GC-102', customer: { name: 'Vikram', phone: '9988776655' },
      fulfillment: 'DELIVERY', address: 'Mysuru', items: [{ productId: 'latte', name: 'Iced Latte', unitPrice: 220, quantity: 2 }],
      total: 440, payment: { method: 'CASH_ON_DELIVERY', status: 'PAID' }, status: 'READY', statusHistory: [],
      createdAt: new Date('2026-12-24T10:00:00.000Z'), updatedAt: new Date('2026-12-24T10:00:00.000Z'),
    },
  ];

  let recordedQuery = null;
  let recordedSort = null;
  let recordedSkip = null;
  let recordedLimit = null;

  AdminUser.findById = () => ({ select() { return { lean: async () => staffAdmin }; } });
  Order.find = (filter) => {
    recordedQuery = filter;
    return {
      select() { return this; },
      sort(s) { recordedSort = s; return this; },
      skip(n) { recordedSkip = n; return this; },
      limit(l) { recordedLimit = l; return this; },
      lean: async () => sampleOrders.slice(recordedSkip, recordedSkip + recordedLimit),
    };
  };
  Order.countDocuments = async () => sampleOrders.length;
  Order.aggregate = async (pipeline) => {
    if (pipeline.some((stage) => stage.$group?._id === '$status')) {
      return [{ _id: 'RECEIVED', count: 1 }, { _id: 'READY', count: 1 }];
    }
    return [{
      _id: null, totalOrders: 2, totalRevenue: 560, nonCancelledOrders: 2,
      activeOrders: 2, completedOrders: 0, cancelledOrders: 0, dueOrders: 1, paidRevenue: 440,
    }];
  };
  Order.findById = (id) => {
    const query = { select() { return this; }, session() { return this; }, lean: async () => structuredClone(sampleOrders.find((o) => o._id === id) || null) };
    return query;
  };
  Order.findOneAndUpdate = (filter, update) => ({
    select() { return this; },
    session() { return this; },
    lean: async () => {
      const target = sampleOrders.find((o) => o._id === filter._id && o.status === filter.status);
      if (!target) return null;
      target.status = update.$set.status;
      target.statusHistory.push(update.$push.statusHistory);
      return structuredClone(target);
    },
  });
  MenuItem.find = () => ({ select() { return { lean: async () => [] }; } });

  const app = express();
  app.use(express.json());
  app.use('/api/admin/orders', createAdminOrdersRouter({
    allowedOrigins: ['http://localhost:5173'],
    inventoryRecipes: { find: () => ({ session() { return this; }, lean: async () => [] }) },
    inventoryItems: { find: () => ({ session() { return this; }, lean: async () => [] }) },
    inventoryMovements: { create: async () => [] },
    startSession: async () => ({ withTransaction: async work => work(), endSession: async () => {} }),
  }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/admin/orders`;
  const token = signAdminToken({ id: staffAdmin._id, role: staffAdmin.role, sessionVersion: staffAdmin.sessionVersion }, process.env.ADMIN_JWT_SECRET);
  const staffCookie = `${ADMIN_COOKIE_NAME}=${token}`;

  try {
    const listRes = await fetch(`${baseUrl}?search=Vikram&status=READY&paymentStatus=PAID&fulfillment=DELIVERY&dateRange=today&sort=total-low&page=2&limit=1`, {
      headers: { Cookie: staffCookie },
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.pagination.page, 2);
    assert.equal(listJson.pagination.limit, 1);
    assert.equal(listJson.pagination.total, 2);
    assert.equal(listJson.pagination.pages, 2);
    assert.equal(listJson.orders[0].orderNumber, 'GC-102');
    assert.equal(listJson.statusCounts.ALL, 2);
    assert.equal(listJson.summary.totalRevenue, 560);
    assert.deepEqual(recordedSort, { total: 1, createdAt: -1, _id: 1 });
    assert.equal(recordedQuery.fulfillment, 'DELIVERY');
    assert.equal(recordedQuery['payment.status'], 'PAID');
    assert.equal(recordedQuery.status, 'READY');

    const badFilter = await fetch(`${baseUrl}?sort=unknown`, { headers: { Cookie: staffCookie } });
    assert.equal(badFilter.status, 400);

    // Full linear status progression for o-1: RECEIVED -> CONFIRMED -> PREPARING -> READY -> COMPLETED
    for (const next of ['CONFIRMED', 'PREPARING', 'READY', 'COMPLETED']) {
      const stepRes = await fetch(`${baseUrl}/o-1/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
          'X-Glamour-Admin': '1',
          Cookie: staffCookie,
        },
        body: JSON.stringify({ status: next }),
      });
      assert.equal(stepRes.status, 200);
      const stepJson = await stepRes.json();
      assert.equal(stepJson.order.status, next);
      assert.equal(stepJson.order.payment.status, 'DUE');
    }
    assert.equal(sampleOrders[0].statusHistory.length, 4);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    AdminUser.findById = origAdminFindById;
    Order.find = origOrderFind;
    Order.countDocuments = origOrderCount;
    Order.aggregate = origOrderAgg;
    Order.findById = origOrderFindById;
    Order.findOneAndUpdate = origOrderFindOneAndUpdate;
    MenuItem.find = origMenuFind;
    if (prevSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = prevSecret;
  }
});

test('admin orders endpoints serialize POS orders, filter TAKEAWAY/DINE_IN, and block unconfigured POS payment capture', async () => {
  const prevSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'orders-pos-integration-test-secret-32b';
  const origAdminFindById = AdminUser.findById;
  const origOrderFind = Order.find;
  const origOrderCount = Order.countDocuments;
  const origOrderAgg = Order.aggregate;
  const origOrderFindById = Order.findById;
  const origMenuFind = MenuItem.find;

  const ownerAdmin = { _id: 'owner-1', name: 'Owner', email: 'owner@test.local', role: 'OWNER', isActive: true, status: 'ACTIVE', sessionVersion: 1 };
  const posOrder = {
    _id: 'pos-ord-1',
    orderNumber: 'POS-9001',
    channel: 'POS',
    cashierId: 'cashier-9',
    cashierSessionId: 'sess-9',
    customer: { name: 'Walk-in Customer', phone: '' },
    fulfillment: 'TAKEAWAY',
    items: [{ productId: 'esp-1', name: 'Espresso', unitPrice: 120, lineTotalMinor: 24000, quantity: 2 }],
    total: 240,
    pricing: { subtotalMinor: 24000, discountMinor: 0, taxMinor: 0, grandTotalMinor: 24000, discountConfigured: false, taxConfigured: false },
    payment: { method: 'CASH', status: 'DUE' },
    status: 'RECEIVED',
    statusHistory: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  let capturedQuery = null;
  AdminUser.findById = (id) => ({ select() { return { lean: async () => (id === ownerAdmin._id ? ownerAdmin : null) }; } });
  Order.find = (query) => {
    capturedQuery = query;
    return {
      select() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit() { return this; },
      lean: async () => [posOrder],
    };
  };
  Order.countDocuments = async () => 1;
  Order.aggregate = async () => [{ _id: null, totalOrders: 1, totalRevenue: 240, nonCancelledOrders: 1, activeOrders: 1, completedOrders: 0, cancelledOrders: 0, dueOrders: 1, paidRevenue: 0 }];
  Order.findById = (id) => ({ select() { return { lean: async () => (id === posOrder._id ? structuredClone(posOrder) : null) }; } });
  MenuItem.find = () => ({ select() { return { lean: async () => [] }; } });

  const app = express();
  app.use(express.json());
  app.use('/api/admin/orders', createAdminOrdersRouter({ allowedOrigins: ['http://localhost:5173'] }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/admin/orders`;
  const token = signAdminToken({ id: ownerAdmin._id, role: ownerAdmin.role, sessionVersion: ownerAdmin.sessionVersion }, process.env.ADMIN_JWT_SECRET);
  const headers = { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1', Cookie: `${ADMIN_COOKIE_NAME}=${token}` };

  try {
    const listRes = await fetch(`${baseUrl}?fulfillment=TAKEAWAY&search=POS-9001`, { headers: { Cookie: headers.Cookie } });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(capturedQuery.fulfillment, 'TAKEAWAY');
    assert.equal(listJson.orders[0].channel, 'POS');
    assert.equal(listJson.orders[0].cashierId, 'cashier-9');
    assert.equal(listJson.orders[0].payment.method, 'CASH');

    const detailRes = await fetch(`${baseUrl}/${posOrder._id}`, { headers: { Cookie: headers.Cookie } });
    assert.equal(detailRes.status, 200);
    const detailJson = await detailRes.json();
    assert.equal(detailJson.order.channel, 'POS');
    assert.equal(detailJson.order.pricing.grandTotalMinor, 24000);

    const payRes = await fetch(`${baseUrl}/${posOrder._id}/payment`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ paymentStatus: 'PAID' }),
    });
    assert.equal(payRes.status, 409);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    AdminUser.findById = origAdminFindById;
    Order.find = origOrderFind;
    Order.countDocuments = origOrderCount;
    Order.aggregate = origOrderAgg;
    Order.findById = origOrderFindById;
    MenuItem.find = origMenuFind;
    if (prevSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = prevSecret;
  }
});

test('PREPARING transition does not start inventory session or commit status when response enrichment fails', async () => {
  let sessionStarts = 0;
  let updateAttempts = 0;
  let notificationAttempts = 0;

  const existingOrder = {
    _id: 'ord-prep-enrich-fail',
    orderNumber: 'GC-TEST-PREP',
    channel: 'ONLINE',
    customer: { name: 'Riya', phone: '9876543210' },
    fulfillment: 'PICKUP',
    items: [{ productId: 'chai', name: 'Masala Chai', unitPrice: 120, quantity: 1 }],
    total: 120,
    payment: { method: 'PAY_AT_CAFE', status: 'DUE' },
    status: 'CONFIRMED',
    statusHistory: [],
    createdAt: new Date('2026-04-01T10:00:00Z'),
    updatedAt: new Date('2026-04-01T10:00:00Z'),
  };

  const orderModel = {
    findById() {
      return {
        select() {
          return {
            async lean() {
              return existingOrder;
            },
          };
        },
      };
    },
    findOneAndUpdate() {
      updateAttempts += 1;
      return {
        select() {
          return {
            async lean() {
              return { ...existingOrder, status: 'PREPARING' };
            },
          };
        },
      };
    },
  };

  const menuItems = {
    find() {
      return {
        select() {
          return {
            async lean() {
              throw new Error('Menu enrichment unavailable');
            },
          };
        },
      };
    },
  };

  const app = express();
  app.use(express.json());
  app.use('/', createAdminOrdersRouter({
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => {
      req.admin = { id: 'adm-1', name: 'Owner', role: 'OWNER' };
      next();
    },
    orderModel,
    menuItems,
    startSession: async () => {
      sessionStarts += 1;
      return {
        async withTransaction(fn) {
          return fn();
        },
        async endSession() {},
      };
    },
    notifyOrderStatus: async () => {
      notificationAttempts += 1;
    },
  }));
  app.use((err, _req, res, _next) => {
    res.status(500).json({ message: err.message });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/ord-prep-enrich-fail/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
      },
      body: JSON.stringify({ status: 'PREPARING' }),
    });
    assert.equal(res.status, 500);
    assert.equal(sessionStarts, 0);
    assert.equal(updateAttempts, 0);
    assert.equal(notificationAttempts, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
