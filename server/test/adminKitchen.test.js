import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  createAdminKitchenRouter,
  serializeKitchenTicket,
  sortKitchenTickets,
} from '../src/routes/adminKitchen.js';
import { AdminUser } from '../src/models/AdminUser.js';
import { AdminRole } from '../src/models/AdminRole.js';
import { ADMIN_COOKIE_NAME, signAdminToken } from '../src/auth/adminSecurity.js';

const TEST_ORIGIN = 'http://localhost:5173';
const FIXED_NOW = new Date('2026-12-30T12:00:00.000Z');

function makeOrder(overrides = {}) {
  return {
    _id: 'ord-1',
    orderNumber: 'GC-KDS-1',
    channel: 'ONLINE',
    fulfillment: 'PICKUP',
    customer: { name: 'Asha', phone: '9876543210' },
    items: [{ productId: 'espresso', name: 'Espresso', unitPrice: 150, quantity: 2 }],
    total: 300,
    specialInstructions: '',
    priority: 'NORMAL',
    status: 'CONFIRMED',
    statusHistory: [],
    createdAt: new Date('2026-12-30T11:55:00.000Z'),
    updatedAt: new Date('2026-12-30T11:55:00.000Z'),
    ...overrides,
  };
}

function makeQuery(result) {
  return {
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    select() { return this; },
    session() { return this; },
    async lean() { return result; },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
  };
}

async function withKitchenServer(options, run) {
  const app = express();
  app.use(express.json());
  app.use('/api/admin/kitchen', createAdminKitchenRouter({
    allowedOrigins: [TEST_ORIGIN],
    now: () => FIXED_NOW,
    ...options,
  }));
  app.use((err, _req, res, _next) => {
    res.status(500).json({ message: err.message });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/admin/kitchen`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('serializeKitchenTicket and sortKitchenTickets prioritize HIGH then FIFO and compute elapsed timers', () => {
  const tickets = [
    serializeKitchenTicket(makeOrder({
      _id: 'normal-older',
      orderNumber: 'GC-1',
      priority: 'NORMAL',
      status: 'RECEIVED',
      createdAt: new Date('2026-12-30T11:45:00.000Z'),
    }), FIXED_NOW),
    serializeKitchenTicket(makeOrder({
      _id: 'high-newer',
      orderNumber: 'GC-2',
      channel: 'POS',
      fulfillment: 'TAKEAWAY',
      priority: 'HIGH',
      status: 'PREPARING',
      specialInstructions: 'Extra hot, oat milk',
      createdAt: new Date('2026-12-30T11:50:00.000Z'),
      kitchen: { startedAt: new Date('2026-12-30T11:53:00.000Z') },
    }), FIXED_NOW),
    serializeKitchenTicket(makeOrder({
      _id: 'high-older',
      orderNumber: 'GC-3',
      priority: 'HIGH',
      status: 'READY',
      createdAt: new Date('2026-12-30T11:48:00.000Z'),
      kitchen: {
        startedAt: new Date('2026-12-30T11:50:00.000Z'),
        readyAt: new Date('2026-12-30T11:56:00.000Z'),
      },
    }), FIXED_NOW),
  ];

  const sorted = sortKitchenTickets(tickets);
  assert.deepEqual(sorted.map((t) => t.id), ['high-older', 'high-newer', 'normal-older']);
  assert.equal(sorted[0].stage, 'READY');
  assert.equal(sorted[0].waitElapsedSeconds, 120);
  assert.equal(sorted[0].prepElapsedSeconds, 360);
  assert.equal(sorted[1].stage, 'PREPARING');
  assert.equal(sorted[1].channel, 'POS');
  assert.equal(sorted[1].specialInstructions, 'Extra hot, oat milk');
  assert.equal(sorted[1].waitElapsedSeconds, 180);
  assert.equal(sorted[1].prepElapsedSeconds, 420);
  assert.equal(sorted[2].stage, 'INCOMING');
  assert.equal(sorted[2].waitElapsedSeconds, 900);
});

test('kitchen router enforces authentication, role RBAC, and CSRF on writes', async () => {
  const prevSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'test-secret-with-more-than-thirty-two-bytes-length';
  const origFindById = AdminUser.findById;
  const origRoleFindOne = AdminRole.findOne;

  let activeUser = {
    _id: 'staff-1',
    name: 'KDS Staff',
    email: 'staff@glamour.local',
    role: 'STAFF',
    isActive: true,
    sessionVersion: 1,
  };
  AdminUser.findById = () => ({
    select() {
      return {
        async lean() { return activeUser; },
      };
    },
  });
  AdminRole.findOne = () => makeQuery(null);

  const orderModel = {
    find() { return makeQuery([]); },
    findById() { return makeQuery(makeOrder()); },
  };

  try {
    await withKitchenServer({ orderModel }, async (baseUrl) => {
      // Unauthenticated request -> 401
      const anonRes = await fetch(`${baseUrl}/queue`);
      assert.equal(anonRes.status, 401);

      // Authenticated non-staff/unknown role -> 403
      activeUser = { ...activeUser, _id: 'viewer-1', role: 'GUEST' };
      const guestToken = signAdminToken({ id: 'viewer-1', role: 'GUEST', sessionVersion: 1 }, process.env.ADMIN_JWT_SECRET);
      const guestRes = await fetch(`${baseUrl}/queue`, {
        headers: { Cookie: `${ADMIN_COOKIE_NAME}=${guestToken}` },
      });
      assert.equal(guestRes.status, 403);

      // Authenticated STAFF -> allowed on GET /queue, CSRF-enforced on PATCH
      activeUser = { ...activeUser, _id: 'staff-1', role: 'STAFF' };
      const staffToken = signAdminToken({ id: 'staff-1', role: 'STAFF', sessionVersion: 1 }, process.env.ADMIN_JWT_SECRET);

      const staffQueueRes = await fetch(`${baseUrl}/queue`, {
        headers: { Cookie: `${ADMIN_COOKIE_NAME}=${staffToken}` },
      });
      assert.equal(staffQueueRes.status, 200);

      const noCsrfRes = await fetch(`${baseUrl}/orders/ord-1/priority`, {
        method: 'PATCH',
        headers: {
          Cookie: `${ADMIN_COOKIE_NAME}=${staffToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ priority: 'HIGH' }),
      });
      assert.equal(noCsrfRes.status, 403);
    });
  } finally {
    AdminUser.findById = origFindById;
    AdminRole.findOne = origRoleFindOne;
    if (prevSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = prevSecret;
  }
});

