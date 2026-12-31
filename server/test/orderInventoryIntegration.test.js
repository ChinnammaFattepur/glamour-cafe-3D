import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createAdminOrdersRouter } from '../src/routes/adminOrders.js';

function chain(read) {
  const promise = Promise.resolve().then(read);
  promise.select = () => promise;
  promise.lean = () => promise;
  promise.session = () => promise;
  promise.sort = () => promise;
  promise.skip = () => promise;
  promise.limit = () => promise;
  return promise;
}

function fixture({ channel = 'ONLINE', stock = { beans: 50, milk: 1000 }, recipe = true } = {}) {
  const order = {
    _id: `order-${channel.toLowerCase()}`, orderNumber: `GC-${channel}-1`, channel,
    customer: { name: 'Test Customer', phone: '' }, fulfillment: 'PICKUP',
    items: [{ productId: 'latte', name: 'Cafe Latte', unitPrice: 120, quantity: 2 }],
    total: 240, payment: { method: 'PAY_AT_CAFE', status: 'DUE' }, status: 'CONFIRMED',
    statusHistory: [], createdAt: new Date(), updatedAt: new Date(),
  };
  const records = new Map(Object.entries(stock).map(([id, quantityOnHand]) => [id, { _id: id, name: id, quantityOnHand }]));
  const movements = new Map();
  const recipes = recipe ? [{ menuProductId: 'latte', isActive: true, ingredients: [
    { inventoryItemId: 'beans', quantityBaseUnits: 18 },
    { inventoryItemId: 'milk', quantityBaseUnits: 200 },
  ] }] : [];
  const orders = {
    findById: () => chain(() => structuredClone(order)),
    findOneAndUpdate: (filter, update) => chain(() => {
      if (order.status !== filter.status) return null;
      order.status = update.$set.status;
      order.statusHistory.push(update.$push.statusHistory);
      return structuredClone(order);
    }),
  };
  const inventoryItems = {
    find: () => chain(() => [...records.values()].map(value => ({ ...value }))),
    async updateOne(filter, update) {
      const record = records.get(filter._id);
      if (!record || record.quantityOnHand < filter.quantityOnHand.$gte) return { matchedCount: 0 };
      record.quantityOnHand += update.$inc.quantityOnHand;
      return { matchedCount: 1 };
    },
  };
  const inventoryRecipes = { find: () => chain(() => recipes) };
  const inventoryMovements = {
    async create(inputs) {
      for (const movement of inputs) {
        if (movements.has(movement._id)) throw Object.assign(new Error('duplicate movement'), { code: 11000 });
        movements.set(movement._id, { ...movement });
      }
      return inputs;
    },
  };
  const session = {
    async withTransaction(work) {
      const previousOrder = structuredClone(order);
      const previousRecords = structuredClone([...records]);
      const previousMovements = structuredClone([...movements]);
      try { await work(); }
      catch (error) {
        Object.assign(order, previousOrder);
        records.clear();
        previousRecords.forEach(([id, item]) => records.set(id, item));
        movements.clear();
        previousMovements.forEach(([id, movement]) => movements.set(id, movement));
        throw error;
      }
    },
    async endSession() {},
  };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/orders', createAdminOrdersRouter({
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => { req.admin = { id: 'manager-1', name: 'Manager', email: 'manager@test.local', role: 'MANAGER' }; next(); },
    orderModel: orders,
    inventoryItems,
    inventoryRecipes,
    inventoryMovements,
    menuItems: { find: () => ({ select: () => ({ lean: async () => [] }) }) },
    notifyOrderStatus: async () => {},
    startSession: async () => session,
  }));
  app.use((error, _req, res, _next) => res.status(500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  const base = new Promise(resolve => server.once('listening', () => resolve(`http://127.0.0.1:${server.address().port}/api/admin/orders/${order._id}/status`)));
  const update = async status => fetch(await base, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1' },
    body: JSON.stringify({ status }),
  });
  return { order, records, movements, update, close: () => new Promise(resolve => server.close(resolve)) };
}

test('online and POS orders consume recipe stock once when they enter PREPARING', async t => {
  for (const channel of ['ONLINE', 'POS']) {
    const api = fixture({ channel });
    t.after(api.close);
    const response = await api.update('PREPARING');
    assert.equal(response.status, 200);
    assert.equal(api.order.status, 'PREPARING');
    assert.equal(api.records.get('beans').quantityOnHand, 14);
    assert.equal(api.records.get('milk').quantityOnHand, 600);
    assert.equal(api.movements.size, 2);
    for (const movement of api.movements.values()) {
      assert.equal(movement.referenceType, 'ORDER');
      assert.equal(movement.referenceId, api.order._id);
      assert.equal(movement.kind, 'ORDER_CONSUMPTION');
    }
    assert.equal((await api.update('PREPARING')).status, 400);
    assert.equal(api.movements.size, 2);
    assert.equal(api.records.get('beans').quantityOnHand, 14);
  }
});

test('insufficient stock aborts the whole preparation transition without negative inventory', async t => {
  const api = fixture({ stock: { beans: 50, milk: 399 } });
  t.after(api.close);
  const response = await api.update('PREPARING');
  assert.equal(response.status, 409);
  assert.match((await response.json()).message, /Insufficient stock for milk/);
  assert.equal(api.order.status, 'CONFIRMED');
  assert.equal(api.records.get('beans').quantityOnHand, 50);
  assert.equal(api.records.get('milk').quantityOnHand, 399);
  assert.equal(api.movements.size, 0);
});

test('cancellation after preparation does not automatically restore consumed stock', async t => {
  const api = fixture({ channel: 'ONLINE' });
  t.after(api.close);
  assert.equal((await api.update('PREPARING')).status, 200);
  assert.equal((await api.update('CANCELLED')).status, 200);
  assert.equal(api.records.get('beans').quantityOnHand, 14);
  assert.equal(api.movements.size, 2);
});

test('products without an active recipe remain untracked and do not block preparation', async t => {
  const api = fixture({ recipe: false });
  t.after(api.close);
  assert.equal((await api.update('PREPARING')).status, 200);
  assert.equal(api.records.get('beans').quantityOnHand, 50);
  assert.equal(api.movements.size, 0);
});
