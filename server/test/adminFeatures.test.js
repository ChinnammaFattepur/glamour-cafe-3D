import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createAdminFeaturesRouter } from '../src/routes/adminFeatures.js';

async function withServer(app, run) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

const query = (resolve) => ({
  session() { return this; }, select() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; },
  lean: async () => typeof resolve === 'function' ? resolve() : resolve,
});
const copy = (value) => value == null ? value : structuredClone(value);

function createFixture({ role = 'OWNER', failMovementCreate = false, transactionSupported = true } = {}) {
  const items = new Map();
  const movements = new Map();
  const recipes = new Map();
  const orders = new Map([['order-1', {
    _id: 'order-1', orderNumber: 'GC-1001', createdAt: new Date('2026-12-20T10:00:00Z'),
    items: [{ productId: 'latte', name: 'Cafe Latte', quantity: 1, unitPrice: 125 }], total: 125,
    payment: { method: 'CASH', status: 'DUE' },
  }]]);
  const ledger = [{ _id: 'pay-1', orderId: 'order-1', kind: 'CAPTURE', method: 'CASH', amountMinor: 12500, amountReceivedMinor: 13000, changeDueMinor: 500, currency: 'INR', providerReference: 'provider-ref-test', occurredAt: new Date() }];
  const settings = { general: { cafeName: 'Glamour Cafe', address: 'Main Street' }, branding: {} };
  const inventoryItems = {
    find(filter = {}) {
      return query(() => [...items.values()].filter((item) => {
        if (filter._id?.$in && !filter._id.$in.includes(item._id)) return false;
        if (filter.isActive !== undefined && item.isActive !== filter.isActive) return false;
        if (filter.name?.$regex && !new RegExp(filter.name.$regex, filter.name.$options).test(item.name)) return false;
        if (filter.category && item.category !== filter.category) return false;
        if (filter.quantityOnHand !== undefined && item.quantityOnHand !== filter.quantityOnHand) return false;
        const checkExpression = (expression) => {
          if (expression.$lte) return item.quantityOnHand <= item.minimumQuantity;
          if (expression.$gt) return expression.$gt[1] === 0 ? item.quantityOnHand > 0 : item.quantityOnHand > item.minimumQuantity;
          if (expression.$and) return expression.$and.every(checkExpression);
          return true;
        };
        if (filter.$expr && !checkExpression(filter.$expr)) return false;
        return true;
      }).map(copy));
    },
    countDocuments(filter = {}) { return this.find(filter).lean().then((values) => values.length); },
    findById(id) { return query(() => copy(items.get(id) || null)); },
    findOneAndUpdate(filter, update) {
      return query(() => {
        const item = items.get(filter._id);
        if (!item || (filter.quantityOnHand !== undefined && item.quantityOnHand !== filter.quantityOnHand)) return null;
        Object.assign(item, update.$set || {});
        return copy(item);
      });
    },
    updateOne(filter, update) {
      const item = items.get(filter._id);
      if (!item || item.quantityOnHand !== filter.quantityOnHand) return Promise.resolve({ matchedCount: 0 });
      Object.assign(item, update.$set || {});
      return Promise.resolve({ matchedCount: 1 });
    },
    async create(documents) {
      const created = documents.map((doc) => ({ ...copy(doc), createdAt: new Date(), updatedAt: new Date() }));
      for (const item of created) items.set(item._id, item);
      return created;
    },
  };
  const inventoryMovements = {
    findOne(filter) { return query(() => copy([...movements.values()].find((entry) => entry.inventoryItemId === filter.inventoryItemId && entry.idempotencyKey === filter.idempotencyKey) || null)); },
    find(filter) { return query(() => [...movements.values()].filter((entry) => entry.inventoryItemId === filter.inventoryItemId).map(copy)); },
    countDocuments(filter) { return this.find(filter).lean().then((values) => values.length); },
    async create(documents) {
      if (failMovementCreate) throw new Error('simulated movement insert failure');
      const created = documents.map(copy);
      for (const entry of created) movements.set(entry._id, entry);
      return created;
    },
  };
  const inventoryRecipes = {
    find(filter) { return query(() => [...recipes.values()].filter((recipe) => filter.isActive !== true || recipe.isActive).map(copy)); },
    findOne(filter) { return query(() => copy([...recipes.values()].find((recipe) => recipe.menuProductId === filter.menuProductId && (filter.isActive !== true || recipe.isActive)) || null)); },
    findOneAndUpdate(filter, update, options) {
      return query(() => {
        const existing = recipes.get(filter.menuProductId);
        if (filter.version !== undefined && existing?.version !== filter.version) return null;
        const value = existing ? { ...existing, ...(update.$set || {}) } : options.upsert ? { ...(update.$setOnInsert || {}) } : null;
        if (value) recipes.set(value.menuProductId, value);
        return copy(value);
      });
    },
  };
  const paymentEntries = {
    find(filter) { return query(() => ledger.filter((entry) => entry.orderId === filter.orderId).map(copy)); },
    countDocuments(filter) { return Promise.resolve(ledger.filter((entry) => entry.orderId === filter.orderId).length); },
  };
  const menuItems = { findOne: () => query({ _id: 'latte', isActive: true }) };
  const transactionSession = {
    async withTransaction(callback) {
      if (!transactionSupported) throw new Error('transactions unavailable');
      const beforeItems = copy([...items.entries()]);
      const beforeMovements = copy([...movements.entries()]);
      try { await callback(); }
      catch (error) {
        items.clear(); beforeItems.forEach(([id, item]) => items.set(id, item));
        movements.clear(); beforeMovements.forEach(([id, movement]) => movements.set(id, movement));
        throw error;
      }
    },
    async endSession() {},
  };
  const app = express();
  app.use(express.json());
  app.use('/api/admin', createAdminFeaturesRouter({
    allowedOrigins: ['http://localhost:5173'],
    authenticate(req, res, next) {
      if (req.get('X-Test-Unauthenticated') === '1') return res.status(401).json({ message: 'Admin authentication is required.' });
      req.admin = { id: 'admin-1', role, name: 'Test Admin' };
      return next();
    },
    orders: { findById: (id) => query(copy(orders.get(id) || null)) },
    settings: { findById: () => query(copy(settings)) },
    inventoryItems, inventoryMovements, inventoryRecipes, menuItems,
    paymentEntries,
    startSession: async () => transactionSession,
    makeId: () => 'new-inventory-item-0001',
  }));
  return { app, items, movements, recipes };
}

