import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { AdminUser } from '../src/models/AdminUser.js';
import { CashierSession } from '../src/models/CashierSession.js';
import { MenuCategory } from '../src/models/MenuCategory.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Order } from '../src/models/Order.js';
import { PaymentLedgerEntry } from '../src/models/PaymentLedgerEntry.js';
import { createAdminPosRouter, hasOpenCashierIndex } from '../src/routes/adminPos.js';
import { ADMIN_COOKIE_NAME, signAdminToken } from '../src/auth/adminSecurity.js';
import { integrationOptInStatus, POS_INTEGRATION_DATABASE, validatePosIntegrationUri } from '../src/test/posMongoIntegrationGuard.js';

const expectedDatabase = POS_INTEGRATION_DATABASE;
const testUri = process.env.MONGO_TEST_URI;
const integrationSkipReason = integrationOptInStatus(process.env);

function roleCookie(admin, secret) {
  const token = signAdminToken({ id: String(admin._id), role: admin.role, sessionVersion: admin.sessionVersion || 0 }, secret);
  return `${ADMIN_COOKIE_NAME}=${token}`;
}

test('POS MongoDB integration suite (isolated glamour_cafe_test)', { skip: integrationSkipReason || false }, async (t) => {
  const suffix = randomUUID();
  const secret = randomUUID() + randomUUID();
  process.env.ADMIN_JWT_SECRET = secret;
  const createdAdminIds = [];
  const categoryIds = [];
  const productIds = [];
  const orderIds = [];
  const sessionIds = [];
  let server;
  let testFailure;
  const cleanupFailures = [];

  try {
    validatePosIntegrationUri(testUri);
    await mongoose.connect(testUri, { dbName: expectedDatabase, autoIndex: false, serverSelectionTimeoutMS: 8000 });
    assert.equal(mongoose.connection.db.databaseName, expectedDatabase, 'Integration connection is not the dedicated test database.');

    const indexNames = async (collection) => (await mongoose.connection.db.collection(collection).indexes()).map((index) => index.name);
    const [orderIndexes, sessionIndexes, paymentIndexes] = await Promise.all([
      indexNames('orders'), indexNames('pos_cashier_sessions'), indexNames('payment_ledger_entries'),
    ]);
    assert.ok(orderIndexes.includes('orders_pos_created_at'), 'POS order-history index is missing; apply the guarded test migration first.');
    assert.ok(sessionIndexes.includes('pos_one_open_session_per_cashier'), 'Cashier uniqueness index is missing; apply the guarded test migration first.');
    assert.ok(sessionIndexes.includes('pos_cashier_sessions_history'));
    const sessionUniqueIndex = (await mongoose.connection.db.collection('pos_cashier_sessions').indexes())
      .find((index) => index.name === 'pos_one_open_session_per_cashier');
    assert.deepEqual(sessionUniqueIndex.key, { cashierId: 1 });
    assert.equal(sessionUniqueIndex.unique, true);
    assert.deepEqual(sessionUniqueIndex.partialFilterExpression, { status: 'OPEN' });
    assert.equal(await hasOpenCashierIndex(CashierSession), true, 'Backend session readiness must recognize the installed exact index.');
    assert.ok(paymentIndexes.includes('pos_payment_idempotency'));
    assert.ok(paymentIndexes.includes('pos_payment_order_history'));
    assert.ok(paymentIndexes.includes('pos_payment_session_history'));

    let owner = await AdminUser.findOne({ role: 'OWNER', isActive: true }).select('+sessionVersion').lean();
    if (!owner) {
      const anyOwner = await AdminUser.findOne({ role: 'OWNER' }).select('_id isActive').lean();
      assert.equal(anyOwner, null, 'The isolated test database has an inactive OWNER; do not modify it for integration tests. Use a clean test database.');
      owner = await AdminUser.create({ name: `POS Test Owner ${suffix.slice(0, 6)}`, email: `pos-owner-${suffix}@test.invalid`, passwordHash: 'integration-test-only-not-used', role: 'OWNER', isActive: true, sessionVersion: 0 });
      createdAdminIds.push(owner._id);
      owner = owner.toObject();
    }
    const manager = await AdminUser.create({ name: `POS Test Manager ${suffix.slice(0, 6)}`, email: `pos-manager-${suffix}@test.invalid`, passwordHash: 'integration-test-only-not-used', role: 'MANAGER', isActive: true, sessionVersion: 0 });
    createdAdminIds.push(manager._id);
    const staffA = await AdminUser.create({ name: `POS Test Staff A ${suffix.slice(0, 6)}`, email: `pos-staff-a-${suffix}@test.invalid`, passwordHash: 'integration-test-only-not-used', role: 'STAFF', isActive: true, sessionVersion: 0 });
    createdAdminIds.push(staffA._id);
    const staffB = await AdminUser.create({ name: `POS Test Staff B ${suffix.slice(0, 6)}`, email: `pos-staff-b-${suffix}@test.invalid`, passwordHash: 'integration-test-only-not-used', role: 'STAFF', isActive: true, sessionVersion: 0 });
    createdAdminIds.push(staffB._id);
    const staffC = await AdminUser.create({ name: `POS Test Staff C ${suffix.slice(0, 6)}`, email: `pos-staff-c-${suffix}@test.invalid`, passwordHash: 'integration-test-only-not-used', role: 'STAFF', isActive: true, sessionVersion: 0 });
    createdAdminIds.push(staffC._id);
    const admins = { owner, manager: manager.toObject(), staffA: staffA.toObject(), staffB: staffB.toObject(), staffC: staffC.toObject() };

    const categoryId = randomUUID();
    await MenuCategory.create({ _id: categoryId, name: `POS Test ${suffix.slice(0, 8)}`, nameKey: `pos-test-${suffix}`, description: 'Temporary integration fixture', image: '', isActive: true });
    categoryIds.push(categoryId);
    const productAId = randomUUID();
    await MenuItem.create({ _id: productAId, name: `POS Test Latte ${suffix.slice(0, 6)}`, description: 'Temporary integration fixture', price: 123.45, image: '', categoryId, isFeatured: false, isActive: true });
    productIds.push(productAId);
    const productBId = randomUUID();
    await MenuItem.create({ _id: productBId, name: `POS Test Mocha ${suffix.slice(0, 6)}`, description: 'Temporary integration fixture', price: 210, image: '', categoryId, isFeatured: false, isActive: true });
    productIds.push(productBId);

    const app = express();
    app.use(express.json());
    app.use('/api/admin/pos', createAdminPosRouter({ allowedOrigins: ['http://pos-test.local'] }));
    server = createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/admin/pos`;
    const call = (role, path, options = {}) => fetch(`${base}${path}`, {
      ...options,
      headers: {
        ...(options.method === 'POST' ? { Origin: 'http://pos-test.local', 'X-Glamour-Admin': '1', 'Content-Type': 'application/json' } : {}),
        Cookie: roleCookie(admins[role], secret),
        ...(options.headers || {}),
      },
    });
    const body = (value) => JSON.stringify(value);

    await t.test('menu retrieval and product search use MongoDB menu/category records', async () => {
      const menuResponse = await call('staffA', '/menu');
      assert.equal(menuResponse.status, 200);
      const menu = await menuResponse.json();
      assert.ok(menu.categories.some((category) => category.id === categoryId));
      assert.ok(menu.products.some((product) => product.id === productAId && product.isAvailable));
      const searchResponse = await call('staffA', `/products/search?q=${encodeURIComponent(`POS Test Latte ${suffix.slice(0, 6)}`)}`);
      assert.equal(searchResponse.status, 200);
      assert.equal((await searchResponse.json()).products[0].id, productAId);
    });

    await t.test('checkout prices active products on the server and persists POS orders in orders', async () => {
      assert.equal((await (await call('staffC', '/sessions/current')).json()).session, null);
      for (const invalidOpeningCashMinor of [-1, 1.5, '500']) {
        const invalid = await call('staffC', '/sessions/open', { method: 'POST', body: body({ openingCashMinor: invalidOpeningCashMinor }) });
        assert.equal(invalid.status, 400);
      }

      const openedByRole = new Map();
      for (const [role, cashier] of [['owner', 'owner'], ['manager', 'manager'], ['staffA', 'staffA'], ['staffB', 'staffB']]) {
        const opened = await call(role, '/sessions/open', { method: 'POST', body: body({ openingCashMinor: 10000 }) });
        assert.equal(opened.status, 201);
        const session = (await opened.json()).session;
        sessionIds.push(session.id);
        openedByRole.set(role, session);
        assert.equal((await call(role, '/sessions/open', { method: 'POST', body: body({ openingCashMinor: 10000 }) })).status, 409);
      }

      assert.equal((await (await call('staffA', '/sessions/current')).json()).session.id, openedByRole.get('staffA').id);
      assert.equal((await call('staffA', `/sessions/${openedByRole.get('staffB').id}/close`, { method: 'POST', body: body({ actualCashMinor: 10000 }) })).status, 403);

      const directCashierId = `db-unique-${suffix}`;
      const directCandidates = ['a', 'b'].map((part) => ({
        _id: `db-unique-${part}-${suffix}`, cashierId: directCashierId, cashierName: 'Database uniqueness fixture',
        status: 'OPEN', openingCashMinor: 0, openedAt: new Date(),
      }));
      const directAttempts = await Promise.allSettled(directCandidates.map((candidate) => CashierSession.create(candidate)));
      const directSuccesses = directAttempts.filter((attempt) => attempt.status === 'fulfilled');
      const directFailures = directAttempts.filter((attempt) => attempt.status === 'rejected');
      for (const attempt of directSuccesses) sessionIds.push(attempt.value.id);
      assert.equal(directSuccesses.length, 1, 'MongoDB must allow only one concurrent active session for one cashier.');
      assert.equal(directFailures.length, 1);
      assert.equal(directFailures[0].reason.code, 11000, 'The second direct insert must fail at the MongoDB unique index.');

      const racingOpen = await Promise.all([
        call('staffC', '/sessions/open', { method: 'POST', body: body({ openingCashMinor: 2500 }) }),
        call('staffC', '/sessions/open', { method: 'POST', body: body({ openingCashMinor: 2500 }) }),
      ]);
      const raceResults = await Promise.all(racingOpen.map(async (response) => ({ response, payload: await response.json() })));
      for (const result of raceResults) {
        if (result.response.status === 201 && result.payload.session?.id) sessionIds.push(result.payload.session.id);
      }
      assert.deepEqual(racingOpen.map((response) => response.status).sort(), [201, 409]);
      const raceSession = raceResults.find((result) => result.response.status === 201).payload.session;
      assert.equal(await CashierSession.countDocuments({ cashierId: String(staffC._id), status: 'OPEN' }), 1);
      assert.equal((await call('staffC', '/sessions/current')).status, 200);

      const closed = await call('staffC', `/sessions/${raceSession.id}/close`, { method: 'POST', body: body({ actualCashMinor: 2500 }) });
      assert.equal(closed.status, 200);
      const closedSession = (await closed.json()).session;
      assert.equal(closedSession.status, 'CLOSED');
      assert.ok(closedSession.closedAt);
      assert.equal((await call('staffC', `/sessions/${raceSession.id}/close`, { method: 'POST', body: body({ actualCashMinor: 2500 }) })).status, 409);
      const reopened = await call('staffC', '/sessions/open', { method: 'POST', body: body({ openingCashMinor: 3000 }) });
      assert.equal(reopened.status, 201, 'A cashier can reopen after their prior session is closed.');
      const reopenedSession = (await reopened.json()).session;
      sessionIds.push(reopenedSession.id);
      assert.notEqual(reopenedSession.id, raceSession.id);
      const staffCHistory = await call('staffC', '/sessions');
      assert.equal((await staffCHistory.json()).sessions.length, 2, 'Closed session history is preserved after reopening.');

      const checkoutBody = { fulfillment: 'TAKEAWAY', paymentMethod: 'CASH', items: [{ productId: productAId, quantity: 2 }], total: 0.01, tax: 100000, discount: 100000 };
      const checkout = await call('staffA', '/checkout', { method: 'POST', body: body(checkoutBody) });
      assert.equal(checkout.status, 200);
      assert.equal((await checkout.json()).total, 246.9);

      const orderHeaders = { 'Idempotency-Key': `pos-order-${suffix}` };
      const createResponse = await call('staffA', '/orders', { method: 'POST', headers: orderHeaders, body: body(checkoutBody) });
      assert.equal(createResponse.status, 201);
      const created = (await createResponse.json()).order;
      orderIds.push(created.id);
      assert.equal(created.channel, 'POS');
      assert.equal(created.cashierName, admins.staffA.name);
      assert.equal(created.payment.status, 'DUE');
      assert.equal(created.total, 246.9);
      const persisted = await mongoose.connection.db.collection('orders').findOne({ _id: created.id });
      assert.equal(persisted.channel, 'POS');
      assert.equal(persisted.cashierName, admins.staffA.name);
      assert.equal(persisted.pricing.grandTotalMinor, 24690);

      const duplicate = await call('staffA', '/orders', { method: 'POST', headers: orderHeaders, body: body(checkoutBody) });
      assert.equal(duplicate.status, 200);
      assert.equal((await duplicate.json()).replayed, true);
      const conflict = await call('staffA', '/orders', { method: 'POST', headers: orderHeaders, body: body({ ...checkoutBody, items: [{ productId: productAId, quantity: 1 }] }) });
      assert.equal(conflict.status, 409);

      const staffBOrder = await call('staffB', '/orders', { method: 'POST', headers: { 'Idempotency-Key': `pos-order-b-${suffix}` }, body: body({ ...checkoutBody, items: [{ productId: productBId, quantity: 1 }] }) });
      assert.equal(staffBOrder.status, 201);
      const otherOrder = (await staffBOrder.json()).order;
      orderIds.push(otherOrder.id);

      const staffHistory = await call('staffA', '/orders');
      assert.equal((await staffHistory.json()).total, 1);
      assert.equal((await call('staffA', `/orders/${otherOrder.orderNumber}`)).status, 403);
      assert.equal((await call('staffA', '/sessions')).status, 200);
      assert.equal((await (await call('staffA', '/sessions')).json()).sessions.length, 1);
      assert.equal((await call('owner', '/orders')).status, 200);
      assert.equal((await (await call('owner', '/orders')).json()).total, 2);
      assert.ok((await (await call('manager', '/sessions')).json()).sessions.length >= 7);
    });

    await t.test('legacy online pickup and delivery records remain valid in the same orders collection', async () => {
      const pickupId = `online-pickup-${suffix}`;
      const deliveryId = `online-delivery-${suffix}`;
      const common = { customer: { name: 'Integration Customer', phone: '9876543210' }, items: [{ productId: productAId, name: 'POS Test Latte', unitPrice: 123.45, quantity: 1 }], total: 123.45, payment: { method: 'PAY_AT_CAFE', status: 'DUE' }, status: 'RECEIVED' };
      const pickup = await Order.create({ _id: pickupId, orderNumber: `GC-ONLINE-${suffix.slice(0, 8)}-P`, fulfillment: 'PICKUP', ...common });
      orderIds.push(pickup._id);
      const delivery = await Order.create({ _id: deliveryId, orderNumber: `GC-ONLINE-${suffix.slice(0, 8)}-D`, fulfillment: 'DELIVERY', address: 'Test-only delivery address', payment: { method: 'CASH_ON_DELIVERY', status: 'DUE' }, ...common });
      orderIds.push(delivery._id);
      assert.equal(pickup.channel, 'ONLINE');
      assert.equal(delivery.channel, 'ONLINE');
      assert.equal(await Order.countDocuments({ _id: { $in: [pickupId, deliveryId] }, channel: 'ONLINE' }), 2);
      assert.equal(await Order.countDocuments({ channel: 'POS', _id: { $in: orderIds.slice(0, 2) } }), 2);
    });
  } catch (error) {
    testFailure = error;
  } finally {
    const cleanup = async (label, operation) => {
      try {
        await operation();
      } catch {
        cleanupFailures.push(label);
        console.error(`POS fixture cleanup failed for ${label}; error details suppressed.`);
      }
    };

    try {
      if (server) await cleanup('HTTP server', () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
      if (orderIds.length) await cleanup('orders', () => Order.deleteMany({ _id: { $in: orderIds } }));
      if (sessionIds.length) await cleanup('cashier sessions', () => CashierSession.deleteMany({ _id: { $in: sessionIds } }));
      if (productIds.length) await cleanup('menu items', () => MenuItem.deleteMany({ _id: { $in: productIds } }));
      if (categoryIds.length) await cleanup('menu categories', () => MenuCategory.deleteMany({ _id: { $in: categoryIds } }));
      if (createdAdminIds.length) await cleanup('temporary admin accounts', () => AdminUser.deleteMany({ _id: { $in: createdAdminIds } }));
    } finally {
      try {
        await mongoose.disconnect();
      } catch {
        cleanupFailures.push('MongoDB disconnect');
        console.error('POS fixture cleanup failed for MongoDB disconnect; error details suppressed.');
      }
    }
  }

  if (testFailure) throw testFailure;
  if (cleanupFailures.length) throw new Error(`POS fixture cleanup was incomplete for: ${cleanupFailures.join(', ')}.`);
});