test('GET /queue loads POS and ONLINE tickets, computes counts, and validates filters', async () => {
  const capturedFilters = [];
  const orders = [
    makeOrder({ _id: 'o-1', orderNumber: 'GC-1', channel: 'ONLINE', fulfillment: 'PICKUP', status: 'RECEIVED', priority: 'NORMAL', createdAt: new Date('2026-12-30T11:40:00Z') }),
    makeOrder({ _id: 'o-2', orderNumber: 'GC-2', channel: 'POS', fulfillment: 'TAKEAWAY', status: 'CONFIRMED', priority: 'HIGH', createdAt: new Date('2026-12-30T11:50:00Z') }),
    makeOrder({ _id: 'o-3', orderNumber: 'GC-3', channel: 'POS', fulfillment: 'DINE_IN', status: 'PREPARING', priority: 'NORMAL', createdAt: new Date('2026-12-30T11:42:00Z') }),
  ];

  const orderModel = {
    find(filter) {
      capturedFilters.push(filter);
      return makeQuery(orders);
    },
  };

  await withKitchenServer({
    authenticate: (req, _res, next) => {
      req.admin = { id: 'mgr-1', name: 'Manager', email: 'mgr@glamour.local', role: 'MANAGER' };
      next();
    },
    orderModel,
  }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/queue`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.tickets.map((t) => t.id), ['o-2', 'o-1', 'o-3']);
    assert.deepEqual(body.counts, {
      all: 3,
      incoming: 2,
      received: 1,
      confirmed: 1,
      preparing: 1,
      ready: 0,
      highPriority: 1,
    });
    assert.equal(body.serverTime, FIXED_NOW.toISOString());

    const filteredRes = await fetch(`${baseUrl}/queue?stage=PREPARING&channel=POS&fulfillment=DINE_IN&priority=NORMAL`);
    assert.equal(filteredRes.status, 200);
    const filteredBody = await filteredRes.json();
    assert.deepEqual(filteredBody.tickets.map((t) => t.id), ['o-3']);
    assert.equal(capturedFilters[1].channel, 'POS');
    assert.equal(capturedFilters[1].fulfillment, 'DINE_IN');

    // Invalid query parameters rejected with 400
    assert.equal((await fetch(`${baseUrl}/queue?stage=INVALID`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/queue?channel=MOBILE`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/queue?fulfillment=DRONE`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/queue?priority=URGENT`)).status, 400);
  });
});