test('receipt and payment history are admin-only, read-only, and consistently enveloped', async () => {
  const { app } = createFixture({ role: 'STAFF' });
  await withServer(app, async (base) => {
    const denied = await fetch(`${base}/api/admin/orders/order-1/receipt`, { headers: { 'X-Test-Unauthenticated': '1' } });
    assert.equal(denied.status, 401);
    const receiptResponse = await fetch(`${base}/api/admin/orders/order-1/receipt`);
    assert.equal(receiptResponse.status, 200);
    const { receipt } = await receiptResponse.json();
    assert.equal(receipt.orderNumber, 'GC-1001');
    assert.equal(receipt.items[0].lineTotalMinor, 12500);
    assert.equal(receipt.pricing.breakdownAvailable, false);
    const missing = await fetch(`${base}/api/admin/orders/missing/receipt`);
    assert.equal(missing.status, 404);
    const paymentsResponse = await fetch(`${base}/api/admin/orders/order-1/payments`);
    assert.equal(paymentsResponse.status, 200);
    const payments = await paymentsResponse.json();
    assert.equal(payments.total, 1);
    assert.equal(payments.payments[0].amountMinor, 12500);
    assert.equal(payments.payments[0].amountReceivedMinor, 13000);
    assert.equal(payments.payments[0].changeDueMinor, 500);
    assert.equal(payments.payments[0].providerReference, '');
    assert.equal((await fetch(`${base}/api/admin/orders/order-1/payments`, { method: 'POST' })).status, 404);
  });

  for (const role of ['OWNER', 'MANAGER']) {
    const managerApp = createFixture({ role }).app;
    await withServer(managerApp, async (base) => {
      const response = await fetch(`${base}/api/admin/orders/order-1/payments`);
      const data = await response.json();
      assert.equal(response.status, 200);
      assert.equal(data.payments[0].providerReference, 'provider-ref-test');
    });
  }
});

test('inventory writes enforce role and CSRF while item creation audits opening stock', async () => {
  const staff = createFixture({ role: 'STAFF' });
  await withServer(staff.app, async (base) => {
    const body = { name: 'Coffee Beans', baseUnit: 'g', openingQuantity: 1200, minimumQuantity: 500 };
    const deniedRole = await fetch(`${base}/api/admin/inventory/items`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1' }, body: JSON.stringify(body) });
    assert.equal(deniedRole.status, 403);
  });

  const owner = createFixture();
  await withServer(owner.app, async (base) => {
    const invalidCsrf = await fetch(`${base}/api/admin/inventory/items`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Beans', baseUnit: 'g' }) });
    assert.equal(invalidCsrf.status, 403);
    const created = await fetch(`${base}/api/admin/inventory/items`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1' },
      body: JSON.stringify({ name: 'Coffee Beans', baseUnit: 'g', openingQuantity: 1200, minimumQuantity: 500 }),
    });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).item.stockStatus, 'IN_STOCK');
    assert.equal(owner.items.size, 1);
    assert.equal(owner.movements.size, 1);
  });
});

