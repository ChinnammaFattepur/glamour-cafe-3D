import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createAdminPosRouter } from '../src/routes/adminPos.js';
import { createAdminKitchenRouter } from '../src/routes/adminKitchen.js';
import { createAdminFeaturesRouter } from '../src/routes/adminFeatures.js';
import { createAdminWorkspaceRouter } from '../src/routes/adminWorkspace.js';

const origin = 'http://127.0.0.1:5173';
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
const authenticate = (role) => (req, _res, next) => { req.admin = { id: 'cashier-1', name: 'Test User', email: 'user@example.test', role }; next(); };
const chain = (value) => ({ select() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => value });

test('Cashier can use POS routes, sees only own session orders, and cannot read inventory', async () => {
  const observedFilters = [];
  const orders = {
    find: (filter) => { observedFilters.push(filter); return chain([]); },
    countDocuments: async () => 0,
    findOne: () => chain({ _id: 'foreign-order', channel: 'POS', cashierId: 'another-cashier' }),
  };
  const menuItems = { find: () => chain([]) };
  const menuCategories = { find: () => chain([]) };
  const app = express();
  app.use('/api/admin/pos', createAdminPosRouter({ allowedOrigins: [origin], authenticate: authenticate('CASHIER'), orders, menuItems, menuCategories, cashierSessions: {} }));
  app.use('/api/admin', createAdminFeaturesRouter({ authenticate: authenticate('CASHIER') }));

  await withServer(app, async (base) => {
    const menu = await fetch(`${base}/api/admin/pos/menu`);
    assert.equal(menu.status, 200);
    const orderList = await fetch(`${base}/api/admin/pos/orders`);
    assert.equal(orderList.status, 200);
    assert.equal(observedFilters[0].cashierId, 'cashier-1');
    const foreignOrder = await fetch(`${base}/api/admin/pos/orders/foreign-order`);
    assert.equal(foreignOrder.status, 403);
    const inventory = await fetch(`${base}/api/admin/inventory/items`);
    assert.equal(inventory.status, 403);
  });
});

test('Kitchen can read sanitized queue and update role policy denies POS, order history, and payment data', async () => {
  const orderModel = { find: () => chain([]) };
  const kitchen = express();
  kitchen.use('/api/admin/kitchen', createAdminKitchenRouter({
    allowedOrigins: [origin], authenticate: authenticate('KITCHEN'), orderModel,
  }));
  await withServer(kitchen, async (base) => {
    const queue = await fetch(`${base}/api/admin/kitchen/queue`);
    assert.equal(queue.status, 200);
    assert.deepEqual((await queue.json()).tickets, []);
    const history = await fetch(`${base}/api/admin/kitchen/history`);
    assert.equal(history.status, 403);
  });

  const pos = express();
  pos.use('/api/admin/pos', createAdminPosRouter({ allowedOrigins: [origin], authenticate: authenticate('KITCHEN') }));
  pos.use('/api/admin', createAdminFeaturesRouter({ authenticate: authenticate('KITCHEN') }));
  await withServer(pos, async (base) => {
    assert.equal((await fetch(`${base}/api/admin/pos/menu`)).status, 403);
    assert.equal((await fetch(`${base}/api/admin/orders/order-1/payments`)).status, 403);
    assert.equal((await fetch(`${base}/api/admin/inventory/items`)).status, 403);
  });
});

test('Manager operational session is denied direct Owner settings API access', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/admin/workspace', createAdminWorkspaceRouter({
    allowedOrigins: [origin], authenticate: authenticate('MANAGER'),
  }));
  await withServer(app, async (base) => {
    assert.equal((await fetch(`${base}/api/admin/workspace/settings`)).status, 403);
    const update = await fetch(`${base}/api/admin/workspace/settings/general`, {
      method: 'PATCH',
      headers: { Origin: origin, 'X-Glamour-Admin': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ cafeName: 'Not allowed' }),
    });
    assert.equal(update.status, 403);
  });
});