test('GET /history returns paginated completed orders and validates query filters', async () => {
  const queries = [];
  const completedOrders = [
    makeOrder({
      _id: 'done-1',
      orderNumber: 'GC-900',
      channel: 'POS',
      status: 'COMPLETED',
      kitchen: { completedAt: new Date('2026-12-30T11:58:00Z') },
    }),
  ];

  const orderModel = {
    find(filter) {
      queries.push(filter);
      return makeQuery(completedOrders);
    },
    async countDocuments(filter) {
      queries.push({ countFilter: filter });
      return 15;
    },
  };

  await withKitchenServer({
    authenticate: (req, _res, next) => {
      req.admin = { id: 'staff-1', name: 'Barista', email: 'b@glamour.local', role: 'STAFF' };
      next();
    },
    orderModel,
  }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/history?page=2&limit=10&channel=POS&search=GC-90`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.orders.length, 1);
    assert.equal(body.orders[0].stage, 'COMPLETED');
    assert.deepEqual(body.pagination, { page: 2, limit: 10, total: 15, pages: 2 });
    assert.equal(queries[0].status, 'COMPLETED');
    assert.equal(queries[0].channel, 'POS');
    assert.equal(queries[0].$or.length, 3);

    assert.equal((await fetch(`${baseUrl}/history?page=0`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/history?channel=OTHER`)).status, 400);
  });
});

test('PATCH /orders/:id/priority updates priority, records audit entry, and enforces order state', async () => {
  let currentOrder = makeOrder({ _id: 'ord-p1', status: 'CONFIRMED', priority: 'NORMAL' });
  let lastUpdateArgs = null;

  const orderModel = {
    findById(id) {
      return makeQuery(id === 'ord-p1' ? currentOrder : null);
    },
    findOneAndUpdate(filter, update) {
      lastUpdateArgs = { filter, update };
      currentOrder = {
        ...currentOrder,
        priority: update.$set.priority,
        statusHistory: [...(currentOrder.statusHistory || []), update.$push.statusHistory],
      };
      return makeQuery(currentOrder);
    },
  };

  const headers = {
    Origin: TEST_ORIGIN,
    'X-Glamour-Admin': '1',
    'Content-Type': 'application/json',
  };

  await withKitchenServer({
    authenticate: (req, _res, next) => {
      req.admin = { id: 'staff-1', name: 'Barista', email: 'b@glamour.local', role: 'STAFF' };
      next();
    },
    orderModel,
  }, async (baseUrl) => {
    const badRes = await fetch(`${baseUrl}/orders/ord-p1/priority`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ priority: 'ASAP' }),
    });
    assert.equal(badRes.status, 400);

    const missingRes = await fetch(`${baseUrl}/orders/missing-id/priority`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ priority: 'HIGH' }),
    });
    assert.equal(missingRes.status, 404);

    const okRes = await fetch(`${baseUrl}/orders/ord-p1/priority`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ priority: 'high' }),
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.ticket.priority, 'HIGH');
    assert.equal(lastUpdateArgs.update.$push.statusHistory.field, 'priority');
    assert.equal(lastUpdateArgs.update.$push.statusHistory.previousStatus, 'NORMAL');
    assert.equal(lastUpdateArgs.update.$push.statusHistory.newStatus, 'HIGH');

    // No-op priority update succeeds idempotently without re-updating
    lastUpdateArgs = null;
    const sameRes = await fetch(`${baseUrl}/orders/ord-p1/priority`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ priority: 'HIGH' }),
    });
    assert.equal(sameRes.status, 200);
    assert.equal(lastUpdateArgs, null);

    // Terminal order cannot change priority -> 409
    currentOrder = { ...currentOrder, status: 'COMPLETED' };
    const completedRes = await fetch(`${baseUrl}/orders/ord-p1/priority`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ priority: 'NORMAL' }),
    });
    assert.equal(completedRes.status, 409);
  });
});