test('inventory adjustments are transactional, reject negative stock and replay duplicate keys safely', async () => {
  const fixture = createFixture();
  fixture.items.set('beans', { _id: 'beans', name: 'Beans', nameKey: 'beans', category: 'Other', baseUnit: 'g', quantityOnHand: 10, minimumQuantity: 4, isActive: true });
  await withServer(fixture.app, async (base) => {
    const headers = { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1', 'Idempotency-Key': 'inventory-adjustment-0001' };
    const request = { direction: 'OUT', quantityBaseUnits: 3, reason: 'Waste during prep' };
    const first = await fetch(`${base}/api/admin/inventory/items/beans/adjustments`, { method: 'POST', headers, body: JSON.stringify(request) });
    assert.equal(first.status, 201);
    assert.equal((await first.json()).item.quantityOnHand, 7);
    const replay = await fetch(`${base}/api/admin/inventory/items/beans/adjustments`, { method: 'POST', headers, body: JSON.stringify(request) });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).replayed, true);
    assert.equal(fixture.items.get('beans').quantityOnHand, 7);
    assert.equal(fixture.movements.size, 1);
    const conflict = await fetch(`${base}/api/admin/inventory/items/beans/adjustments`, { method: 'POST', headers, body: JSON.stringify({ ...request, quantityBaseUnits: 2 }) });
    assert.equal(conflict.status, 409);
    const negative = await fetch(`${base}/api/admin/inventory/items/beans/adjustments`, { method: 'POST', headers: { ...headers, 'Idempotency-Key': 'inventory-adjustment-0002' }, body: JSON.stringify({ direction: 'OUT', quantityBaseUnits: 8, reason: 'Too much' }) });
    assert.equal(negative.status, 400);
    assert.equal(fixture.items.get('beans').quantityOnHand, 7);
  });
});

test('transaction failure rolls back stock and movement and API reports no commit', async () => {
  const fixture = createFixture({ failMovementCreate: true });
  fixture.items.set('beans', { _id: 'beans', name: 'Beans', nameKey: 'beans', category: 'Other', baseUnit: 'g', quantityOnHand: 10, minimumQuantity: 0, isActive: true });
  await withServer(fixture.app, async (base) => {
    const response = await fetch(`${base}/api/admin/inventory/items/beans/adjustments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1', 'Idempotency-Key': 'inventory-adjustment-0003' },
      body: JSON.stringify({ direction: 'IN', quantityBaseUnits: 5, reason: 'Delivery' }),
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).message, /check current stock before retrying/);
    assert.equal(fixture.items.get('beans').quantityOnHand, 10);
    assert.equal(fixture.movements.size, 0);
  });
});

test('inventory list exposes safe stock state and recipe writes validate linked active records', async () => {
  const fixture = createFixture();
  fixture.items.set('beans', { _id: 'beans', name: 'Beans', nameKey: 'beans', category: 'Coffee', baseUnit: 'g', quantityOnHand: 3, minimumQuantity: 5, isActive: true });
  fixture.items.set('empty-can', { _id: 'empty-can', name: 'Empty Can', nameKey: 'empty can', category: 'Coffee', baseUnit: 'each', quantityOnHand: 0, minimumQuantity: 2, isActive: true });
  await withServer(fixture.app, async (base) => {
    const list = await (await fetch(`${base}/api/admin/inventory/items?belowMinimum=true`)).json();
    assert.equal(list.total, 2);
    const low = await (await fetch(`${base}/api/admin/inventory/items?stockStatus=LOW_STOCK`)).json();
    assert.equal(low.items[0].stockStatus, 'LOW_STOCK');
    assert.equal(low.items[0].availableQuantity, 3);
    const out = await (await fetch(`${base}/api/admin/inventory/items?stockStatus=OUT_OF_STOCK`)).json();
    assert.equal(out.items[0].stockStatus, 'OUT_OF_STOCK');
    const recipe = await fetch(`${base}/api/admin/inventory/recipes/latte`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1' },
      body: JSON.stringify({ ingredients: [{ inventoryItemId: 'beans', quantityBaseUnits: 18 }] }),
    });
    assert.equal(recipe.status, 200);
    assert.equal((await recipe.json()).recipe.version, 1);
    const badRecipe = await fetch(`${base}/api/admin/inventory/recipes/latte`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1' },
      body: JSON.stringify({ ingredients: [{ inventoryItemId: 'missing', quantityBaseUnits: 18 }] }),
    });
    assert.equal(badRecipe.status, 400);
  });
});