test('PATCH /orders/:id/status executes valid transitions, blocks CANCELLED/invalid targets, and rolls back on insufficient stock', async () => {
  let orderDoc = makeOrder({
    _id: 'ord-kds-1',
    status: 'CONFIRMED',
    items: [{ productId: 'latte', name: 'Cafe Latte', unitPrice: 180, quantity: 2 }],
  });
  let stock = 500;
  let movementsCount = 0;
  let notifications = 0;

  const orderModel = {
    findById(id) {
      return makeQuery(id === 'ord-kds-1' ? orderDoc : null);
    },
    findOneAndUpdate(filter, update) {
      if (filter.status !== orderDoc.status) return makeQuery(null);
      orderDoc = {
        ...orderDoc,
        status: update.$set.status,
        kitchen: {
          ...(orderDoc.kitchen || {}),
          ...(update.$set['kitchen.startedAt'] ? { startedAt: update.$set['kitchen.startedAt'] } : {}),
          ...(update.$set['kitchen.readyAt'] ? { readyAt: update.$set['kitchen.readyAt'] } : {}),
          ...(update.$set['kitchen.completedAt'] ? { completedAt: update.$set['kitchen.completedAt'] } : {}),
        },
        statusHistory: [...(orderDoc.statusHistory || []), update.$push.statusHistory],
      };
      return makeQuery(orderDoc);
    },
  };

  const inventoryRecipes = {
    find() {
      return {
        session() { return this; },
        async lean() {
          return [{ menuProductId: 'latte', isActive: true, ingredients: [{ inventoryItemId: 'milk', quantityBaseUnits: 200 }] }];
        },
      };
    },
  };

  const inventoryItems = {
    find() {
      return {
        session() { return this; },
        async lean() {
          return [{ _id: 'milk', name: 'Milk', baseUnit: 'ml', quantityOnHand: stock }];
        },
      };
    },
    async updateOne(filter, update) {
      const dec = -update.$inc.quantityOnHand;
      if (stock < filter.quantityOnHand.$gte) return { matchedCount: 0 };
      stock -= dec;
      return { matchedCount: 1 };
    },
  };

  const inventoryMovements = {
    async create() {
      movementsCount += 1;
      return [{}];
    },
  };

  const headers = {
    Origin: TEST_ORIGIN,
    'X-Glamour-Admin': '1',
    'Content-Type': 'application/json',
  };

  await withKitchenServer({
    authenticate: (req, _res, next) => {
      req.admin = { id: 'owner-1', name: 'Owner', email: 'owner@glamour.local', role: 'OWNER' };
      next();
    },
    orderModel,
    inventoryRecipes,
    inventoryItems,
    inventoryMovements,
    notifyOrderStatus: async () => { notifications += 1; },
    startSession: async () => ({
      async withTransaction(fn) {
        const snapshotStock = stock;
        try {
          return await fn();
        } catch (err) {
          stock = snapshotStock;
          throw err;
        }
      },
      async endSession() {},
    }),
  }, async (baseUrl) => {
    // KDS cannot cancel even as OWNER -> 403
    const cancelRes = await fetch(`${baseUrl}/orders/ord-kds-1/status`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: 'CANCELLED' }),
    });
    assert.equal(cancelRes.status, 403);

    // Invalid KDS status target -> 400
    assert.equal((await fetch(`${baseUrl}/orders/ord-kds-1/status`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: 'RECEIVED' }),
    })).status, 400);

    // Skipping CONFIRMED -> READY rejected -> 400
    assert.equal((await fetch(`${baseUrl}/orders/ord-kds-1/status`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: 'READY' }),
    })).status, 400);

    // Insufficient stock during PREPARING returns 409 without changing status or stock
    stock = 300;
    const shortRes = await fetch(`${baseUrl}/orders/ord-kds-1/status`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: 'PREPARING' }),
    });
    assert.equal(shortRes.status, 409);
    assert.equal(orderDoc.status, 'CONFIRMED');
    assert.equal(stock, 300);

    // Sufficient stock: CONFIRMED -> PREPARING -> READY -> COMPLETED
    stock = 500;
    const prepRes = await fetch(`${baseUrl}/orders/ord-kds-1/status`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: 'PREPARING', note: 'Start espresso' }),
    });
    assert.equal(prepRes.status, 200);
    const prepBody = await prepRes.json();
    assert.equal(prepBody.ticket.stage, 'PREPARING');
    assert.equal(stock, 100);
    assert.equal(movementsCount, 1);

    const readyRes = await fetch(`${baseUrl}/orders/ord-kds-1/status`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: 'READY' }),
    });
    assert.equal(readyRes.status, 200);
    assert.equal((await readyRes.json()).ticket.stage, 'READY');

    const completeRes = await fetch(`${baseUrl}/orders/ord-kds-1/status`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: 'COMPLETED' }),
    });
    assert.equal(completeRes.status, 200);
    assert.equal((await completeRes.json()).ticket.stage, 'COMPLETED');
    assert.equal(notifications, 3);
  });
});
